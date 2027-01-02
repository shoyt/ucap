import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { Boxes, Moon, RefreshCw, Sun } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api, assessmentReceipt, failure } from "./client";
import { Report } from "./Reviewer";
import "./review.css";

type Asset = {
  assetId: string;
  name: string;
  fixture: string;
  snapshotDigest: string;
  canRead: boolean;
  canInspect: boolean;
  canStart: boolean;
  history: { assessmentId: string; requestedAt: string; status: string }[];
};
function stage(asset: Asset) {
  if (!asset.canRead) return "Restricted history";
  const latest = asset.history[0];
  if (!latest) return "No requests";
  if (latest.status === "completed") return "Completed";
  if (latest.status === "queued" || latest.status === "running") return "In progress";
  if (latest.status === "canceled") return "Canceled";
  return "Failed or interrupted";
}
const stages = [
  "All assets",
  "Completed",
  "In progress",
  "Failed or interrupted",
  "Canceled",
  "No requests",
  "Restricted history",
];
type Registry = { assets: Asset[]; truncated: boolean };
type Props = { token: string; exit: (reason: string) => void; dark: boolean; toggle: () => void };

export function Assets({ token, exit, dark, toggle }: Props) {
  const [inspection, inspect] = useState<{ assessmentId: string; assetName: string }>();
  const expire = useCallback(() => exit("Session expired. Sign in again."), [exit]);
  const [data, setData] = useState<Registry>();
  const [selected, select] = useState("");
  const [scope, setScope] = useState("All assets");
  const [search, filter] = useState("");
  const [refresh, reload] = useState({ preserve: "" });
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<{ id: string; key: string; uncertain: boolean }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<Registry>("assets", token)
      .then((result) => {
        if (active) {
          setData(result);
          select(refresh.preserve);
        }
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) exit("Session expired. Sign in again.");
        else setError(failure(e));
      });
    return () => {
      active = false;
    };
  }, [token, exit, refresh]);
  const matched =
    data?.assets.filter((a) =>
      [a.name, a.fixture, a.assetId].some((s) =>
        s.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    ) ?? [];
  const rows = matched.filter((a) => scope === "All assets" || stage(a) === scope);
  const asset = rows.find((a) => a.assetId === selected) ?? rows[0];
  function update(preserve = selected) {
    setData(undefined);
    setError("");
    reload({ preserve });
  }
  function dismissPending() {
    if (!pending) return;
    setPending(undefined);
    // Do not enable a new submission on stale history after ambiguous delivery.
    if (pending.uncertain) update(pending.id);
  }
  async function start() {
    if (!asset?.canStart || !pending || pending.id !== asset.assetId || busy) return;
    setBusy(true);
    setError("");
    try {
      const id = assessmentReceipt(
        await api<unknown>(
          `assets/${asset.assetId}/assessments`,
          token,
          "POST",
          undefined,
          pending.key,
        ),
      );
      setNote(`Assessment request accepted for ${asset.name}. Reference ${id}`);
      setPending(undefined);
      setScope("All assets");
      update(asset.assetId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) exit("Session expired. Sign in again.");
      else if (e instanceof ApiError && e.status === 403) {
        setPending(undefined);
        setData(undefined);
        setError("Access changed. Refresh the registry.");
      } else if (e instanceof ApiError && e.code === "IDEMPOTENCY_CONFLICT") {
        setPending(undefined);
        setData(undefined);
        setError(failure(e));
      } else {
        setPending({ ...pending, uncertain: true });
        setError(failure(e));
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="reviews">
      <header>
        <Boxes />
        <b>UCAP</b>
        <span>Asset registry</span>
        <div className="tools">
          <button
            type="button"
            className="icon"
            aria-label="Refresh assets"
            disabled={busy}
            onClick={() => {
              setNote("");
              update();
            }}
          >
            <RefreshCw size={18} />
          </button>
          <button type="button" className="icon" aria-label="Toggle color theme" onClick={toggle}>
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <Button onClick={() => exit("Signed out.")}>Sign out</Button>
        </div>
      </header>
      <main className="body">
        <h1>Asset registry</h1>
        <p>Authorized synthetic snapshots · Assessments run on the isolated host.</p>
        {error && <Alert severity="error">{error}</Alert>}
        {note && (
          <Alert severity="success" onClose={() => setNote("")}>
            {note}
          </Alert>
        )}
        {!data ? (
          !error && <p role="status">Loading assets…</p>
        ) : !data.assets.length ? (
          <Alert severity="info">No assets in your current scope.</Alert>
        ) : (
          <>
            {data.truncated && (
              <Alert severity="info">
                Showing only the 100 most recently registered assets in scope.
              </Alert>
            )}
            <section aria-label="Latest assessment requests" className="request-summary">
              <h2>Latest request per asset</h2>
              <p>
                Counts reflect your search and access. Completed requests can still have a blocked
                gate.
              </p>
              <div>
                {stages.map((label) => {
                  const count =
                    label === "All assets"
                      ? matched.length
                      : matched.filter((a) => stage(a) === label).length;
                  return (
                    <button
                      type="button"
                      key={label}
                      disabled={busy}
                      aria-pressed={scope === label}
                      onClick={() => setScope(label)}
                    >
                      <span>{label}</span>
                      <b>{count}</b>
                    </button>
                  );
                })}
              </div>
            </section>
            <div className="review-grid">
              <section>
                <label>
                  Search assets
                  <input
                    disabled={busy}
                    type="search"
                    value={search}
                    onChange={(e) => filter(e.target.value)}
                    placeholder="Name, fixture or ID"
                  />
                </label>
                <div className="review-list">
                  {rows.map((a) => (
                    <button
                      type="button"
                      disabled={busy}
                      key={a.assetId}
                      aria-pressed={asset === a}
                      onClick={() => select(a.assetId)}
                    >
                      {a.name}
                      <small>
                        {a.fixture} · {a.assetId.slice(0, 8)}
                      </small>
                    </button>
                  ))}
                </div>
              </section>
              {!asset ? (
                <p role="status">No matching assets.</p>
              ) : (
                <article className="review-report">
                  <div className="line">
                    <h2>{asset.name}</h2>
                    <span className="badge">{asset.fixture}</span>
                  </div>
                  <p>Asset ID · {asset.assetId}</p>
                  <h3>Snapshot digest</h3>
                  <code>{asset.snapshotDigest}</code>
                  {asset.canStart && (
                    <div className="governance">
                      {pending?.id === asset.assetId ? (
                        <>
                          <p>
                            {pending.uncertain
                              ? "The previous outcome is uncertain. Retry the original request, or dismiss and refresh history before starting another assessment."
                              : "Queue a read-only assessment of this pinned snapshot? Retrying this request uses the same reference."}
                          </p>
                          <Button disabled={busy} variant="contained" onClick={start}>
                            Queue assessment
                          </Button>
                          <Button disabled={busy} onClick={dismissPending}>
                            {pending.uncertain ? "Dismiss and refresh" : "Dismiss"}
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="contained"
                          disabled={!!pending}
                          onClick={() => {
                            setNote("");
                            setPending({
                              id: asset.assetId,
                              key: crypto.randomUUID(),
                              uncertain: false,
                            });
                          }}
                        >
                          Start assessment
                        </Button>
                      )}
                    </div>
                  )}
                  {pending && pending.id !== asset.assetId && (
                    <Alert severity="info" onClose={dismissPending}>
                      {pending.uncertain
                        ? "Another asset has an uncertain request. Dismiss this notice to refresh its history."
                        : "Another asset has a pending confirmation. Dismiss this notice to clear it."}
                    </Alert>
                  )}
                  <h3>Assessment history</h3>
                  {!asset.canRead ? (
                    <p>Assessment history requires read permission.</p>
                  ) : !asset.history.length ? (
                    <p>No assessments recorded.</p>
                  ) : (
                    <>
                      <p>
                        Latest 10 requests · Refresh to check progress. Completion alone does not
                        establish a passing result.
                      </p>
                      {asset.history.map((entry) => (
                        <div className="rotation-event" key={entry.assessmentId}>
                          <div className="line">
                            <strong>{entry.status}</strong>
                            <time dateTime={entry.requestedAt}>
                              {new Date(entry.requestedAt).toLocaleString()}
                            </time>
                          </div>
                          <small>{entry.assessmentId}</small>
                          {entry.status === "completed" && asset.canInspect && (
                            <Button
                              onClick={() =>
                                inspect({ assessmentId: entry.assessmentId, assetName: asset.name })
                              }
                            >
                              Inspect findings
                            </Button>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </article>
              )}
            </div>
          </>
        )}
      </main>
      {inspection && (
        <Dialog
          fullWidth
          maxWidth="md"
          open
          onClose={() => inspect(undefined)}
          aria-labelledby="history-title"
        >
          <DialogTitle id="history-title">Assessment evidence</DialogTitle>
          <DialogContent dividers sx={{ overflowWrap: "anywhere" }}>
            <Report item={inspection} token={token} expired={expire} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => inspect(undefined)}>Close</Button>
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
}
