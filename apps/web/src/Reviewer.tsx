import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { ClipboardCheck, Moon, RefreshCw, Sun } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiError, api, failure } from "./client";
import { Governance } from "./Governance";
import "./review.css";

type Item = {
  assessmentId: string;
  assetName: string;
  collectedAt: string;
  requestedByMe: boolean;
  canApprove: boolean;
  canGovern: boolean;
  approved: boolean;
};
type Approval = { ticket: string; approvedAt: string; reviewerId: string; jobVersion: number };
type ApprovalIntent = { key: string; body: { ticket: string; version: number } };
type Assessment = {
  version: number;
  report: {
    gate: "pass" | "blocked";
    score: number | null;
    coverage: number | null;
    method: string;
    evidenceId: string;
    manifest: {
      observedAt: string;
      runtime: string;
      imageId: string;
      retention: string;
      collectionAuthorization: string;
      assetId: string;
      assessmentId: string;
      profile: string;
      snapshotDigest: string;
      source?: { repositoryId: string; commit: string; tree: string; contentDigest: string };
      evaluator: string;
      limitations: string;
    };
    findings: {
      procedure: string;
      controlId: string;
      critical: boolean;
      state: string;
      requirement: string;
      limitation: string;
      relatedTask: string;
    }[];
  };
};
type Evidence = { result: { observations: { procedure: string; detail: string }[] } };
type Props = { token: string; exit: (notice: string) => void; dark: boolean; toggle: () => void };
function message(error: unknown) {
  if (error instanceof ApiError && error.status === 403)
    return "Access denied. Refresh your review list to check current permissions.";
  return failure(error);
}
function approvalReceipt(
  value: unknown,
  assessmentId: string,
  evidenceId: string,
  intent?: ApprovalIntent["body"],
): Approval {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid approval receipt");
  const row = value as Record<string, unknown>;
  if (
    row.assessmentId !== assessmentId ||
    row.evidenceId !== evidenceId ||
    typeof row.ticket !== "string" ||
    !/^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$/.test(row.ticket) ||
    typeof row.reviewerId !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.reviewerId) ||
    typeof row.approvedAt !== "string" ||
    !Number.isFinite(Date.parse(row.approvedAt)) ||
    typeof row.jobVersion !== "number" ||
    !Number.isSafeInteger(row.jobVersion) ||
    row.jobVersion < 1 ||
    (intent && (row.ticket !== intent.ticket || row.jobVersion !== intent.version))
  )
    throw Error("Invalid approval receipt");
  return {
    ticket: row.ticket,
    reviewerId: row.reviewerId,
    approvedAt: row.approvedAt,
    jobVersion: row.jobVersion,
  };
}
export function Report({
  item,
  token,
  expired,
  onApproved,
}: {
  item: Pick<Item, "assessmentId" | "assetName"> & Partial<Item>;
  token: string;
  expired: () => void;
  onApproved?: () => void;
}) {
  const [attempt, retry] = useState(0);
  const [detail, setDetail] = useState<{ assessment: Assessment; evidence: Evidence }>();
  const [approval, setApproval] = useState<Approval>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ticket, setTicket] = useState("");
  const [pending, setPending] = useState<ApprovalIntent>();
  const [refreshRequired, setRefreshRequired] = useState(false);
  const path = `assessments/${item.assessmentId}`;
  useEffect(() => {
    let active = true;
    if (attempt > 0) setError("");
    async function load() {
      const assessment = await api<Assessment>(path, token);
      const evidence = await api<Evidence>(`evidence/${assessment.report.evidenceId}`, token);
      const record = await api<unknown>(`${path}/approval`, token)
        .then((value) => approvalReceipt(value, item.assessmentId, assessment.report.evidenceId))
        .catch((e) => {
          if (e instanceof ApiError && e.status === 404) return undefined;
          throw e;
        });
      if (active) {
        setDetail({ assessment, evidence });
        setApproval(record);
      }
    }
    load().catch((e) => {
      if (!active) return;
      if (e instanceof ApiError && e.status === 401) expired();
      else
        setError(
          e instanceof ApiError
            ? message(e)
            : "Evidence verification was interrupted. No result is available.",
        );
    });
    return () => {
      active = false;
    };
  }, [path, token, expired, attempt, item.assessmentId]);
  async function sign(e: FormEvent) {
    e.preventDefault();
    if (
      !detail ||
      busy ||
      (error && !pending) ||
      approval ||
      !item.canApprove ||
      item.requestedByMe ||
      detail.assessment.report.gate !== "pass"
    )
      return;
    // Preserve the exact confirmed intent until a receipt or definitive refusal.
    // No new key, version or ticket can be substituted after uncertain delivery.
    const request = pending ?? {
      key: crypto.randomUUID(),
      body: { ticket, version: detail.assessment.version },
    };
    setBusy(true);
    setError("");
    try {
      const record = await api<unknown>(
        `${path}/approval`,
        token,
        "POST",
        request.body,
        request.key,
      );
      setApproval(
        approvalReceipt(
          record,
          item.assessmentId,
          detail.assessment.report.evidenceId,
          request.body,
        ),
      );
      setPending(undefined);
      onApproved?.();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) expired();
      else if (!(e instanceof ApiError) || e.status >= 500) {
        setPending(request);
        setError(message(e));
      } else {
        setPending(undefined);
        setDetail(undefined);
        setTicket("");
        setRefreshRequired(true);
        setError(message(e));
      }
    } finally {
      setBusy(false);
    }
  }
  if (refreshRequired)
    return <Alert severity="warning">{error} Refresh reviews before continuing.</Alert>;
  if (!detail)
    return error ? (
      <Alert severity="error" action={<Button onClick={() => retry((n) => n + 1)}>Retry</Button>}>
        {error}
      </Alert>
    ) : (
      <p role="status">Verifying evidence…</p>
    );
  const {
    assessment: { report },
    evidence,
  } = detail;
  const pass = report.gate === "pass";
  return (
    <article className="review-report">
      <div className="line">
        <h2>{item.assetName}</h2>
        <strong className={pass ? "review-pass" : "review-blocked"}>Gate {report.gate}</strong>
      </div>
      <small>
        {item.assessmentId} ·{" "}
        {new Date(item.collectedAt ?? report.manifest.observedAt).toLocaleString()}
      </small>
      <div className="review-metrics">
        <div>
          <small>Score · {report.method}</small>
          <b>{report.score === null ? "Unrated" : `${report.score} / 10`}</b>
        </div>
        <div>
          <small>Coverage</small>
          <b>{report.coverage === null ? "Unknown" : `${Math.round(report.coverage * 100)}%`}</b>
        </div>
        <div>
          <small>Profile</small>
          <b>{report.manifest.profile}</b>
        </div>
      </div>
      <p>{report.manifest.limitations}</p>
      {report.manifest.profile === "ai-static@1.0.0" && (
        <section aria-label="AI assurance">
          <h3>AI assurance · Static configuration</h3>
          <p>Agent, skill and local MCP declarations · {report.manifest.evaluator}</p>
          <p>Behavior unassessed. No model or server was invoked.</p>
          <small>Suggested reviewer · Software Security Assessment (NICE 2.2.0 DD-WRL-005)</small>
        </section>
      )}
      <h3>Findings and evidence</h3>
      {report.findings.map((f) => (
        <section key={f.controlId}>
          <div className="line">
            <b>
              {f.controlId} · {f.procedure}
            </b>
            <strong>{f.state}</strong>
          </div>
          <p>{f.requirement}</p>
          <details>
            <summary>Observation · {f.controlId}</summary>
            <p>
              {evidence.result.observations.find((o) => o.procedure === f.procedure)?.detail ??
                "No matching observation"}
            </p>
            <small>
              {f.relatedTask} · {f.limitation}
            </small>
          </details>
          {item.canGovern && (f.state === "failed" || f.state === "stale") && (
            <Governance
              path={path}
              token={token}
              control={f.controlId}
              critical={f.critical}
              expired={expired}
            />
          )}
        </section>
      ))}
      <details>
        <summary>Evidence source</summary>
        <p>Evaluator · {report.manifest.evaluator}</p>
        <small>Observed · {new Date(report.manifest.observedAt).toLocaleString()}</small>
        <small>Asset ID · {report.manifest.assetId}</small>
        <small>Collection authorization · {report.manifest.collectionAuthorization}</small>
        <small>Runtime · {report.manifest.runtime}</small>
        <small>Evaluator image · {report.manifest.imageId}</small>
        <small>Retention · {report.manifest.retention}</small>
        <small>Evidence ID · {report.evidenceId}</small>
        <small>Snapshot SHA-256 · {report.manifest.snapshotDigest}</small>
        {report.manifest.source && (
          <>
            <small>Repository · {report.manifest.source.repositoryId}</small>
            <small>Git commit · {report.manifest.source.commit}</small>
            <small>Git tree · {report.manifest.source.tree}</small>
            <small>Source content SHA-256 · {report.manifest.source.contentDigest}</small>
          </>
        )}
      </details>
      <h3>Independent sign-off</h3>
      {!pass && <Alert severity="warning">The current gate blocks approval.</Alert>}
      {approval ? (
        <Alert severity="info">
          Signed off · {approval.ticket}
          <br />
          Reviewer {approval.reviewerId} · {new Date(approval.approvedAt).toLocaleString()}
        </Alert>
      ) : item.requestedByMe ? (
        <p>Another reviewer must sign off on your assessment.</p>
      ) : (
        pass &&
        item.canApprove &&
        (!error || pending) && (
          <form onSubmit={sign}>
            <p>This records your review of the evidence. Release authorization is separate.</p>
            <div className="review-action">
              <label>
                Review ticket
                <input
                  required
                  disabled={busy || !!pending}
                  placeholder="QA-123"
                  pattern="[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}"
                  maxLength={29}
                  value={ticket}
                  onChange={(e) => setTicket(e.target.value)}
                />
              </label>
              <Button type="submit" variant="contained" disabled={busy}>
                {busy ? "Saving…" : pending ? "Retry same approval" : "Approve assessment"}
              </Button>
            </div>
          </form>
        )
      )}
      {pass && !approval && item.canApprove === false && !item.requestedByMe && (
        <p>Assessment approval requires a separate permission.</p>
      )}
      {item.canApprove === undefined && !approval && (
        <small>No sign-off recorded. Use Assessment review for decisions.</small>
      )}
      {pending ? (
        <Alert severity="warning">
          {error} The previous outcome is uncertain. Retry the identical approval or refresh reviews
          before continuing.
        </Alert>
      ) : (
        error && <Alert severity="error">{error} Refresh before retrying.</Alert>
      )}
    </article>
  );
}
export function Reviewer({ token, exit, dark, toggle }: Props) {
  const [items, setItems] = useState<Item[]>();
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const [request, refresh] = useState({ preserve: "" });
  useEffect(() => {
    let active = true;
    api<Item[]>("reviews", token)
      .then((rows) => {
        if (active) {
          setItems(rows);
          select(
            rows.some((r) => r.assessmentId === request.preserve)
              ? request.preserve
              : (rows[0]?.assessmentId ?? ""),
          );
        }
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) exit("Session expired. Sign in again.");
        else setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [token, request, exit]);
  const expireSession = useCallback(() => exit("Session expired. Sign in again."), [exit]);
  const item = items?.find((r) => r.assessmentId === selected);
  return (
    <div className="reviews">
      <header>
        <ClipboardCheck />
        <b>UCAP</b>
        <span>Assessment review</span>
        <div className="tools">
          <button
            type="button"
            className="icon"
            aria-label="Refresh reviews"
            onClick={() => {
              setItems(undefined);
              setError("");
              refresh({ preserve: selected });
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
        <h1>Assessment review</h1>
        <p>Latest 50 completed assessments in your review scope · Synthetic data only</p>
        {error ? (
          <Alert severity="error">{error}</Alert>
        ) : !items ? (
          <p role="status">Loading reviews…</p>
        ) : !items.length ? (
          <Alert severity="info">No completed assessments in your review scope.</Alert>
        ) : (
          <div className="review-grid">
            <fieldset className="review-list" aria-label="Completed assessments">
              {items.map((row) => (
                <button
                  type="button"
                  key={row.assessmentId}
                  aria-pressed={row.assessmentId === selected}
                  onClick={() => select(row.assessmentId)}
                >
                  <b>{row.assetName}</b>
                  <small>
                    {row.assessmentId.slice(0, 8)} ·{" "}
                    {row.approved
                      ? "Signed off"
                      : row.requestedByMe
                        ? "Requested by you"
                        : "Unsigned"}
                  </small>
                </button>
              ))}
            </fieldset>
            {item && (
              <Report
                key={item.assessmentId}
                item={item}
                token={token}
                expired={expireSession}
                onApproved={() =>
                  setItems((current) =>
                    current?.map((r) =>
                      r.assessmentId === item.assessmentId ? { ...r, approved: true } : r,
                    ),
                  )
                }
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
