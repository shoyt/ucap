import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { ApiError, api, failure } from "./client";

type Status = {
  activeVersion: number;
  remaining: number;
  retained: number;
  latest: null | {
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
const path = "admin/key-rotations";
export function Rotation({ token, expired }: { token: string; expired: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [ticket, setTicket] = useState("");
  const [confirmed, setConfirmed] = useState(false);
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
  async function refresh(submit = false) {
    if (busy) return;
    setOpen(true);
    setBusy(true);
    setError("");
    setConfirmed(false);
    setStatus(undefined);
    try {
      if (submit) {
        await api(
          path,
          token,
          "POST",
          { action, target, ticket, expectedVersion: action === "start" ? 0 : job?.version },
          crypto.randomUUID(),
        );
      }
      setTicket("");
      setStatus(await api<Status>(path, token));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) expired();
      else
        setError(
          e instanceof ApiError && e.status === 403
            ? "Only the original local administrator can manage installation keys."
            : failure(e),
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button startIcon={<KeyRound size={18} />} variant="outlined" onClick={() => refresh()}>
        Key rotation
      </Button>
      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        aria-labelledby="rotation-title"
        fullWidth
        maxWidth="sm"
      >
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
                  placeholder="ROT-123"
                  maxLength={29}
                  onChange={(e) => setTicket(e.target.value)}
                />
              </label>
              <label className="check rotation-confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {action === "start"
                  ? "I verified the recovery copy for this installation."
                  : `I authorize this change for key v${target} across the installation.`}
              </label>
              <Button
                variant="contained"
                color={action === "cancel" ? "warning" : "primary"}
                disabled={!confirmed || !/^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$/.test(ticket)}
                onClick={() => refresh(true)}
              >
                {title}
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
          <Button disabled={busy} onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
