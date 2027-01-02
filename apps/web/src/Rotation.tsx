import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { ApiError, api, failure, versionReceipt } from "./client";

type Status = {
  activeVersion: number;
  remaining: number;
  retained: number;
  latest: null | {
    id: string;
    state: "queued" | "running" | "completed" | "failed" | "canceled";
    target: number;
    version: number;
  };
  events: {
    rotationId: string;
    version: number;
    state: string;
    occurredAt: string;
    ticket: string | null;
    actorId: string;
    correlationId: string;
  }[];
};
type RotationIntent = {
  key: string;
  rotationId?: string;
  body: { action: "start" | "cancel" | "resume"; target: number; ticket: string; version: number };
};
const path = "admin/key-rotations";
const conflicts = ["VERSION_CONFLICT", "VERSION_OR_STATE_CONFLICT", "IDEMPOTENCY_CONFLICT"];
const validTicket = /^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$/;
export function Rotation({ token, expired }: { token: string; expired: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [ticket, setTicket] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState<RotationIntent>();
  const job = status?.latest;
  const action =
    !job || job.state === "completed"
      ? "start"
      : job.state === "queued" || job.state === "running"
        ? "cancel"
        : "resume";
  const target = action === "start" ? (status?.activeVersion ?? 0) + 1 : job?.target;
  const title = { start: "Start rotation", cancel: "Cancel rotation", resume: "Resume rotation" }[
    action
  ];
  function reportError(e: unknown, accepted = false) {
    if (e instanceof ApiError && e.status === 401) expired();
    else if (accepted)
      setError("Rotation request accepted. Refresh status before taking another action.");
    else
      setError(
        e instanceof ApiError && e.status === 403
          ? "Only the original local administrator can manage installation keys."
          : failure(e),
      );
  }
  async function refresh() {
    if (busy) return;
    setOpen(true);
    setBusy(true);
    setError("");
    setConfirmed(false);
    setPending(undefined);
    setStatus(undefined);
    setTicket("");
    try {
      setStatus(await api<Status>(path, token));
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy || !status) return;
    // Keep a single immutable intent in the mounted dialog when the outcome
    // is uncertain. A new status read always requires a new confirmation.
    let request = pending;
    if (!request) {
      const version = action === "start" ? 0 : job?.version;
      if (!confirmed || !validTicket.test(ticket) || target === undefined || version === undefined)
        return;
      const rotationId = action === "start" ? undefined : job?.id;
      if (action !== "start" && !rotationId) return;
      request = { body: { action, target, ticket, version }, key: crypto.randomUUID(), rotationId };
    }
    setBusy(true);
    setError("");
    let accepted = false;
    try {
      versionReceipt(
        await api(path, token, "POST", request.body, request.key),
        request.body.version,
        request.rotationId,
      );
      accepted = true;
      setPending(undefined);
      setConfirmed(false);
      setStatus(undefined);
      setTicket("");
      setStatus(await api<Status>(path, token));
    } catch (e) {
      const definitive =
        e instanceof ApiError &&
        (e.status === 401 || e.status === 403 || conflicts.includes(e.code));
      if (!accepted && !definitive && (pending || !(e instanceof ApiError) || e.status >= 500))
        setPending(request);
      else {
        setPending(undefined);
        setConfirmed(false);
        setStatus(undefined);
      }
      reportError(e, accepted);
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy) return;
    setOpen(false);
    setPending(undefined);
    setConfirmed(false);
    setStatus(undefined);
    setTicket("");
    setError("");
  }
  return (
    <>
      <Button startIcon={<KeyRound size={18} />} variant="outlined" onClick={() => refresh()}>
        Key rotation
      </Button>
      <Dialog open={open} onClose={close} aria-labelledby="rotation-title" fullWidth maxWidth="sm">
        <DialogTitle id="rotation-title">Evidence key rotation</DialogTitle>
        <DialogContent dividers aria-busy={busy}>
          {busy && <p role="status">Checking rotation status…</p>}
          {error && <Alert severity="error">{error}</Alert>}
          {status && (
            <>
              <div className="line">
                <strong>Active key v{status.activeVersion}</strong>
                <span className="badge">{job?.state ?? "No rotations"}</span>
              </div>
              {job && <small>Current request version {job.version}</small>}
              <p>
                {status.remaining} verified {status.remaining === 1 ? "object" : "objects"} awaiting
                rewrap · {status.retained} other {status.retained === 1 ? "object" : "objects"}{" "}
                using older keys
              </p>
              <Alert severity={job?.state === "failed" ? "error" : "info"}>
                {action === "start"
                  ? `Stage key v${target} on the host and verify a separate recovery copy of all key versions first.`
                  : action === "cancel"
                    ? "Cancellation stops further rewraps. Activated keys and completed changes stay in place."
                    : `Check the original mounted keys and resolve any failures before resuming v${target}.`}
              </Alert>
              <label>
                Change ticket
                <input
                  value={ticket}
                  disabled={busy || !!pending}
                  placeholder="ROT-123"
                  maxLength={29}
                  onChange={(e) => setTicket(e.target.value)}
                />
              </label>
              <label className="check rotation-confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy || !!pending}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {action === "start"
                  ? "I verified the recovery copy for this installation."
                  : `I authorize this change for key v${target} across the installation.`}
              </label>
              {pending && (
                <Alert severity="warning">
                  The previous outcome is uncertain. Retry the identical request or refresh status
                  before choosing a new action.
                </Alert>
              )}
              <Button
                variant="contained"
                color={action === "cancel" ? "warning" : "primary"}
                disabled={busy || (!pending && (!confirmed || !validTicket.test(ticket)))}
                onClick={submit}
              >
                {pending ? "Retry same request" : title}
              </Button>
              <h3>Recent events</h3>
              {status.events.length === 0 && <p>No rotation activity yet.</p>}
              {status.events.map((e) => (
                <details className="rotation-event" key={e.rotationId + e.version}>
                  <summary>
                    {e.state} · {new Date(e.occurredAt).toLocaleString()} {e.ticket}
                  </summary>
                  <small>Operator {e.actorId}</small>
                  <small>
                    Rotation {e.rotationId} · revision {e.version}
                  </small>
                  <small>Request {e.correlationId}</small>
                </details>
              ))}
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => refresh()}>
            Refresh status
          </Button>
          <Button disabled={busy} onClick={close}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
