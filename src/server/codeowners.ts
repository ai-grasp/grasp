/**
 * Wer steht in der CODEOWNERS-Datei? Issues haben keinen Pfad, deshalb
 * zählt jeder genannte Besitzer, egal für welches Muster.
 */

/** Orte in der Reihenfolge, in der GitHub sie prüft. */
const LOCATIONS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];
const MAX_TEAMS = 20;
const MAX_MEMBER_PAGES = 10;

export interface CodeOwners {
  /** kleingeschrieben */
  users: Set<string>;
  /** false: nicht alle Einträge ließen sich auflösen (Team, E-Mail). */
  complete: boolean;
}

export function parseCodeowners(source: string) {
  const users = new Set<string>();
  const teams = new Set<string>();
  let unresolved = false;
  for (const line of source.split("\n")) {
    const [, ...owners] = line.replace(/(^|\s)#.*$/, "").trim().split(/\s+/);
    for (const owner of owners) {
      if (!owner.startsWith("@")) unresolved = true;
      else if (owner.includes("/")) teams.add(owner.slice(1).toLowerCase());
      else users.add(owner.slice(1).toLowerCase());
    }
  }
  return { users, teams: [...teams], unresolved };
}

/**
 * null, wenn es keine Datei gibt oder sie nicht abrufbar ist: dann bleibt
 * unbekannt, wer Code Owner ist.
 */
export async function fetchCodeOwners(opts: {
  /** z.B. "https://api.github.com" */
  api: string;
  repoPath: string;
  branch?: string;
  headers: Record<string, string>;
}): Promise<CodeOwners | null> {
  const get = (url: string, accept = opts.headers.Accept!) =>
    fetch(url, { headers: { ...opts.headers, Accept: accept }, signal: AbortSignal.timeout(8000) });
  try {
    let source: string | undefined;
    const ref = opts.branch ? `?ref=${encodeURIComponent(opts.branch)}` : "";
    for (const location of LOCATIONS) {
      const res = await get(
        `${opts.api}/repos/${opts.repoPath}/contents/${location}${ref}`,
        "application/vnd.github.raw+json",
      );
      if (res.status === 404) continue;
      if (!res.ok) return null;
      source = await res.text();
      break;
    }
    if (source === undefined) return null;

    const { users, teams, unresolved } = parseCodeowners(source);
    let complete = !unresolved && teams.length <= MAX_TEAMS;
    for (const team of teams.slice(0, MAX_TEAMS)) {
      // Teammitglieder gibt es nur mit PAT (read:org).
      const [org, slug] = team.split("/");
      for (let page = 1; ; page++) {
        const res = await get(
          `${opts.api}/orgs/${encodeURIComponent(org!)}/teams/${encodeURIComponent(slug!)}/members?per_page=100&page=${page}`,
        );
        const members = res.ok ? ((await res.json()) as { login: string }[]) : null;
        if (!members) complete = false;
        else for (const member of members) users.add(member.login.toLowerCase());
        if (!members || members.length < 100) break;
        if (page === MAX_MEMBER_PAGES) {
          complete = false;
          break;
        }
      }
    }
    return { users, complete };
  } catch {
    return null;
  }
}

/** Unvollständige Listen können nur "ja" sicher sagen. */
export function isCodeOwner(owners: CodeOwners | null, author: string): boolean | null {
  if (owners?.users.has(author.toLowerCase())) return true;
  return owners?.complete ? false : null;
}
