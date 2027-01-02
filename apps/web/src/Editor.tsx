import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { Copy, Plus, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  type Access,
  type Account,
  ApiError,
  accessReceipt,
  api,
  type Change,
  failure,
  type Grant,
  labels,
  type Role,
  type Team,
} from "./client";
export type Edit =
  | { kind: "team"; team?: Team }
  | { kind: "role"; role?: Role }
  | { kind: "user" | "service" | "rotate" | "revoke"; account?: Account };
type Props = {
  edit: Edit;
  data: Access;
  token: string;
  close: () => void;
  done: (message: string) => void;
  expired: () => void;
};
export function Editor({ edit, data, token, close, done, expired }: Props) {
  const role = edit.kind === "role" ? edit.role : undefined;
  const account = edit.kind !== "role" && edit.kind !== "team" ? edit.account : undefined;
  const team = edit.kind === "team" ? edit.team : undefined;
  const [memberIds, setMembers] = useState(team?.memberIds ?? []);
  const scoped = edit.kind === "team" || edit.kind === "service";
  const machine = edit.kind === "service";
  const [name, setName] = useState(team?.name ?? role?.name ?? account?.username ?? "");
  const [disabled, setDisabled] = useState(account?.disabled ?? false);
  const [grants, setGrants] = useState(() =>
    (team?.grants ?? account?.grants ?? []).map((g) => ({ ...g, rowId: crypto.randomUUID() })),
  );
  const [perms, setPerms] = useState(role?.permissions ?? []);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<Change>();
  const [copied, setCopied] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [uncertain, setUncertain] = useState<{
    path: string;
    method: string;
    body: unknown;
    key: string;
  }>();
  const [refreshRequired, setRefreshRequired] = useState(false);
  const closeEditor = () =>
    uncertain || refreshRequired
      ? done("Check the refreshed record before repeating the change.")
      : close();
  const roles = data.roles.filter(
    (r) =>
      !r.permissions.includes("access.manage") &&
      (!account?.mappedRoleId || r.id === account.mappedRoleId),
  );
  const credential = edit.kind === "rotate" || edit.kind === "revoke";
  const title =
    edit.kind === "rotate"
      ? account?.expiresAt
        ? "Rotate credential"
        : "Issue credential"
      : edit.kind === "revoke"
        ? "Revoke credential"
        : (team || account || role ? "Edit " : "Create ") +
          (machine ? "service account" : edit.kind);
  const update = (i: number, item: Grant) =>
    setGrants(grants.map((g, index) => (index === i ? { ...g, ...item } : g)));
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || refreshRequired) return;
    const entity = team ?? account ?? role;
    const resource =
      edit.kind === "team"
        ? "teams"
        : edit.kind === "role"
          ? "roles"
          : edit.kind === "user"
            ? "users"
            : "service-accounts";
    const path =
      "admin/" +
      resource +
      (entity ? `/${entity.id}` : "") +
      (credential ? (edit.kind === "rotate" ? "/credentials" : "/revocations") : "");
    const clean = grants.map(({ roleId, assetId }) => ({ roleId, assetId }));
    const fields =
      edit.kind === "team"
        ? { name: name.trim(), memberIds, grants: clean }
        : edit.kind === "role"
          ? { name: name.trim(), permissions: perms }
          : credential
            ? edit.kind === "rotate"
              ? { days }
              : {}
            : account
              ? { disabled, grants: clean }
              : {
                  username: name,
                  grants: clean,
                  ...(!machine && !uncertain
                    ? { password: new FormData(e.currentTarget).get("password") }
                    : {}),
                };
    // A disabled form omits password inputs. Preserve the complete original request
    // in this mounted editor only; never reconstruct an ambiguous write from the form.
    const request = uncertain ?? {
      path,
      method: entity && !credential ? "PUT" : "POST",
      body: { ...fields, ...(entity ? { version: entity.version } : {}) },
      key,
    };
    setBusy(true);
    setError("");
    try {
      const result = accessReceipt(
        await api<unknown>(request.path, token, request.method, request.body, request.key),
        entity?.version ?? 0,
        entity?.id,
        edit.kind === "rotate",
      );
      setUncertain(undefined);
      if (result.token) setShown(result);
      else
        done(
          result.replayed && credential
            ? "Request already completed. Rotate again if you lost the token."
            : `${title} · Saved`,
        );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        expired();
        return;
      }
      if (
        err instanceof ApiError &&
        (err.status === 403 ||
          err.code === "VERSION_CONFLICT" ||
          err.code === "VERSION_OR_STATE_CONFLICT" ||
          err.code === "IDEMPOTENCY_CONFLICT")
      ) {
        setUncertain(undefined);
        setRefreshRequired(true);
      } else if (!(err instanceof ApiError) || err.status >= 500) setUncertain(request);
      else if (!uncertain) setKey(crypto.randomUUID());
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }
  if (shown?.token)
    return (
      <Dialog open fullWidth maxWidth="sm" aria-labelledby="issued">
        <DialogTitle id="issued">Save this credential now</DialogTitle>
        <DialogContent>
          <p>
            This is the only time you can see the token for <strong>{name}</strong>. Store it
            securely. It expires {new Date(shown.expiresAt ?? "").toLocaleString()}.
          </p>
          <textarea
            readOnly
            aria-label="Service token"
            value={shown.token}
            onFocus={(e) => e.target.select()}
          />
          <Button
            startIcon={<Copy size={16} />}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(shown.token ?? "");
                setCopied(true);
              } catch {
                setError("Select and copy the token manually.");
              }
            }}
          >
            {copied ? "Copied" : "Copy token"}
          </Button>
          {error && <Alert severity="warning">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => done("Credential issued")}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    );
  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) closeEditor();
      }}
      fullWidth
      maxWidth="sm"
      aria-labelledby="edit-title"
    >
      <DialogTitle id="edit-title" className="line">
        {title}
        <button
          type="button"
          className="icon"
          aria-label="Close"
          disabled={busy}
          onClick={closeEditor}
        >
          <X size={19} />
        </button>
      </DialogTitle>
      <form onSubmit={save}>
        <DialogContent dividers>
          {error && <Alert severity="error">{error}</Alert>}
          {uncertain && (
            <Alert severity="warning">
              The outcome is unknown. Retry sends the exact original request without changes. Close
              and refresh to inspect the current record instead.
            </Alert>
          )}
          <fieldset disabled={busy || !!uncertain || refreshRequired}>
            {edit.kind === "role" ? (
              <>
                <label>
                  Role name
                  <input
                    required
                    autoComplete="off"
                    minLength={2}
                    maxLength={64}
                    pattern="[A-Za-z0-9][A-Za-z0-9 ._\-]{0,62}[A-Za-z0-9]"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <h3>Permissions</h3>
                <p>Changes apply to all members on their next permission check.</p>
                <div className="checks">
                  {data.permissions.map((p) => (
                    <label key={p} className="check">
                      <input
                        type="checkbox"
                        checked={perms.includes(p)}
                        onChange={(e) =>
                          setPerms(e.target.checked ? [...perms, p] : perms.filter((v) => v !== p))
                        }
                      />
                      {labels[p] ?? p}
                    </label>
                  ))}
                </div>
              </>
            ) : credential ? (
              <>
                <p>
                  Account · <strong>{name}</strong>
                </p>
                {edit.kind === "rotate" && (
                  <label>
                    Lifetime in days
                    <input
                      required
                      type="number"
                      min={1}
                      max={30}
                      value={days || ""}
                      onChange={(e) => setDays(Number(e.target.value))}
                    />
                  </label>
                )}
                <Alert severity="warning">
                  {edit.kind === "revoke"
                    ? "All clients using this token will lose access immediately."
                    : "Any previous token stops working immediately. Save the new token before closing."}
                </Alert>
              </>
            ) : (
              <>
                {edit.kind === "team" ? (
                  <>
                    <label>
                      Team name
                      <input
                        required
                        autoComplete="off"
                        minLength={2}
                        maxLength={64}
                        pattern="[A-Za-z0-9][A-Za-z0-9 ._\-]{0,62}[A-Za-z0-9]"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                    <h3>Members · {memberIds.length} / 100</h3>
                    <p>
                      Local users inherit these grants alongside their direct access. Changes apply
                      on the next permission check.
                    </p>
                    <div className="checks">
                      {data.accounts
                        .filter((a) => a.provider === "local" && !a.locked)
                        .map((a) => (
                          <label key={a.id} className="check">
                            <input
                              type="checkbox"
                              checked={memberIds.includes(a.id)}
                              disabled={memberIds.length >= 100 && !memberIds.includes(a.id)}
                              onChange={(e) =>
                                setMembers(
                                  e.target.checked
                                    ? [...memberIds, a.id]
                                    : memberIds.filter((id) => id !== a.id),
                                )
                              }
                            />
                            {a.username}
                            {a.disabled ? " (disabled)" : ""}
                          </label>
                        ))}
                    </div>
                  </>
                ) : account ? (
                  <>
                    <div className="line">
                      <b>{name}</b>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={!disabled}
                          onChange={(e) => setDisabled(!e.target.checked)}
                        />
                        Enabled
                      </label>
                    </div>
                    <Alert severity="info">
                      Saving invalidates existing {machine ? "credentials" : "sessions"}.{" "}
                      {machine ? "Issue a new token after saving." : ""}
                    </Alert>
                  </>
                ) : (
                  <>
                    <label>
                      {machine ? "Account name" : "Username"}
                      <input
                        autoComplete="off"
                        required
                        minLength={3}
                        maxLength={64}
                        pattern="[a-z0-9][a-z0-9._\-]{2,63}"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                    <small>
                      3–64 lowercase letters, digits, periods, hyphens or underscores. Start with a
                      letter or digit.
                    </small>
                    {!machine && (
                      <label>
                        Initial password
                        <input
                          type="password"
                          name="password"
                          autoComplete="new-password"
                          required
                          minLength={15}
                          maxLength={128}
                          placeholder="15–128 characters"
                        />
                      </label>
                    )}
                  </>
                )}
                <h3>Role assignments</h3>
                <p>
                  {scoped
                    ? "Teams and service accounts require an individual asset for each role."
                    : "Select an asset to restrict a role. Registration needs organization scope."}
                </p>
                {grants.map((g, i) => (
                  <div className="grant" key={g.rowId}>
                    <label>
                      Role
                      <select
                        required
                        value={g.roleId}
                        onChange={(e) => update(i, { ...g, roleId: e.target.value })}
                      >
                        <option value="">Choose role</option>
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Scope
                      <select
                        required={scoped}
                        value={g.assetId ?? ""}
                        onChange={(e) => update(i, { ...g, assetId: e.target.value || null })}
                      >
                        <option value="">{scoped ? "Choose asset" : "Organization"}</option>
                        {data.assets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} · {a.id.slice(0, 8)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="icon"
                      type="button"
                      aria-label={`Remove grant ${i + 1}`}
                      onClick={() => setGrants(grants.filter((_, index) => i !== index))}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
                {roles.length === 0 ? (
                  <Alert severity="info">Create a role before assigning access.</Alert>
                ) : scoped && data.assets.length === 0 ? (
                  <Alert severity="info">
                    Register an asset through the API or CLI before assigning access.
                  </Alert>
                ) : (
                  <Button
                    disabled={grants.length >= 32}
                    startIcon={<Plus size={16} />}
                    onClick={() =>
                      setGrants([
                        ...grants,
                        { roleId: "", assetId: null, rowId: crypto.randomUUID() },
                      ])
                    }
                  >
                    Add grant
                  </Button>
                )}
                {grants.length === 0 && (
                  <small>
                    {edit.kind === "team"
                      ? "No access granted by this team."
                      : "No direct grants. Team access is managed separately."}
                  </small>
                )}
              </>
            )}
          </fieldset>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={closeEditor}>
            {uncertain || refreshRequired ? "Close and refresh" : "Cancel"}
          </Button>
          {!refreshRequired && (
            <Button
              type="submit"
              variant="contained"
              color={edit.kind === "revoke" || disabled ? "error" : "primary"}
              disabled={busy}
            >
              {busy
                ? "Saving…"
                : uncertain
                  ? "Retry original request"
                  : credential
                    ? title
                    : "Save changes"}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
