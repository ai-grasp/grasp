/**
 * Git-Provider-Erkennung + Verbindungstest für Repositories.
 *
 * Ein Repo wird per SSH (Deploy Key des Projekts) oder HTTPS (mit PAT)
 * angebunden. Vor dem Speichern wird der Zugang getestet — dabei wird
 * nebenbei der Provider erkannt (GitHub, GitLab, Bitbucket, Gitea,
 * Azure DevOps, …) anhand von Domain und Headers.
 */
import { fetchCodeOwners, isCodeOwner } from "./codeowners";
import type { RepoIssue } from "./workflow-rules";

/** Erkannte oder nicht zuordenbare Git-Provider. */
export type GitProvider =
  | "github"
  | "gitlab"
  | "bitbucket"
  | "gitea"
  | "azure-devops"
  | "unknown";

/** Ergebnis des Verbindungstests. */
export interface RepoTestResult {
  ok: boolean;
  provider: GitProvider;
  /** Menschliche Beschreibung, was getestet/erkannt wurde. */
  message: string;
  /**
   * Beim PAT ermittelter Nutzername (Provider-/user-Endpunkt); null
   * ohne Token. Mit dem SSH-Nutzer verglichen — Abweichung: ok:false.
   */
  tokenUser?: string | null;
  /**
   * Beim SSH-Test ermittelter Nutzername (ssh -T Begrüßung); null ohne
   * Key-Test.
   */
  sshUser?: string | null;
}

/** URL-Parsing: Protokoll, Host, Owner/Repo-Pfad. */
interface ParsedRepoUrl {
  protocol: "ssh" | "https";
  host: string;
  /** "owner/repo" bzw. Pfad-Teile nach dem Host. */
  path: string;
}

/**
 * Clone-URL parsen. Unterstützt:
 * - scp-artig:  git@github.com:owner/repo.git
 * - ssh://:     ssh://git@host:port/owner/repo.git
 * - https://:   https://host/owner/repo.git (ggf. mit User/Token)
 */
export function parseRepoUrl(url: string): ParsedRepoUrl | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  // scp-artig: [user@]host:path
  const scp = trimmed.match(/^(?:([^@/]+)@)?([^:/]+):(.+)$/);
  if (scp && !trimmed.includes("://")) {
    return {
      protocol: "ssh",
      host: scp[2]!,
      path: scp[3]!.replace(/\/+$/, ""),
    };
  }

  try {
    const u = new URL(trimmed);
    const protocol = u.protocol === "ssh:" || u.protocol === "git+ssh:" ? "ssh" : "https";
    // Pfad bereinigen: führende/schließende Slashes, ohne Query
    const path = u.pathname.replace(/^\/+|\/+$/g, "");
    return {
      protocol,
      host: u.hostname,
      path,
    };
  } catch {
    return null;
  }
}

/**
 * Provider aus Domain erkennen. Reihenfolge ist wichtig: die
 * spezifischsten Matches zuerst (gitlab.com nicht von github.com
 * verschlucken lassen etc.).
 */
export function detectProviderFromHost(host: string): GitProvider {
  const h = host.toLowerCase();
  if (h === "github.com" || h.endsWith(".github.com") || h.endsWith(".githubenterprise.com"))
    return "github";
  if (h === "gitlab.com" || h.endsWith(".gitlab.com") || h.endsWith(".gitlab.net"))
    return "gitlab";
  if (h === "bitbucket.org" || h.endsWith(".bitbucket.org")) return "bitbucket";
  if (h.endsWith("dev.azure.com") || h === "azure.com" || h.endsWith(".visualstudio.com"))
    return "azure-devops";
  // Gitea/self-hosted: kein bekanntes Suffix — über Headers erragbar,
  // hier nur wenn die Domain selbst "gitea" enthält.
  if (h.includes("gitea")) return "gitea";
  return "unknown";
}

/**
 * Provider über die HTTP-Response eines API-/Git-Endpunkts erkennen:
 * - Server-Header (github.com → "GitHub.com", GitLab → "gitlab")
 * - GitHub-spezifische Headers ("github-authentication-token-server",
 *   X-GitHub-Request-Id, api.github.com-Rate-Limit-Header)
 * - JSON-Feld "gitlab" in GitLab-API-Antworten
 */
