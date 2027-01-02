import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { type FormEvent, useEffect, useState } from "react";
import { ApiError, api, failure } from "./client";

const names = {
  open: "Open remediation",
  submit: "Submit for review",
  return: "Return for changes",
  close: "Close remediation",
  reopen: "Reopen remediation",
  accept: "Accept risk",
  revoke: "Revoke acceptance",
};
type Action = keyof typeof names;
type Intent = {
  key: string;
  body: { action: Action; version: number; ticket: string; justification: string; days?: number };
};
type Entry = {
  id: string;
  ticket: string;
  justification: string;
  actorId: string;
  action: Action;
  occurredAt: string;
  deadline: string | null;
  correlationId: string;
};
type RecordState = {
  version: number;
  riskStatus: "none" | "active" | "revoked" | "expired";
  expiresAt: string | null;
  remediationStatus: "none" | "open" | "submitted" | "closed";
  dueAt: string | null;
  ownerId: string | null;
  events: Entry[];
  actions: Action[];
};
type Props = {
  path: string;
  token: string;
  control: string;
  critical: boolean;
  expired: () => void;
};

const date = (value: string) => new Date(value).toLocaleString();
function problem(e: unknown) {
  if (e instanceof ApiError && e.status === 403)
    return "You cannot make this decision. Refresh to check permissions.";
  return failure(e);
}

export function Governance({ path, token, control, critical, expired }: Props) {
  const url = `${path}/findings/${encodeURIComponent(control)}/governance`;
  const [record, setRecord] = useState<RecordState>();
  const [action, choose] = useState<Action>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Intent>();
  const [saved, setSaved] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    api<RecordState>(url, token)
      .then((value) => {
        if (active) setRecord(value);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) expired();
        else if (!(e instanceof ApiError && e.status === 404)) setError(problem(e));
      });
    return () => {
      active = false;
    };
  }, [url, token, expired]);
  useEffect(() => {
    if (!record) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [record]);

  const timed = action === "accept" || action === "open" || action === "reopen";
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!record || !action || saving || (error && !pending)) return;
    let request = pending;
    if (!request) {
      const data = new FormData(e.currentTarget);
      request = {
        key: crypto.randomUUID(),
        body: {
          action,
          version: record.version,
          ticket: String(data.get("ticket")).trim(),
          justification: String(data.get("reason")).trim(),
          ...(timed ? { days: Number(data.get("days")) } : {}),
        },
      };
    }
    setSaving(true);
    setSaved("");
    setError("");
    let accepted = false;
    try {
      await api(url, token, "POST", request.body, request.key);
      accepted = true;
      setPending(undefined);
      const next = await api<RecordState>(url, token);
      setRecord(next);
      choose(undefined);
      setNow(Date.now());
      setSaved(`Recorded · ${names[request.body.action]}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) expired();
      else if (!accepted && (!(e instanceof ApiError) || e.status >= 500)) {
        setPending(request);
        setError(problem(e));
      } else {
        setPending(undefined);
        setRecord(undefined);
        setError(accepted ? "Decision recorded." : problem(e));
      }
    } finally {
      setSaving(false);
    }
  }
  if (error && !pending)
    return <Alert severity="warning">{error} Refresh reviews before continuing.</Alert>;
  if (!record) return null;
  const overdue =
    record.dueAt && Date.parse(record.dueAt) <= now && record.remediationStatus !== "closed";
  const expiredRisk =
    record.expiresAt && Date.parse(record.expiresAt) <= now && record.riskStatus === "active";
  return (
    <section className="governance" aria-label={`Decisions for ${control}`}>
      <div className="line">
        <b>
          Remediation · {record.remediationStatus}
          {overdue ? " · overdue" : ""}
        </b>
        <b>Risk · {expiredRisk ? "expired" : record.riskStatus}</b>
      </div>
      {record.ownerId && record.dueAt && (
        <small>
          Owner {record.ownerId} · Due {date(record.dueAt)}
        </small>
      )}
      {record.expiresAt && <small>Acceptance deadline · {date(record.expiresAt)}</small>}
      <p>
        {critical ? "Critical finding. Risk acceptance is unavailable. " : ""}Decisions leave the
        finding and release gate unchanged.
      </p>
      {record.events.length > 0 && (
        <details>
          <summary>Decision history ({record.events.length})</summary>
          <ol>
            {record.events.map((event) => (
              <li key={event.id}>
                <b>
                  {event.ticket} · {names[event.action]}
                </b>
                <p>{event.justification}</p>
                <small>
                  {date(event.occurredAt)} · Actor {event.actorId}
                </small>
                {event.deadline && <small>Deadline · {date(event.deadline)}</small>}
                <small>Reference · {event.correlationId}</small>
              </li>
            ))}
          </ol>
        </details>
      )}
      {saved && <p role="status">{saved}</p>}
      {action ? (
        <form onSubmit={save}>
          <fieldset disabled={saving || !!pending}>
            <legend>
              {names[action]} · {control}
            </legend>
            {action === "close" && (
              <p>
                Closing a ticket records a human decision. Only a new assessment can verify the fix.
              </p>
            )}
            {(action === "open" || action === "reopen") && (
              <p>You will be recorded as the remediation owner.</p>
            )}
            <div className="review-action">
              <label>
                Ticket
                <input
                  required
                  name="ticket"
                  pattern="[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}"
                  placeholder="QA-123"
                  maxLength={29}
                />
              </label>
              {timed && (
                <label>
                  {action === "accept" ? "Expires in days" : "Due in days"}
                  <input type="number" required name="days" min={1} max={30} defaultValue={7} />
                </label>
              )}
            </div>
            <label>
              Justification
              <textarea
                name="reason"
                rows={3}
                required
                minLength={10}
                maxLength={500}
                placeholder="10–500 characters · Synthetic details only"
              />
            </label>
            {!pending && (
              <>
                <Button type="submit" variant="contained">
                  {saving ? "Saving…" : "Confirm decision"}
                </Button>
                <Button onClick={() => choose(undefined)}>Cancel</Button>
              </>
            )}
          </fieldset>
          {pending && (
            <>
              <Alert severity="warning">
                {error} The previous outcome is uncertain. Retry the identical decision or refresh
                reviews before continuing.
              </Alert>
              <Button type="submit" variant="contained" disabled={saving}>
                {saving ? "Saving…" : "Retry same decision"}
              </Button>
            </>
          )}
        </form>
      ) : (
        <div className="governance-actions">
          {record.actions.map((a) => (
            <Button
              key={a}
              variant="outlined"
              onClick={() => {
                choose(a);
                setSaved("");
              }}
            >
              {names[a]}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
