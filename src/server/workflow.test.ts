import { test, expect, afterAll } from "bun:test";
import { fetchCodeOwners, isCodeOwner } from "./codeowners";
import { fetchRepoIssues } from "./repo-probe";
import { complete } from "./workflow-complete";
import { evaluate, parseQuery, quoteValue } from "./workflow-query";
import { decide, type RepoIssue } from "./workflow-rules";

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

const issue = (number: number, labels: string[] = [], author = "ann"): RepoIssue => ({
  number,
  title: `Issue ${number}`,
  body: "",
  author,
  labels,
  url: "",
  assignees: [],
  milestone: null,
});

const run = (query: string, extra: Partial<RepoIssue> = {}) =>
  evaluate(parseQuery(query), { ...issue(1, ["Bug", "help wanted"], "Ann"), ...extra });

test("Abfragen: Operatoren, Verknüpfungen, Vorrang", () => {
  expect(run("")).toBe(true);
  expect(run('label = bug AND label IN ("help wanted", x)')).toBe(true);
  expect(run("label != bug")).toBe(false);
  expect(run("author NOT IN (bob, eve) and title ~ SSUE")).toBe(true);
  // AND bindet stärker als OR.
  expect(run("author = ann OR author = bob AND label = docs")).toBe(true);
  expect(run("(author = ann OR author = bob) AND label = docs")).toBe(false);
  expect(run("NOT title !~ issue")).toBe(true);
  expect(run(`title = ${quoteValue('a "b" \\ (c)')}`, { title: 'a "b" \\ (c)' })).toBe(true);
});

test("body, assignee, milestone", () => {
  const extra = { body: "Stack trace here", assignees: ["Bob", "eve"], milestone: "v 1" };
  expect(run('body ~ "stack trace" AND assignee = bob AND milestone = "v 1"', extra)).toBe(true);
  expect(run("assignee NOT IN (eve)", extra)).toBe(false);
  // Ohne Zuweisung und Milestone.
  expect(run("assignee = bob OR milestone ~ v")).toBe(false);
  expect(run("assignee != bob AND milestone != backlog")).toBe(true);
});

test("IS EMPTY", () => {
  expect(run("assignee IS EMPTY AND milestone is empty AND body IS EMPTY")).toBe(true);
  expect(run("label IS NOT EMPTY")).toBe(true);
  expect(run("assignee IS EMPTY", { assignees: ["bob"] })).toBe(false);
  expect(run("NOT milestone IS EMPTY", { milestone: "v1" })).toBe(true);
  // "empty" und "is" bleiben normale Werte.
  expect(run("label = empty OR label = is")).toBe(false);
  expect(() => parseQuery("assignee IS bob")).toThrow("EMPTY");
});

test("Gruppen und Unbekanntes", () => {
  expect(run("author IN maintainers()", { association: "MEMBER" })).toBe(true);
  expect(run("author IN (external(), x)", { association: "NONE" })).toBe(true);
  expect(run("author = dependabot AND author IN bots()", { author: "dependabot[bot]", bot: true })).toBe(true);
  // Unbekannt bleibt unter NOT unbekannt, außer der Rest entscheidet.
  expect(run("author NOT IN external()")).toBeNull();
  expect(run("NOT author IN bots()")).toBeNull();
  expect(run("author IN bots() AND label = docs")).toBe(false);
  expect(run("author IN bots() OR label = bug")).toBe(true);
});

test("Fehler nennen Art und Stelle", () => {
  const error = (query: string) => {
    try {
      parseQuery(query);
    } catch (e) {
      const { code, from } = e as { code: string; from: number };
      return [code, from];
    }
  };
  expect(error("lable = bug")).toEqual(["unknownField", 0]);
  expect(error("label = ")).toEqual(["expectedValue", 8]);
  expect(error('label = "bug')).toEqual(["unterminated", 8]);
  expect(error("author = bots()")).toEqual(["groupNeedsIn", 9]);
  expect(error("label IN bots()")).toEqual(["groupOnlyAuthor", 9]);
  expect(error("label = a label = b")).toEqual(["trailing", 10]);
  expect(error("(".repeat(5000))?.[0]).toBe("tooDeep");
});

test("Erste passende Regel gewinnt, unentscheidbare hält an", () => {
  const rules = [
    { query: "author NOT IN external() AND label = bug", agentId: 1 },
    { query: "", agentId: 2 },
  ];
  expect(decide(rules, issue(1, ["bug"]))).toEqual({ rule: 0, status: "wait" });
  expect(decide(rules, issue(2))).toEqual({ rule: 1, status: "match" });
});