export function detectProviderFromHeaders(headers: Headers, bodyText: string): GitProvider | null {
  const server = (headers.get("server") ?? "").toLowerCase();
  if (server.includes("github")) return "github";
  if (server.includes("gitlab")) return "gitlab";
  if (server.includes("bitbucket")) return "bitbucket";
  if (server.includes("gitea")) return "gitea";
  if (headers.has("x-github-request-id") || headers.has("github-authentication-token-server"))
    return "github";
  if (headers.has("x-gitlab-relative-url-root")) return "gitlab";
  // GitLab-API-Antworten containen ein "gitlab"-Objekt/Feld.
  if (/"gitlab"\s*:/.test(bodyText)) return "gitlab";
  // GitHub-API-Fehler/Antworten containen "github" im Body (z.B. docs).
  if (/"github"/.test(bodyText) || /github\.com/.test(bodyText)) return "github";
  return null;
}

/**
 * PAT-Nutzername ermitteln: Der Provider-API-Endpunkt /user liefert
 * den Account, unter dem der PAT authentifiziert. Ohne Token: null.
 * Rückgabe kleingeschrieben — SSH-Begrüßung und API capitalize
 * unabhängig voneinander ("Kapsonfire" vs "kapsonfire").
 */
export async function fetchTokenUser(
  provider: GitProvider,
  host: string,
  token: string,
): Promise<string | null> {
  if (!token || provider === "unknown") return null;
  const h = host.toLowerCase();
  const base =
    provider === "github" && h === "github.com"
      ? "https://api.github.com"
      : provider === "github"
        ? `https://${h}/api/v3`
        : provider === "gitlab"
          ? `https://${h}/api/v4`
          : provider === "bitbucket"
            ? "https://api.bitbucket.org/2.0"
            : `https://${h}/api/v1`;
  const path =
    provider === "gitlab" ? "/user" : provider === "bitbucket" ? "/user" : "/user";
  try {
    const res = await fetch(`${base}${path}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "grasp",
        Authorization: bearerFor(provider, token),
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Record<string, unknown>;
    // GitHub/Gitea: "login"; GitLab: "username"; Bitbucket: "account_id"/"username"
    const login = body.login ?? body.username ?? body.account_id;
    // GitHub-Nutzernamen sind case-insensitive ("Kapsonfire" = "kapsonfire");
    // SSH-Begrüßung und API können unterschiedlich capitalisieren.
    return typeof login === "string" ? login.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Gesamter Verbindungstest:
 * 1. URL parsen → Protokoll (ssh/https) + Host
 * 2. Provider aus Domain erkennen
 * 3. HTTPS: API-Endpunkt des Hosts anfragen (unauthentifiziert) und
 *    Provider über Headers verifizieren; bei PAT zusätzlich den
 *    Repo-Zugang prüfen (HTTP-Status auf die Repo-API). Der PAT-Nutzer
 *    (/user) wird ermittelt und mit dem SSH-Nutzernamen verglichen —
 *    bei Abweichung Ablehnung.
 *    SSH: Zugang wird per `ssh -T` mit dem Projekt-Deploy-Key geprüft
 *    (Nutzername aus der Ausgabe, z.B. "Hi <user>!").
 */
export async function testRepoAccess(opts: {
  cloneUrl: string;
  token?: string | null;
  /** Private Key des Projekts (PEM) für den SSH-Test. */
  sshPrivateKey?: string | null;
}): Promise<RepoTestResult> {
  const parsed = parseRepoUrl(opts.cloneUrl);
  if (!parsed) {
    return { ok: false, provider: "unknown", message: "Clone-URL konnte nicht geparst werden." };
  }

  let provider = detectProviderFromHost(parsed.host);

  if (parsed.protocol === "ssh") {
    // SSH-Zugang per ssh -T mit dem Projekt-Key prüfen: Die Ausgabe
    // nennt den authentifizierten Nutzer ("Hi <user>!").
    if (opts.sshPrivateKey) {
      const sshResult = await testSshAccess(parsed.host, opts.sshPrivateKey);
      return { ...sshResult, provider };
    }
    return {
      ok: true,
      provider,
      message:
        provider === "unknown"
          ? `SSH-URL erkannt (${parsed.host}); Provider nicht zuordenbar, Zugang wird beim Klonen geprüft.`
          : `SSH-URL erkannt (${provider}); Zugang wird beim Klonen per Deploy Key geprüft.`,
    };
  }

  // HTTPS: Provider über Headers verifizieren und Zugang testen.
  const apiBase = apiBaseForHost(parsed.host, provider);
  const repoPath = parsed.path.replace(/\.git$/, "");

  try {
    // 1) Wer bist du? (Header-basierte Provider-Erkennung)
    const probe = await fetch(`${apiBase}/`, {
      headers: { Accept: "application/json", "User-Agent": "grasp" },
      signal: AbortSignal.timeout(8000),
    });
    const bodyText = await probe.text();
    const fromHeaders = detectProviderFromHeaders(probe.headers, bodyText);
    if (fromHeaders) provider = fromHeaders;

    // 2) Zugang zum Repo prüfen (nur bei bekanntem Provider + Pfad).
    if (provider !== "unknown" && repoPath) {
      const repoUrl = repoApiUrl(provider, parsed.host, repoPath);
      const headers: Record<string, string> = {
        Accept: "application/json",
        "User-Agent": "grasp",
      };
      if (opts.token) headers.Authorization = bearerFor(provider, opts.token);
      const repoRes = await fetch(repoUrl, { headers, signal: AbortSignal.timeout(8000) });
      if (repoRes.status === 404) {
        return {
          ok: false,
          provider,
          message: opts.token
            ? `Repo nicht gefunden oder PAT ohne Zugriff (${provider}).`
            : `Repo nicht gefunden (öffentlich? PAT nötig?).`,
        };
      }
      if (repoRes.status === 401 || repoRes.status === 403) {
        return {
          ok: false,
          provider,
          message: `Zugriff verweigert (${repoRes.status}) — PAT prüfen.`,
        };
      }
      if (!repoRes.ok) {
        return {
          ok: false,
          provider,
          message: `Repo-API antwortete mit ${repoRes.status}.`,
        };
      }
      // 3) PAT-Nutzer ermitteln und mit dem SSH-Nutzer vergleichen.
      //    Der SSH-Nutzer kommt aus der ssh -T-Begrüßung mit dem
      //    Projekt-Key (der Nutzer aus der URL ist immer "git" und
      //    sagt nichts aus).
      if (opts.token) {
        const tokenUser = await fetchTokenUser(provider, parsed.host, opts.token);
        if (tokenUser) {
          const sshUser = await resolveSshAccount(parsed.host, opts.sshPrivateKey);
          if (sshUser) {
            if (tokenUser.toLowerCase() !== sshUser.toLowerCase()) {
              return {
                ok: false,
                provider,
                tokenUser,
                sshUser,
                message: `PAT-Nutzer "${tokenUser}" stimmt nicht mit SSH-Nutzer "${sshUser}" überein.`,
              };
            }
            return {
              ok: true,
              provider,
              tokenUser,
              sshUser,
              message: `Zugang bestätigt (${provider}); PAT-Nutzer "${tokenUser}" = SSH-Nutzer.`,
            };
          }
          return {
            ok: true,
            provider,
            tokenUser,
            message: `Zugang bestätigt (${provider}); PAT-Nutzer "${tokenUser}".`,
          };
        }
      }
      return { ok: true, provider, message: `Zugang bestätigt (${provider}).` };
    }

    return {
      ok: true,
      provider,
      message:
        provider === "unknown"
          ? `Host ${parsed.host} erreichbar; Provider nicht zuordenbar.`
          : `Host ${parsed.host} erreichbar (${provider}).`,
    };
  } catch (e) {
    return {
      ok: false,
      provider,
      message: `Verbindung fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

/**
 * Den wirklich authentifizierten SSH-Nutzer ermitteln: Per `ssh -T` als
 * git@<host> mit dem Projekt-Key verbinden und den Account aus der
 * Begrüßung lesen ("Hi <user>!"). Der Nutzer aus der URL ("git@…") ist
 * immer "git" und daher nichtssagend; der ssh-Config-Nutzer des lokalen
 * Systems darf es nie ersetzen.
 */
export async function resolveSshAccount(
  host: string,
  privateKeyPem?: string | null,
): Promise<string | null> {
  if (privateKeyPem) {
    const res = await testSshAccess(host, privateKeyPem);
    return res.user ?? null;
  }
  // Ohne Key keine Ermittelung möglich — der Account-Name ist nicht
  // bekannt; der Test läuft ohne Nutzer-Vergleich weiter.
  return null;
}

/**
 * SSH-Zugang per `ssh -T` prüfen: Der Server nennt den authentifizierten
 * Nutzer in der Begrüßung ("Hi <user>!" bei GitHub, "Welcome to GitLab,
 * @<user>!" bei GitLab). Der Private Key wird temporär geschrieben und
 * danach gelöscht.
 *
 * Verbunden wird IMMER als `git@<host>` — der SSH-Protocol-Nutzer ist bei
 * allen Git-Hosts "git" und darf nie durch den PAT-/Account-Nutzer
 * ersetzt werden (sonst "kapsonfire@github.com" statt "git@github.com").
 */
async function testSshAccess(
  host: string,
  privateKeyPem: string,
): Promise<{ ok: boolean; message: string; user?: string }> {
  const { $ } = await import("bun");
  const dir = (await $`mktemp -d`.text()).trim();
  try {
    const keyFile = `${dir}/id_ed25519`;
    await Bun.write(keyFile, privateKeyPem);
    await $`chmod 600 ${keyFile}`.quiet();
    // -o IdentitiesOnly: nur diesen Key; -o BatchMode: keine Interaktion.
    // Nutzer "git" fest verdrahtet — nicht aus ssh-Config/PAT ableiten.
    const proc =
      await $`ssh -T -i ${keyFile} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 git@${host}`
        .quiet()
        .nothrow();
    const out = `${proc.stdout}${proc.stderr}`;
    // GitHub: "Hi <user>! You've successfully authenticated…"
    // GitLab: "Welcome to GitLab, @<user>!"
    const m =
      out.match(/Hi (\S+?)!/) ??
      out.match(/Welcome to GitLab, @(\S+?)!/) ??
      out.match(/authenticated as (\S+?)\./);
    if (m) {
      const user = m[1]!.toLowerCase();
      return { ok: true, user, message: `SSH-Zugang bestätigt als "${m[1]!}".` };
    }
    // Exit-Code 0 ohne erkennbare Begrüßung: Zugang ok, Nutzer unklar.
    if (proc.exitCode === 0) {
      return { ok: true, message: `SSH-Verbindung zu ${host} ok.` };
    }
    return {
      ok: false,
      message: `SSH-Zugang abgelehnt (Exit ${proc.exitCode}): ${out.slice(0, 120)}`,
    };
  } catch (e) {
    return {
      ok: false,
      message: `SSH-Test fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`,
    };
  } finally {
    await $`rm -rf ${dir}`.quiet();
  }
}

/** API-Basis-URL für einen Host/Provider. */
function apiBaseForHost(host: string, provider: GitProvider): string {
  const h = host.toLowerCase();
  switch (provider) {
    case "github":
      return h === "github.com" ? "https://api.github.com" : `https://${h}/api/v3`;
    case "gitlab":
      return h === "gitlab.com" ? "https://gitlab.com/api/v4" : `https://${h}/api/v4`;
    case "bitbucket":
      return "https://api.bitbucket.org/2.0";
    case "azure-devops":
      return `https://${h}`;
    case "gitea":
      return `https://${h}/api/v1`;
    default:
      // Unbekannt: Host direkt als Basis nehmen (Header-Probe läuft).
      return `https://${h}`;
  }
}

/** Repo-API-URL für den jeweiligen Provider. */
function repoApiUrl(provider: GitProvider, host: string, repoPath: string): string {
  const h = host.toLowerCase();
  switch (provider) {
    case "github":
      return h === "github.com"
        ? `https://api.github.com/repos/${repoPath}`
        : `https://${h}/api/v3/repos/${repoPath}`;
    case "gitlab": {
      // GitLab: Pfad muss URL-codiert sein (Gruppen/Pages).
      const encoded = repoPath.split("/").map(encodeURIComponent).join("%2F");
      return h === "gitlab.com"
        ? `https://gitlab.com/api/v4/projects/${encoded}`
        : `https://${h}/api/v4/projects/${encoded}`;
    }
    case "bitbucket":
      return `https://api.bitbucket.org/2.0/repositories/${repoPath}`;
    case "azure-devops": {
      // DevOps: project/repo — API braucht organization/project/_apis/...
      const parts = repoPath.split("/");
      if (parts.length >= 2) {
        const [org, project, ...rest] = parts;
        return `https://${h}/${org}/${project}/_apis/git/repositories/${rest.join("/")}?api-version=7.1`;
      }
      return `https://${h}/${repoPath}`;
    }
    case "gitea":
      return `https://${h}/api/v1/repos/${repoPath}`;
    default:
      return `https://${h}/${repoPath}`;
  }
}

/** Authorization-Header-Wert für den Provider (Bearer vs. Basic). */
function bearerFor(provider: GitProvider, token: string): string {
  // Bitbucket Cloud + Azure DevOps nutzen Basic-Auth mit Token als
  // Passwort; GitHub/GitLab/Gitea Bearer.
  if (provider === "bitbucket" || provider === "azure-devops") {
    return `Basic ${Buffer.from(`x-token:${token}`).toString("base64")}`;
  }
  return `Bearer ${token}`;
}

/** Protocol aus Clone-URL ableiten ("ssh" | "https"). */
export function protocolFromUrl(cloneUrl: string): "ssh" | "https" {
  const parsed = parseRepoUrl(cloneUrl);
  return parsed?.protocol ?? "https";
}

/** Repo-Statistiken für die Anzeige (Commits, PRs, Issues, Branches). */
export interface RepoStats {
  commits: number | null;
  pullRequests: number | null;
  issues: number | null;
  branches: number | null;
  /** Wann die Stats zuletzt geholt wurden (ISO). */
  fetchedAt: string;
}

/**
 * Repo-Statistiken holen: Commits/PRs/Issues/Branches je nach Provider
 * über die jeweilige REST-API. Ohne Token nur was öffentlich sichtbar
 * ist; Fehler pro Einzel-Abfrage werden zu null (Teil-Ergebnisse sind
 * besser als gar keins).
 */
export async function fetchRepoStats(opts: {
  cloneUrl: string;
  token?: string | null;
  /** Beim Anlegen erkannter Provider (wichtig für selbst gehostete). */
  provider?: string;
}): Promise<RepoStats | null> {
  const parsed = parseRepoUrl(opts.cloneUrl);
  if (!parsed) return null;
  const provider =
    opts.provider && opts.provider !== "unknown"
      ? (opts.provider as GitProvider)
      : detectProviderFromHost(parsed.host);
  const repoPath = parsed.path.replace(/\.git$/, "");
  if (provider === "unknown" || !repoPath) return null;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "grasp",
  };
  if (opts.token) headers.Authorization = bearerFor(provider, opts.token);

  const stats: RepoStats = {
    commits: null,
    pullRequests: null,
    issues: null,
    branches: null,
    fetchedAt: new Date().toISOString(),
  };

  /** Ein einzelner API-Call; wirft nicht, liefert null bei Fehlern. */
  const getJson = async (url: string): Promise<unknown | null> => {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };

  try {
    if (provider === "github" || provider === "gitea") {
      const base =
        provider === "github" && parsed.host.toLowerCase() === "github.com"
          ? "https://api.github.com"
          : `https://${parsed.host.toLowerCase()}/api/${provider === "github" ? "v3" : "v1"}`;
      // GitHub: /commits zählt nur die Default-Branch-Commits; der
      // Link-Header "page=N; rel=last" gibt die Gesamtzahl der Seiten
      // (= Anzahl bei per_page=1). Ohne Link-Header: Array-Länge.
      // Issues: cursor-basierte Pagination hat KEIN rel=last — hier
      // liefert der Repo-Endpunkt open_issues_count.
      const countViaLink = async (path: string): Promise<number | null> => {
        try {
          const res = await fetch(`${base}${path}`, {
            headers,
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return null;
          const link = res.headers.get("link");
          const last = link?.match(/page=(\d+)>; rel="last"/);
          if (last) return Number(last[1]);
          // Keine weiteren Seiten: Array-Länge zählt.
          const arr = (await res.json().catch(() => null)) as unknown[] | null;
          return Array.isArray(arr) ? arr.length : null;
        } catch {
          return null;
        }
      };
      stats.commits = await countViaLink(`/repos/${repoPath}/commits?per_page=1`);
      stats.pullRequests = await countViaLink(`/repos/${repoPath}/pulls?state=open&per_page=1`);
      stats.branches = await countViaLink(`/repos/${repoPath}/branches?per_page=1`);
      const repoInfo = (await getJson(`${base}/repos/${repoPath}`)) as {
        open_issues_count?: number;
      } | null;
      if (repoInfo && typeof repoInfo.open_issues_count === "number") {
        // GitHub zählt offene PRs als Issues mit, Gitea nicht.
        if (provider === "gitea") {
          stats.issues = repoInfo.open_issues_count;
        } else if (stats.pullRequests !== null) {
          stats.issues = Math.max(0, repoInfo.open_issues_count - stats.pullRequests);
        }
      }
    } else if (provider === "gitlab") {
      const encoded = repoPath.split("/").map(encodeURIComponent).join("%2F");
      const base = `https://${parsed.host.toLowerCase()}/api/v4/projects/${encoded}`;
      // GitLab: statistics=true wird ohne Token ignoriert. MRs/Issues/
      // Branches liefern rel="last" im Link-Header; commits nicht
      // (dort hilft nur ein Token für statistics) → ohne Token null.
      const glCount = async (path: string): Promise<number | null> => {
        try {
          const res = await fetch(`${base}${path}`, {
            headers,
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return null;
          const link = res.headers.get("link");
          const last = link?.match(/page=(\d+)[^>]*>; rel="last"/);
          return last ? Number(last[1]) : null;
        } catch {
          return null;
        }
      };
      stats.branches = await glCount("/repository/branches?per_page=1");
      stats.pullRequests = await glCount("/merge_requests?state=opened&per_page=1");
      stats.issues = await glCount("/issues?state=opened&per_page=1");
      stats.commits = await glCount("/repository/commits?per_page=1");
    } else if (provider === "bitbucket") {
      const base = `https://api.bitbucket.org/2.0/repositories/${repoPath}`;
      // Bitbucket: /commit-limit oder /commits/{spec}?pagelen=1 →
      // len + next-Link; PRs/Issues via /pullrequests + /issues.
      const commits = await getJson(`${base}/commit/${parsed.host ? "" : ""}limit?pagelen=1`);
      if (commits === null) {
        const c2 = await getJson(`${base}/commits/${repoPath.split("/").pop() ?? "HEAD"}?pagelen=1`);
        if (c2 !== null) stats.commits = (c2 as { size?: number }).size ?? null;
      }
      const prs = await getJson(`${base}/pullrequests?pagelen=1`);
      if (prs !== null) stats.pullRequests = (prs as { size?: number }).size ?? null;
      const openIssues = encodeURIComponent('state="new" OR state="open"');
      const issues = await getJson(`${base}/issues?q=${openIssues}&pagelen=1`);
      if (issues !== null) stats.issues = (issues as { size?: number }).size ?? null;
      const branches = await getJson(`${base}/refs/branches?pagelen=1`);
      if (branches !== null) stats.branches = (branches as { size?: number }).size ?? null;
    }
    // azure-devops + unknown: keine Stats-Unterstützung (null).
  } catch {
    // Teilfehler sind ok — was geholt wurde, bleibt stehen.
  }

  return stats;
}

/**
 * Gesamtanzahl hinter einer Link-Header-Pagination ermitteln
 * (GitHub/GitLab: `Link: <...page=N>; rel="last"`).
 */
async function lastPageFromLink(url: string, headers: Record<string, string>): Promise<number | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const link = res.headers.get("link");
    const last = link?.match(/page=(\d+)>; rel="last"/);
    return last ? Number(last[1]) : null;
  } catch {
    return null;
  }
}

/** Höchstens so viele Seiten offener Issues. */
const MAX_ISSUE_PAGES = 10;

interface ProviderIssue {
  number: number;
  iid: number;
  title: string;
  body?: string | null;
  description?: string | null;
  html_url?: string;
  web_url?: string;
  user?: { login: string; type?: string } | null;
  author_association?: string;
  author?: { username: string } | null;
  assignees?: { login?: string; username?: string }[] | null;
  milestone?: { title: string } | null;
  labels?: (string | { name: string })[];
  pull_request?: unknown;
}

/**
 * Offene Issues ohne Pull Requests (GitHub, GitLab, Gitea), älteste zuerst.
 * null, wenn sie nicht abrufbar sind.
 */
export async function fetchRepoIssues(opts: {
  cloneUrl: string;
  token?: string | null;
  provider?: string;
  /** Branch, aus dem CODEOWNERS gelesen wird. */
  defaultBranch?: string;
}): Promise<RepoIssue[] | null> {
  const parsed = parseRepoUrl(opts.cloneUrl);
  if (!parsed) return null;
  const provider =
    opts.provider && opts.provider !== "unknown"
      ? (opts.provider as GitProvider)
      : detectProviderFromHost(parsed.host);
  if (provider !== "github" && provider !== "gitlab" && provider !== "gitea") return null;
  const repoPath = parsed.path.replace(/\.git$/, "");

  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "grasp" };
  if (opts.token) headers.Authorization = bearerFor(provider, opts.token);
  const base = `${repoApiUrl(provider, parsed.host, repoPath)}/issues`;
  const size = provider === "gitea" ? 50 : 100;
  const query = {
    github: `state=open&sort=created&direction=asc&per_page=${size}`,
    gitlab: `state=opened&order_by=created_at&sort=asc&per_page=${size}`,
    gitea: `state=open&type=issues&limit=${size}`,
  }[provider];

  const issues: RepoIssue[] = [];
  try {
    for (let page = 1; page <= MAX_ISSUE_PAGES; page++) {
      const res = await fetch(`${base}?${query}&page=${page}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const items = (await res.json()) as ProviderIssue[];
      if (!Array.isArray(items)) return null;
      for (const item of items) {
        // GitHub liefert Pull Requests über denselben Endpunkt.
        if (item.pull_request) continue;
        issues.push({
          number: provider === "gitlab" ? item.iid : item.number,
          title: item.title,
          body: item.body ?? item.description ?? "",
          author: item.user?.login ?? item.author?.username ?? "",
          labels: (item.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)),
          // Rolle und Kontotyp nennt nur GitHub am Issue selbst.
          association: provider === "github" ? (item.author_association ?? null) : null,
          bot: provider === "github" && item.user?.type ? item.user.type === "Bot" : null,
          url: item.html_url ?? item.web_url ?? "",
          assignees: (item.assignees ?? []).map((a) => a.login ?? a.username ?? ""),
          milestone: item.milestone?.title ?? null,
        });
      }
      if (items.length < size) break;
    }
  } catch {
    return null;
  }
  if (provider === "github" && issues.length) {
    const api = apiBaseForHost(parsed.host.toLowerCase(), provider);
    const owners = await fetchCodeOwners({ api, repoPath, branch: opts.defaultBranch, headers });
    for (const issue of issues) issue.codeowner = isCodeOwner(owners, issue.author);
  }
  return issues.sort((a, b) => a.number - b.number);
}

export interface RepoLabel {
  name: string;
  /** "#rrggbb" oder null. */
  color: string | null;
  description: string | null;
}

/** Schutz vor endloser Pagination: höchstens so viele Seiten. */
const MAX_LABEL_PAGES = 20;

/**
 * Alle Labels eines Repos (GitHub, GitLab, Gitea). null, wenn sie nicht
 * abrufbar sind oder der Provider keine Labels kennt; [] heißt "keine".
 */
export async function fetchRepoLabels(opts: {
  cloneUrl: string;
  token?: string | null;
  provider?: string;
}): Promise<RepoLabel[] | null> {
  const parsed = parseRepoUrl(opts.cloneUrl);
  if (!parsed) return null;
  const provider =
    opts.provider && opts.provider !== "unknown"
      ? (opts.provider as GitProvider)
      : detectProviderFromHost(parsed.host);
  if (provider !== "github" && provider !== "gitlab" && provider !== "gitea") return null;
  const repoPath = parsed.path.replace(/\.git$/, "");

  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "grasp" };
  if (opts.token) headers.Authorization = bearerFor(provider, opts.token);
  const base = `${repoApiUrl(provider, parsed.host, repoPath)}/labels`;
  // Gitea liefert höchstens 50 je Seite und nennt den Parameter "limit".
  const size = provider === "gitea" ? 50 : 100;
  const sizeParam = provider === "gitea" ? "limit" : "per_page";

  const labels: RepoLabel[] = [];
  try {
    for (let page = 1; page <= MAX_LABEL_PAGES; page++) {
      const res = await fetch(`${base}?${sizeParam}=${size}&page=${page}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const items = (await res.json()) as { name: string; color?: string; description?: string }[];
      if (!Array.isArray(items)) return null;
      for (const l of items) {
        labels.push({
          name: l.name,
          color: l.color ? `#${l.color.replace(/^#/, "")}` : null,
          description: l.description || null,
        });
      }
      if (items.length < size) break;
    }
  } catch {
    return null;
  }
  return labels;
}
