import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import {
  Activity,
  ArrowRight,
  Bot,
  ChevronRight,
  KeyRound,
  LockKeyhole,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Assets } from "./Assets";
import { type Access, type Account, ApiError, api, failure, type Login, labels } from "./client";
import { type Edit, Editor } from "./Editor";
import { Reviewer } from "./Reviewer";
import { Rotation } from "./Rotation";
import "./style.css";

const pages = [
  { title: "Users", icon: Users, desc: "Manage people, sign-in methods and asset access." },
  {
    title: "Roles & permissions",
    icon: ShieldCheck,
    desc: "Define which actions a role allows across its assigned scope.",
  },
  {
    title: "Service accounts",
    icon: KeyRound,
    desc: "Manage machine identities and time-limited credentials.",
  },
  {
    title: "Activity",
    icon: Activity,
    desc: "Review the 25 most recent access changes in this organization.",
  },
  { title: "Teams", icon: UsersRound, desc: "Manage local members and their shared asset access." },
] as const;
function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 36" width="30" aria-hidden="true">
        <path fill="#52dec2" d="M1 1h7v17q0 6 8 10 8-4 8-10V1h7v17q0 11-15 18Q1 29 1 18Z" />
        <path fill="#fff" d="M12 1h8v16q0 3-4 5-4-2-4-5Z" />
      </svg>
      UCAP
    </div>
  );
}
function Credentials({
  start,
  notice,
}: {
  start: (l: Login, d: Access | null, registry: boolean) => void;
  notice: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dismissedNotice, setDismissedNotice] = useState<string>();
  const [workspace, setWorkspace] = useState("admin");
  const review = workspace === "review";
  const registry = workspace === "assets";
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDismissedNotice(notice);
    let session: Login | undefined;
    try {
      const data = new FormData(e.currentTarget);
      session = await api<Login>("session", undefined, "POST", {
        provider: "local",
        username: data.get("username"),
        password: data.get("password"),
      });
      const access = review || registry ? null : await api<Access>("admin/access", session.token);
      start(session, access, registry);
    } catch (e) {
      setError(failure(e));
      if (session) {
        await api("session", session.token, "DELETE").catch((revocation) => {
          if (!(revocation instanceof ApiError && revocation.status === 401)) {
            setError(`${failure(e)} Server revocation could not be confirmed.`);
          }
        });
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="welcome">
      <section>
        <Brand />
        <div className="intro">
          <div className="kicker">Engineering assurance</div>
          <h1>
            {registry ? "Asset registry" : review ? "Assessment review" : "Access administration"}
          </h1>
          <p>
            {registry
              ? "Inspect authorized snapshots, start assessments and follow request history."
              : review
                ? "Inspect findings and their evidence before signing off on a passing report."
                : "Control who can inspect assets, run assessments and read evidence."}
          </p>
        </div>
        <small>Uniform Compliance and Assurance Platform</small>
      </section>
      <form onSubmit={login}>
        <LockKeyhole size={29} />
        <h2>Sign in to UCAP</h2>
        <p>Use your local account.</p>
        <label>
          Workspace
          <select
            disabled={busy}
            value={workspace}
            onChange={(e) => {
              setWorkspace(e.target.value);
              setError("");
              setDismissedNotice(notice);
            }}
          >
            <option value="admin">Access administration</option>
            <option value="assets">Asset registry</option>
            <option value="review">Assessment review</option>
          </select>
        </label>
        {notice && notice !== dismissedNotice && (
          <Alert severity={notice.includes("revocation") ? "warning" : "info"}>{notice}</Alert>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        <label>
          Username
          <input name="username" autoComplete="username" required maxLength={64} />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
          />
        </label>
        <Button
          variant="contained"
          fullWidth
          type="submit"
          endIcon={<ArrowRight size={18} />}
          disabled={busy}
        >
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <small>Development environment · Synthetic data only</small>
      </form>
    </main>
  );
}

type Session = { login: Login; access: Access };
function Console({
  session,
  exit,
  dark,
  toggle,
}: {
  session: Session;
  exit: (reason: string) => void;
  dark: boolean;
  toggle: () => void;
}) {
  const [data, setData] = useState(session.access);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { token } = session.login;
  const { title, desc } = pages[page] ?? pages[0];
  const teamPage = page === 4;
  const service = page === 2;
  const person = page === 0;
  const actor = data.accounts.find((x) => x.id === data.actorId);
  const roleName = (id: string) => data.roles.find((x) => x.id === id)?.name ?? id;
  const target = (id: string) =>
    data.accounts.find((x) => x.id === id)?.username ??
    data.teams.find((t) => t.id === id)?.name ??
    roleName(id);
  const grants = (a: Pick<Account, "grants">) =>
    a.grants.map(
      (g) =>
        roleName(g.roleId) +
        " · " +
        (g.assetId
          ? (data.assets.find((x) => x.id === g.assetId)?.name ?? "Asset") +
            " " +
            g.assetId.slice(0, 8)
          : "Organization"),
    );
  const members = (ids: string[]) => ids.map(target).join(", ");
  const assignments = (a: Account) => [
    ...grants(a),
    ...data.teams
      .filter((t) => t.memberIds.includes(a.id))
      .flatMap((t) => grants(t).map((g) => `${g} via ${t.name}`)),
  ];
  const matches = (s: string) => s.toLowerCase().includes(search.toLowerCase().trim());
  const teams = data.teams.filter((t) =>
    matches([t.name, members(t.memberIds), ...grants(t)].join(" ")),
  );
  const accounts = data.accounts.filter((x) => (x.provider === "service") === service);
  const visible = accounts.filter(
    (a) =>
      matches([a.username, a.provider, ...assignments(a)].join(" ")) &&
      (status === "all" || a.disabled === (status === "disabled")),
  );
  const roles = data.roles.filter((r) =>
    matches([r.name, ...r.permissions.map((p) => labels[p])].join(" ")),
  );
  const changes = data.changes.filter((c) =>
    matches([target(c.actorId), target(c.targetId), labels[c.action], c.correlationId].join(" ")),
  );
  const count = teamPage
    ? teams.length
    : page === 1
      ? roles.length
      : page === 3
        ? changes.length
        : visible.length;
  const expired = () => exit("Your session expired. Sign in again.");
  async function refresh(message = "") {
    setEdit(undefined);
    setBusy(true);
    setNote("");
    setError("");
    try {
      setData(await api<Access>("admin/access", token));
      setNote(message);
    } catch (e) {
      if (e instanceof ApiError && [401, 403].includes(e.status)) expired();
      else setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  function go(i: number) {
    setPage(i);
    setStatus("all");
    setSearch("");
    setNote("");
  }
  function open(e: Edit) {
    setNote("");
    setEdit(e);
  }
  const date = (s: string) =>
    new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="shell">
      <aside>
        <Brand />
        <div className="kicker">Administration</div>
        <nav aria-label="Administration">
          {pages.map(({ title, icon: Icon }, i) => (
            <button
              type="button"
              key={title}
              aria-current={page === i ? "page" : undefined}
              onClick={() => go(i)}
            >
              <Icon size={18} />
              {title}
            </button>
          ))}
        </nav>
        <div className="session">
          <b>{actor?.username}</b>
          <small>Local administrator</small>
          <button type="button" onClick={() => exit("")}>
            <LogOut size={17} />
            Sign out
          </button>
        </div>
      </aside>
      <main className="content">
        <header>
          <span>Access control</span>
          <ChevronRight size={15} />
          <b>{title}</b>
          <div className="tools">
            <button
              type="button"
              aria-label="Refresh"
              title="Refresh"
              className="icon"
              disabled={busy}
              onClick={() => refresh("Up to date")}
            >
              <RefreshCw size={18} />
            </button>
            <button
              type="button"
              className="icon"
              aria-label="Toggle color theme"
              title="Toggle color theme"
              onClick={toggle}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>
        <section className="body">
          <div className="line heading">
            <div>
              <h1>{title}</h1>
              <p>{desc}</p>
            </div>
            {page === 3 && <Rotation token={token} expired={expired} />}
            {page !== 3 && (
              <Button
                variant="contained"
                startIcon={<Plus size={18} />}
                disabled={busy || !!error}
                onClick={() =>
                  open({ kind: teamPage ? "team" : person ? "user" : service ? "service" : "role" })
                }
              >
                Create {teamPage ? "team" : person ? "user" : service ? "service account" : "role"}
              </Button>
            )}
          </div>
          {error && (
            <Alert severity="error" action={<Button onClick={() => refresh()}>Refresh</Button>}>
              {error}
            </Alert>
          )}
          {note && (
            <Alert severity="success" onClose={() => setNote("")}>
              {note}
            </Alert>
          )}
          <article aria-busy={busy}>
            <div className="toolbar">
              <div className="search">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search"
                  placeholder={`Search ${title.toLowerCase()}`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              {(person || service) && (
                <select
                  aria-label="Filter by status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  <option value="enabled">Enabled</option>
                  <option value="disabled">Disabled</option>
                </select>
              )}
              <small>{busy ? "Updating…" : `${count} result${count === 1 ? "" : "s"}`}</small>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {(teamPage
                      ? ["Team", "Members", "Assignments", ""]
                      : page === 1
                        ? ["Role", "Permissions", "Assigned to", ""]
                        : page === 3
                          ? ["Time", "Change", "Operator", "Reference"]
                          : [
                              person ? "User" : "Service account",
                              "Status",
                              "Assignments",
                              service ? "Credential" : "Provider",
                              "",
                            ]
                    ).map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {teamPage
                    ? teams.map((t) => (
                        <tr key={t.id}>
                          <td>
                            <b>{t.name}</b>
                          </td>
                          <td data-label="Members">{members(t.memberIds) || "No members"}</td>
                          <td data-label="Assignments">
                            {grants(t).map((g) => (
                              <span key={g} className="tag">
                                {g}
                              </span>
                            ))}
                            {!t.grants.length && "Unassigned"}
                          </td>
                          <td>
                            <Button
                              disabled={busy || !!error}
                              onClick={() => open({ kind: "team", team: t })}
                            >
                              Edit
                            </Button>
                          </td>
                        </tr>
                      ))
                    : page === 1
                      ? roles.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <b>{r.name}</b>
                            </td>
                            <td data-label="Permissions">
                              {r.permissions.map((p) => (
                                <span className="tag" key={p}>
                                  {labels[p]}
                                </span>
                              ))}
                              {!r.permissions.length && "No permissions"}
                            </td>
                            <td>
                              {
                                data.accounts.filter((a) => a.grants.some((g) => g.roleId === r.id))
                                  .length
                              }{" "}
                              accounts ·{" "}
                              {
                                data.teams.filter((t) => t.grants.some((g) => g.roleId === r.id))
                                  .length
                              }{" "}
                              teams
                            </td>
                            <td>
                              {r.locked ? (
                                <small>Protected</small>
                              ) : (
                                <Button
                                  disabled={busy || !!error}
                                  onClick={() => open({ kind: "role", role: r })}
                                >
                                  Edit
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))
                      : page === 3
                        ? changes.map((c) => (
                            <tr key={c.correlationId}>
                              <td>{date(c.occurredAt)}</td>
                              <td>
                                <b>{labels[c.action]}</b>
                                <small>
                                  {target(c.targetId)} · v{c.version}
                                </small>
                              </td>
                              <td data-label="Operator">{target(c.actorId)}</td>
                              <td className="reference" data-label="Reference">
                                {c.correlationId}
                              </td>
                            </tr>
                          ))
                        : visible.map((a) => (
                            <tr key={a.id}>
                              <td>
                                <div className="identity">
                                  <span>
                                    {service ? <Bot size={19} /> : <UserRound size={18} />}
                                  </span>
                                  <div>
                                    <b>{a.username}</b>
                                    <small>
                                      {a.id === data.actorId ? "You" : a.id.slice(0, 8)}
                                    </small>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <span className={`badge ${a.disabled ? "off" : "on"}`}>
                                  {a.disabled ? "Disabled" : "Enabled"}
                                </span>
                              </td>
                              <td>
                                {assignments(a).map((v) => (
                                  <span key={v} className="tag">
                                    {v}
                                  </span>
                                ))}
                                {!assignments(a).length && <small>Unassigned</small>}
                              </td>
                              <td data-label={service ? "Credential" : "Provider"}>
                                {service ? (
                                  <>
                                    <small>
                                      {a.expiresAt
                                        ? `Expires ${date(a.expiresAt)}`
                                        : "No active token"}
                                    </small>
                                    {!a.disabled && a.grants.length > 0 && (
                                      <Button
                                        size="small"
                                        disabled={busy || !!error}
                                        onClick={() => open({ kind: "rotate", account: a })}
                                      >
                                        {a.expiresAt ? "Rotate" : "Issue token"}
                                      </Button>
                                    )}
                                    {a.expiresAt && (
                                      <Button
                                        size="small"
                                        color="error"
                                        disabled={busy || !!error}
                                        onClick={() => open({ kind: "revoke", account: a })}
                                      >
                                        Revoke
                                      </Button>
                                    )}
                                  </>
                                ) : a.provider === "ldap" ? (
                                  "LDAP"
                                ) : (
                                  "Local"
                                )}
                              </td>
                              <td>
                                {a.locked ? (
                                  <small>Protected</small>
                                ) : (
                                  <Button
                                    disabled={busy || !!error}
                                    onClick={() =>
                                      open({ kind: service ? "service" : "user", account: a })
                                    }
                                  >
                                    Edit
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                </tbody>
              </table>
            </div>
            {!count && (
              <div className="empty">
                <ShieldCheck size={32} />
                <h3>
                  {search || status !== "all"
                    ? "No matches"
                    : page === 3
                      ? "No changes yet"
                      : teamPage
                        ? "No teams yet"
                        : "No accounts yet"}
                </h3>
                <p>
                  {search || status !== "all"
                    ? "Try another search or filter."
                    : page === 3
                      ? "Changes to access will appear here."
                      : teamPage
                        ? "Create a team to share asset access."
                        : "Create an account to get started."}
                </p>
              </div>
            )}
          </article>
          <footer>Development environment · Synthetic data only</footer>
        </section>
      </main>
      {edit && (
        <Editor
          data={data}
          edit={edit}
          close={() => setEdit(undefined)}
          done={refresh}
          token={token}
          expired={expired}
        />
      )}
    </div>
  );
}
function App() {
  const [session, setSession] = useState<{
    login: Login;
    access: Access | null;
    registry: boolean;
  }>();
  const [notice, setNotice] = useState("");
  const sessionEpoch = useRef(0);
  const [dark, setDark] = useState(false);
  const theme = useMemo(
    () =>
      createTheme({
        palette: { mode: dark ? "dark" : "light", primary: { main: dark ? "#64dec6" : "#006f61" } },
        shape: { borderRadius: 10 },
        typography: {
          fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif',
          button: { textTransform: "none", fontWeight: 650 },
        },
        components: { MuiButton: { defaultProps: { disableElevation: true } } },
      }),
    [dark],
  );
  const exit = useCallback(
    (reason: string) => {
      const epoch = ++sessionEpoch.current;
      setNotice(reason);
      setSession(undefined);
      if (session) {
        void api("session", session.login.token, "DELETE").catch((e) => {
          if (sessionEpoch.current === epoch && !(e instanceof ApiError && e.status === 401)) {
            setNotice("Signed out here. Server revocation could not be confirmed.");
          }
        });
      }
    },
    [session],
  );
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    if (!session) return;
    const timeout = window.setTimeout(
      () => {
        sessionEpoch.current++;
        setSession(undefined);
        setNotice("Session expired. Sign in again.");
      },
      Math.max(0, Date.parse(session.login.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [session]);
  return (
    <ThemeProvider theme={theme}>
      {session ? (
        session.registry ? (
          <Assets
            token={session.login.token}
            exit={exit}
            dark={dark}
            toggle={() => setDark(!dark)}
          />
        ) : session.access ? (
          <Console
            session={{ login: session.login, access: session.access }}
            exit={exit}
            dark={dark}
            toggle={() => setDark(!dark)}
          />
        ) : (
          <Reviewer
            token={session.login.token}
            exit={exit}
            dark={dark}
            toggle={() => setDark(!dark)}
          />
        )
      ) : (
        <Credentials
          notice={notice}
          start={(login, access, registry) => {
            sessionEpoch.current++;
            setNotice("");
            setSession({ login, access, registry });
          }}
        />
      )}
    </ThemeProvider>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<App />);