test("Vorschläge passen zur Cursorposition", () => {
  const context = { labels: ["bug", "help wanted"], authors: ["ann"], assignees: ["bob"], milestones: ["v 1"], groups: true, customGroups: ["Core Team"] };
  const at = (source: string) => complete(source, source.length, context).suggestions.map((s) => s.text);
  expect(at("")).toContain("label");
  expect(at("label ")).toContain("NOT IN");
  expect(at("label = ")).toEqual(["bug", '"help wanted"']);
  expect(complete('label = "he', 11, context).from).toBe(8);
  expect(at("author NOT IN ")).toContain("bots()");
  expect(at("author IN (bots(), ")).toContain("ann");
  expect(at("author IN bots() ")).toEqual(["AND", "OR"]);
  expect(at("label = bug AND ")).toContain("author");
  expect(at("assignee = ")).toEqual(["bob"]);
  expect(at("milestone IN (")).toEqual(['"v 1"']);
  expect(at("body ~ ")).toEqual([]);
  expect(at("assignee ")).toContain("IS EMPTY");
  expect(at("author ")).not.toContain("IS EMPTY");
  expect(at("assignee IS ")).toEqual(["EMPTY", "NOT EMPTY"]);
  expect(at("assignee IS NOT ")).toEqual(["EMPTY"]);
  expect(at("assignee IS NOT EMPTY ")).toEqual(["AND", "OR"]);
  expect(at("author IN ")).toContain('group("Core Team")');
  expect(at("author IN group(")).toEqual(['"Core Team"', "*"]);
  expect(at('author IN (group("Core Team"')).toEqual([")"]);
  expect(at('author IN (group("Core Team"), ')).toContain("ann");
  expect(at('author IN group("Core Team") ')).toEqual(["AND", "OR"]);
});

test("GitHub-Issues ohne Pull Requests", async () => {
  globalThis.fetch = (async (url: string) =>
    url.includes("/contents/")
      ? new Response("", { status: 404 })
      : Response.json([
      { number: 1, title: "A", body: null, user: { login: "ann" }, labels: [{ name: "bug" }], html_url: "u", assignees: [{ login: "bob" }], milestone: { title: "v1" } },
      { number: 2, title: "PR", pull_request: {} },
    ])) as unknown as typeof fetch;
  expect(await fetchRepoIssues({ cloneUrl: "https://github.com/a/b.git" })).toEqual([
    { number: 1, title: "A", body: "", author: "ann", labels: ["bug"], url: "u", assignees: ["bob"], milestone: "v1", association: null, bot: null, codeowner: null },
  ]);
});

test("Issues werden einmalig als Task an verfügbare Agenten gegeben", async () => {
  const { getDataSource } = await import("./db");
  const { Agent, Project, Repository, Task, Workflow } = await import("./db/entities");
  const { routeIssues } = await import("./workflow");
  const ds = await getDataSource();
  const unique = `w${Date.now()}`;
  const project = await ds.getRepository(Project).save({ slug: unique, name: "W" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: `o/${unique}`,
    cloneUrl: "https://github.com/o/w.git",
  });
  const agents = ds.getRepository(Agent);
  const agent = await agents.save({ name: unique, key: `project-${unique}-a`, projectId: project.id });
  const off = await agents.save({ name: `${unique}-off`, key: `project-${unique}-off`, projectId: project.id, enabled: false });
  await ds.getRepository(Workflow).save({
    repositoryId: repo.id,
    enabled: true,
    rules: [
      { query: "label = later", agentId: off.id },
      { query: "author = ann", agentId: agent.id },
    ],
  });

  const issues = [issue(1), issue(2, ["later"]), issue(3, [], "bob")];
  const [first, second] = await Promise.all([routeIssues(repo.id, issues), routeIssues(repo.id, issues)]);
  expect([first, second]).toEqual([1, 0]);
  const tasks = await ds.getRepository(Task).findBy({ repositoryId: repo.id });
  expect(tasks.map((t) => [t.issueNumber, t.agentId, t.status])).toEqual([[1, agent.id, "queued"]]);
  // Die DB teilen sich alle Tests: kein fälliges Repo zurücklassen.
  await ds.getRepository(Project).delete(project.id);
});

