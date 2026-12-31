import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { Boxes, Moon, RefreshCw, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, api, failure } from "./client";
import "./review.css";

type Asset = {
  assetId: string;
  name: string;
  fixture: string;
  snapshotDigest: string;
  canRead: boolean;
  canStart: boolean;
  history: { assessmentId: string; requestedAt: string; status: string }[];
};
type Registry = { assets: Asset[]; truncated: boolean };
type Props = { token: string; exit: (reason: string) => void; dark: boolean; toggle: () => void };

export function Assets({ token, exit, dark, toggle }: Props) {
  const [data, setData] = useState<Registry>();
  const [selected, select] = useState("");
  const [search, filter] = useState("");
  const [refresh, reload] = useState({ preserve: "" });
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<{ id: string; key: string }>();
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
  const rows =
    data?.assets.filter((a) =>
      [a.name, a.fixture, a.assetId].some((s) =>
        s.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    ) ?? [];
  const asset = rows.find((a) => a.assetId === selected) ?? rows[0];
  function update(preserve = selected) {
    setData(undefined);
    setError("");
    reload({ preserve });
  }
  async function start() {
    if (!asset?.canStart || !pending || pending.id !== asset.assetId || busy) return;
    setBusy(true);
    setError("");
    try {
      const { id } = await api<{ id: string }>(
        `assets/${asset.assetId}/assessments`,
        token,
        "POST",
        undefined,
        pending.key,
      );
      setNote(`Assessment request accepted for ${asset.name}. Reference ${id}`);
      setPending(undefined);
      update(asset.assetId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) exit("Session expired. Sign in again.");
      else if (e instanceof ApiError && e.status === 403) {
        setPending(undefined);
        setData(undefined);
        setError("Access changed. Refresh the registry.");
      } else setError(failure(e));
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
                            Queue a read-only assessment of this pinned snapshot? Retrying this
                            request uses the same reference.
                          </p>
                          <Button disabled={busy} variant="contained" onClick={start}>
                            Queue assessment
                          </Button>
                          <Button disabled={busy} onClick={() => setPending(undefined)}>
                            Dismiss
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="contained"
                          disabled={!!pending}
                          onClick={() => {
                            setNote("");
                            setPending({ id: asset.assetId, key: crypto.randomUUID() });
                          }}
                        >
                          Start assessment
                        </Button>
                      )}
                    </div>
                  )}
                  {pending && pending.id !== asset.assetId && (
                    <Alert severity="info" onClose={() => setPending(undefined)}>
                      Another asset has a pending confirmation. Dismiss this notice to clear it.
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
    </div>
  );
}