test("CODEOWNERS: Nutzer und Teams; Unauflösbares bleibt unbekannt", async () => {
  const file = "# @nobody\n* @Ann @o/core # @nope\n/docs/ doc@example.com\n";
  const load = (teamStatus: number, source = file) => {
    globalThis.fetch = (async (url: string) => {
      if (url.includes("/teams/core/members")) return Response.json([{ login: "Bob" }], { status: teamStatus });
      return url.includes("/contents/.github/") ? new Response(source) : new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    return fetchCodeOwners({ api: "https://api.github.com", repoPath: "o/r", headers: {} });
  };

  const partial = await load(403);
  expect([isCodeOwner(partial, "ann"), isCodeOwner(partial, "bob"), isCodeOwner(partial, "nobody")]).toEqual([true, null, null]);
  const full = await load(200, "* @Ann @o/core\n");
  expect([isCodeOwner(full, "bob"), isCodeOwner(full, "eve")]).toEqual([true, false]);
  expect(isCodeOwner(null, "ann")).toBeNull();
  expect(run("author IN codeowners()", { codeowner: true })).toBe(true);
  expect(run("author NOT IN codeowners()")).toBeNull();
});

test("Eigene Gruppen: Auswertung und Schutz vor Löschen", async () => {
  const groups = [{ name: "Core Team", members: ["Ann"] }];
  const check = (query: string, author = "ann") => evaluate(parseQuery(query), issue(1, [], author), groups);
  expect(check('author IN group("core team")')).toBe(true);
  expect(check('author NOT IN group("Core Team")', "bob")).toBe(true);
  expect(check("author NOT IN group(gone)")).toBeNull();

  const teams = [
    { name: "team-web", members: ["ann"] },
    { name: "Team-API", members: ["bob"] },
    { name: "extern", members: ["eve"] },
  ];
  const match = (query: string, author: string) => evaluate(parseQuery(query), issue(1, [], author), teams);
  expect([match('author IN group("team-*")', "bob"), match("author IN group(team-*)", "eve")]).toEqual([true, false]);
  expect([match("author IN group(*)", "eve"), match("author NOT IN group(*)", "zoe")]).toEqual([true, true]);
  expect(match('author IN group("*-a*i")', "bob")).toBe(true);
  expect(match("author IN group(ops-*)", "ann")).toBeNull();
  // Ohne jede Gruppe trifft NOT IN group(*) nicht einfach alle.
  expect(evaluate(parseQuery("author NOT IN group(*)"), issue(1), [])).toBeNull();

  const { default: routes } = await import("./routes/repos");
  const { getDataSource } = await import("./db");
  const { Project, Repository } = await import("./db/entities");
  const ds = await getDataSource();
  const unique = `g${Date.now()}`;
  const project = await ds.getRepository(Project).save({ slug: unique, name: "G" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: `o/${unique}`,
    cloneUrl: "https://gitlab.com/o/g.git",
    provider: "gitlab",
  });
  const call = async (method: string, path: string, body?: object) => {
    const res = await routes.handle(
      new Request(`http://localhost/api/projects/${unique}/${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body && JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as { id: number; members: string[] } };
  };

  const created = await call("POST", "groups", { name: " Core ", members: ["@Ann", "ann", " "] });
  expect([created.status, created.body.members]).toEqual([201, ["ann"]]);
  expect((await call("POST", "groups", { name: "core", members: [] })).status).toBe(409);
  const save = (query: string) =>
    call("PUT", `repos/${repo.id}/workflow`, { enabled: false, rules: [{ query, agentId: 1 }] });
  const { ProjectAgent } = await import("./db/entities");
  await ds.getRepository(ProjectAgent).save({ projectId: project.id, agentId: 1 });
  expect((await save("author IN group(nope)")).status).toBe(422);
  // Eigene Gruppen gehen auch ohne GitHub.
  expect((await save("author IN group(core)")).status).toBe(200);

  const path = `groups/${created.body.id}`;
  expect((await call("DELETE", path)).status).toBe(409);
  expect((await call("PATCH", path, { name: "Other", members: [] })).status).toBe(409);
  expect((await call("PATCH", path, { name: "Core", members: ["bob"] })).status).toBe(200);
  // Muster: gesperrt ist nur, was die letzte passende Gruppe wegnimmt.
  expect((await save("author NOT IN group(co*)")).status).toBe(200);
  expect((await call("PATCH", path, { name: "Cops", members: ["bob"] })).status).toBe(200);
  expect((await call("DELETE", path)).status).toBe(409);
  const second = await call("POST", "groups", { name: "Code", members: [] });
  expect((await call("DELETE", `groups/${second.body.id}`)).status).toBe(200);
  expect((await call("POST", "groups", { name: "a*", members: [] })).status).toBe(422);
  await save("");
  expect((await call("DELETE", path)).status).toBe(200);
  await ds.getRepository(Project).delete(project.id);
});
