import { Elysia, t } from "elysia";
import { RepoFile, Project, RepoSnapshot, Repository, Task, TASK_STATUSES, Workflow, ProjectGroup } from "../db/entities";
import { syncRepo } from "../repo-sync";
import { listDirectory } from "../repo-index";
import { readFile } from "../repo-git";
import { isAgentAvailable } from "../agent-availability";
import { findGroup, matchGroups, parseQuery, QueryError, usedCustomGroups, usedGroups } from "../workflow-query";
import { cleanMembers, reposLosingGroups } from "../project-groups";
import { getDataSource } from "../db";
import { ensureProjectKeys, findProjectForKeys, rotateProjectKeys } from "../keys";
import {
  testRepoAccess,
  protocolFromUrl,
  fetchRepoStats,
  fetchRepoIssues,
} from "../repo-probe";

const notReady = () => new Response("Database not initialized", { status: 503 });

/**
 * Elysia serialisiert Plain-Objects ohne toJSON nicht automatisch —
 * TypeORM-Entities würden als "[object Object]" ausgegeben. Wir
 * serialisieren explizit und lassen das Token-Feld (select: false)
 * bewusst weg.
 */
const json = (data: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json" },
    ...init,
  });

/** Repo ohne Token-Feld für API-Antworten. */
const publicRepo = ({ token: _token, ...rest }: Repository) => rest;

/**
 * Projekt-Slug oder ID — der Client nutzt den Slug in URLs, die API
 * akzeptiert beides (Slug, ID als Fallback für Altlinks).
 */
const projectParam = t.String({ minLength: 1, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" });

/** Projekt per Slug oder ID laden (inkl. Repositories). */
const findProject = (
  ds: Awaited<ReturnType<typeof getDataSource>>,
  param: string,
) =>
  ds.getRepository(Project).findOne({
    where: Number(param) ? { id: Number(param) } : { slug: param },
    relations: { repositories: true },
  });

/** Projekt-ID aus Slug oder ID auflösen; null wenn nicht gefunden. */
const resolveProjectId = async (param: string): Promise<number | null> => {
  const ds = await getDataSource();
  const project = await findProject(ds, param);
  return project?.id ?? null;
};

const groupBody = t.Object({
  // `*` ist in Regeln der Platzhalter.
  name: t.String({ pattern: "^[^*]*[^*\\s][^*]*$", maxLength: 100 }),
  members: t.Array(t.String({ maxLength: 100 }), { maxItems: 500 }),
});

/**
 * Projekt-, Repo- und Task-Routen in EINER Instanz: Elysias Router
 * erlaubt pro Position nur einen Param-Namen — "/api/projects/:projectId"
 * (Detail) und "/api/projects/:projectId/repos" (Liste) müssen sich
 * denselben Namen teilen.
 */
export default new Elysia({ prefix: "/api/projects" })
  .onBeforeHandle(async () => {
    try {
      await getDataSource();
    } catch {
      return notReady();
    }
  })

  // ---- Projects ----
  .get("/", async () => {
    const ds = await getDataSource();
    const projects = await ds.getRepository(Project).find({ order: { id: "DESC" } });
    return json(projects);
  })
  .post(
    "/",
    async ({ body, status }) => {
      const ds = await getDataSource();
      const project = ds.getRepository(Project);
      const existing = await project.findOneBy({ slug: body.slug });
      if (existing) return status(409, { error: "Project slug already exists" });
      const saved = await project.save(
        project.create({
          slug: body.slug,
          name: body.name,
          description: body.description ?? "",
        }),
      );
      return json(saved, { status: 201 });
    },
    {
      body: t.Object({
        slug: t.String({ minLength: 2, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }),
        name: t.String({ minLength: 1 }),
        description: t.Optional(t.String()),
      }),
    },
  )
  .get(
    "/:projectId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const project = await findProject(ds, params.projectId);
      if (!project) return status(404, { error: "Project not found" });
      const { repositories, ...rest } = project;
      return json({ ...rest, repositories: repositories.map(publicRepo) });
    },
    { params: t.Object({ projectId: projectParam }) },
  )
  .delete(
    "/:projectId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      const res = await ds.getRepository(Project).delete(projectId);
      if (!res.affected) return status(404, { error: "Project not found" });
      return json({ deleted: true });
    },
    { params: t.Object({ projectId: projectParam }) },
  )

  // ---- SSH-Keys (Einstellungen) ----
  // GET: Public Key anzeigen (erzeugt ihn lazy beim ersten Aufruf)
  .get(
    "/:projectId/keys",
    async ({ params, status }) => {
      const project = await findProjectForKeys(params.projectId);
      if (!project) return status(404, { error: "Project not found" });
      return json(await ensureProjectKeys(project));
    },
    { params: t.Object({ projectId: projectParam }) },
  )
  // POST: Keys rotieren (neues ED25519-Paar)
  .post(
    "/:projectId/keys/rotate",
    async ({ params, status }) => {
      const project = await findProjectForKeys(params.projectId);
      if (!project) return status(404, { error: "Project not found" });
      return json(await rotateProjectKeys(project));
    },
    { params: t.Object({ projectId: projectParam }) },
  )

  // ---- Repos eines Projekts ----
  .get(
    "/:projectId/repos",
    async ({ params }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repos =
        projectId === null
          ? []
          : await ds
              .getRepository(Repository)
              .find({ where: { projectId }, order: { id: "DESC" } });
      return json(repos.map(publicRepo));
    },
    { params: t.Object({ projectId: projectParam }) },
  )

  // Verbindungstest VOR dem Speichern: URL parsen, Provider erkennen,
  // Zugang prüfen (HTTPS: API-Test mit PAT; SSH: Test mit Projekt-Key).
  // Der SSH-Test nutzt immer den Private Key des Projekts (serverseitig,
  // kommt nie vom Client).
  .post(
    "/:projectId/repos/test",
    async ({ params, body }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return json({ error: "Project not found" }, { status: 404 });
      const project = await findProjectForKeys(params.projectId);
      const result = await testRepoAccess({
        cloneUrl: body.cloneUrl,
        token: body.token,
        sshPrivateKey: project?.privateKeyPem ?? null,
      });
      return json(result);
    },
    {
      params: t.Object({ projectId: projectParam }),
      body: t.Object({
        cloneUrl: t.String({ minLength: 1 }),
        token: t.Optional(t.String()),
      }),
    },
  )
  .post(
    "/:projectId/repos",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      const repo = ds.getRepository(Repository);
      const existing = await repo.findOneBy({ fullName: body.fullName });
      if (existing) return status(409, { error: "Repository already connected" });

      // Zugang muss vor dem Speichern getestet sein (Client-Flow);
      // serverseitig erneut prüfen, damit die API nicht umgangen wird.
      // SSH-Nutzer für den Abgleich: Per `ssh -T` mit dem Projekt-Key
      // ermittelt (der Nutzer aus der URL ist immer "git").
      const project = await findProjectForKeys(params.projectId);
      const test = await testRepoAccess({
        cloneUrl: body.cloneUrl,
        token: body.token,
        sshPrivateKey: project?.privateKeyPem ?? null,
      });
      if (!test.ok) return status(422, { error: test.message });

      const saved = await repo.save(
        repo.create({
          projectId,
          fullName: body.fullName,
          cloneUrl: body.cloneUrl,
          protocol: protocolFromUrl(body.cloneUrl),
          provider: test.provider,
          token: body.token,
          tokenUser: test.tokenUser ?? null,
          defaultBranch: body.defaultBranch ?? "main",
        }),
      );
      return json(publicRepo(saved), { status: 201 });
    },
    {
      params: t.Object({ projectId: projectParam }),
      body: t.Object({
        fullName: t.String({ minLength: 3 }),
        cloneUrl: t.String({ minLength: 1 }),
        token: t.Optional(t.String({ minLength: 1 })),
        defaultBranch: t.Optional(t.String()),
      }),
    },
  )
  .get(
    "/:projectId/repos/:repoId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOneBy({
              id: Number(params.repoId),
              projectId,
            });
      if (!repo) return status(404, { error: "Repository not found" });
      return json(publicRepo(repo));
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  // Statistiken eines Repos (Commits, PRs, Issues, Branches) — live
  // von der Provider-API (Token wird nie zurückgesendet).
  .get(
    "/:projectId/repos/:repoId/stats",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      // token ist select: false — explizit nachladen für den API-Call.
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOne({
              where: { id: Number(params.repoId), projectId },
              select: { id: true, cloneUrl: true, token: true },
            });
      if (!repo) return status(404, { error: "Repository not found" });
      const stats = await fetchRepoStats({ cloneUrl: repo.cloneUrl, token: repo.token });
      if (!stats) return status(422, { error: "Statistiken nicht verfügbar (Provider unbekannt?)" });
      return json(stats);
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  // Gespeicherter Stand des Repo-Sync-Workers (Statistiken + Labels).
  .get(
    "/:projectId/repos/:repoId/snapshot",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOneBy({ id: Number(params.repoId), projectId });
      if (!repo) return status(404, { error: "Repository not found" });
      const snapshot = await ds.getRepository(RepoSnapshot).findOneBy({ repositoryId: repo.id });
      return snapshot ? json(snapshot) : status(404, { error: "Not synced yet" });
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  // Abgleich eines Repos sofort anstoßen (Refresh-Button).
  .post(
    "/:projectId/repos/:repoId/sync",
    async ({ params, status, request, server }) => {
      // Das Indexieren großer Repos dauert länger als das Standard-Timeout.
      server?.timeout(request, 180);
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repoId = Number(params.repoId);
      if (
        projectId === null ||
        !(await ds.getRepository(Repository).existsBy({ id: repoId, projectId }))
      ) {
        return status(404, { error: "Repository not found" });
      }
      const result = await syncRepo(repoId);
      if (result === "unavailable") {
        return status(502, { error: "Keine Daten abrufbar (Zugriff, Rate-Limit oder Provider prüfen)" });
      }
      return result ? json(result) : status(404, { error: "Repository not found" });
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  // Inhalt einer indexierten Datei, frisch per git geholt.
  .get(
    "/:projectId/repos/:repoId/files/content",
    async ({ params, query, status, request, server }) => {
      // Große Repos zu klonen dauert länger als das Standard-Timeout.
      server?.timeout(request, 180);
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      // token ist select: false — explizit laden.
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOne({
              where: { id: Number(params.repoId), projectId },
              select: { id: true, cloneUrl: true, token: true, provider: true, defaultBranch: true },
            });
      // Nur Pfade aus dem Index: nichts anderes erreicht git.
      if (
        !repo ||
        !(await ds.getRepository(RepoFile).existsBy({ repositoryId: repo.id, path: query.path }))
      ) {
        return status(404, { error: "File not found" });
      }
      const project = await findProjectForKeys(params.projectId);
      try {
        return json(
          await readFile({ ...repo, sshKey: project?.privateKeyPem ?? null }, query.path),
        );
      } catch (error) {
        console.error(error);
        return status(502, { error: "Datei nicht abrufbar (Zugriff prüfen oder neu synchronisieren)" });
      }
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
      query: t.Object({ path: t.String({ minLength: 1, maxLength: 4096 }) }),
    },
  )
  // Ein Ordner aus dem Dateibaum des Default-Branches.
  .get(
    "/:projectId/repos/:repoId/files",
    async ({ params, query, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repoId = Number(params.repoId);
      if (
        projectId === null ||
        !(await ds.getRepository(Repository).existsBy({ id: repoId, projectId }))
      ) {
        return status(404, { error: "Repository not found" });
      }
      return json(await listDirectory(repoId, query.dir));
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
      query: t.Object({ dir: t.Optional(t.String({ maxLength: 4096 })) }),
    },
  )
  // Bestehende Repo-Einstellungen anpassen: PAT jederzeit hinterlegbar
  // (auch nachträglich für SSH-Repos), Branch änderbar. Vor dem Speichern
  // wird der PAT-Nutzer (Provider-/user) mit dem SSH-Nutzer verglichen —
  // der SSH-Nutzer kommt per `ssh -T` mit dem Projekt-Key aus der
  // Begrüßung (nicht aus der URL, dort steht immer "git").
  .patch(
    "/:projectId/repos/:repoId",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      const repo = await ds.getRepository(Repository).findOneBy({
        id: Number(params.repoId),
        projectId,
      });
      if (!repo) return status(404, { error: "Repository not found" });

      if (body.token !== undefined) {
        if (body.token === null) {
          repo.token = null;
          repo.tokenUser = null;
        } else {
          // PAT muss getestet werden: Nutzer ermitteln und mit dem
          // SSH-Nutzer des Projekt-Keys abgleichen.
          const project = await findProjectForKeys(params.projectId);
          const access = await testRepoAccess({
            cloneUrl: repo.cloneUrl,
            token: body.token,
            sshPrivateKey: project?.privateKeyPem ?? null,
          });
          if (!access.ok) return status(422, { error: access.message });
          repo.token = body.token;
          repo.tokenUser = access.tokenUser ?? null;
        }
      }
      if (body.defaultBranch !== undefined) repo.defaultBranch = body.defaultBranch;
      const saved = await ds.getRepository(Repository).save(repo);
      return json(publicRepo(saved));
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
      body: t.Object({
        token: t.Optional(t.Union([t.String(), t.Null()])),
        defaultBranch: t.Optional(t.String()),
      }),
    },
  )
  .delete(
    "/:projectId/repos/:repoId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const res =
        projectId === null
          ? { affected: 0 }
          : await ds
              .getRepository(Repository)
              .delete({ id: Number(params.repoId), projectId });
      if (!res.affected) return status(404, { error: "Repository not found" });
      return json({ deleted: true });
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )

  // ---- Eigene Nutzergruppen eines Projekts ----
  .get(
    "/:projectId/groups",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      return json(await ds.getRepository(ProjectGroup).find({ where: { projectId }, order: { name: "ASC" } }));
    },
    { params: t.Object({ projectId: projectParam }) },
  )
  .post(
    "/:projectId/groups",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      const groups = ds.getRepository(ProjectGroup);
      const name = body.name.trim();
      if (findGroup(await groups.findBy({ projectId }), name)) {
        return status(409, { error: "A group with this name already exists" });
      }
      const saved = await groups.save({ projectId, name, members: cleanMembers(body.members) });
      return json(saved, { status: 201 });
    },
    { params: t.Object({ projectId: projectParam }), body: groupBody },
  )
  .patch(
    "/:projectId/groups/:groupId",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const groups = ds.getRepository(ProjectGroup);
      const all = projectId === null ? [] : await groups.findBy({ projectId });
      const group = all.find((g) => g.id === params.groupId);
      if (!group) return status(404, { error: "Group not found" });
      const name = body.name.trim();
      const other = findGroup(all, name);
      if (other && other.id !== group.id) {
        return status(409, { error: "A group with this name already exists" });
      }
      const after = all.map((g) => (g.id === group.id ? { ...g, name } : g));
      const used = await reposLosingGroups(ds, group.projectId, all, after);
      if (used.length) return status(409, { error: `Group is used by the workflow of ${used.join(", ")}` });
      return json(await groups.save({ ...group, name, members: cleanMembers(body.members) }));
    },
    {
      params: t.Object({ projectId: projectParam, groupId: t.Numeric({ minimum: 1 }) }),
      body: groupBody,
    },
  )
  .delete(
    "/:projectId/groups/:groupId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const groups = ds.getRepository(ProjectGroup);
      const all = projectId === null ? [] : await groups.findBy({ projectId });
      const group = all.find((g) => g.id === params.groupId);
      if (!group) return status(404, { error: "Group not found" });
      const after = all.filter((g) => g.id !== group.id);
      const used = await reposLosingGroups(ds, group.projectId, all, after);
      if (used.length) return status(409, { error: `Group is used by the workflow of ${used.join(", ")}` });
      await groups.delete(group.id);
      return json({ deleted: true });
    },
    { params: t.Object({ projectId: projectParam, groupId: t.Numeric({ minimum: 1 }) }) },
  )

  // ---- Workflow eines Repos (Issue → Agent) ----
  .get(
    "/:projectId/repos/:repoId/workflow",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repositoryId = Number(params.repoId);
      if (
        projectId === null ||
        !(await ds.getRepository(Repository).existsBy({ id: repositoryId, projectId }))
      ) {
        return status(404, { error: "Repository not found" });
      }
      const workflow = await ds.getRepository(Workflow).findOneBy({ repositoryId });
      return json(workflow ?? { repositoryId, enabled: false, rules: [] });
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  .put(
    "/:projectId/repos/:repoId/workflow",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const repositoryId = Number(params.repoId);
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOneBy({ id: repositoryId, projectId });
      if (projectId === null || !repo) return status(404, { error: "Repository not found" });
      const custom = await ds.getRepository(ProjectGroup).findBy({ projectId });
      for (const [index, rule] of body.rules.entries()) {
        try {
          const expr = parseQuery(rule.query);
          if (usedGroups(expr).length && repo.provider !== "github") {
            return status(422, { error: `Rule ${index + 1}: built-in groups are only available for GitHub` });
          }
          const missing = usedCustomGroups(expr).find((name) => !matchGroups(custom, name).length);
          if (missing !== undefined) {
            return status(422, { error: `Rule ${index + 1}: no group matches "${missing}"` });
          }
        } catch (error) {
          if (!(error instanceof QueryError)) throw error;
          return status(422, { error: `Rule ${index + 1}: ${error.message}` });
        }
        if (!(await isAgentAvailable(ds, projectId, rule.agentId))) {
          return status(422, { error: "Agent is not available in this project" });
        }
      }
      const rules = body.rules.map(({ query, agentId }) => ({ query: query.trim(), agentId }));
      return json(
        await ds.getRepository(Workflow).save({ repositoryId, enabled: body.enabled, rules }),
      );
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
      body: t.Object({
        enabled: t.Boolean(),
        rules: t.Array(
          t.Object({
            agentId: t.Number(),
            query: t.String({ maxLength: 2000 }),
          }),
          { maxItems: 50 },
        ),
      }),
    },
  )

  // Offene Issues für Vorschau und Vorschläge im Regel-Editor.
  .get(
    "/:projectId/repos/:repoId/issues",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      // token ist select: false — explizit laden.
      const repo =
        projectId === null
          ? null
          : await ds.getRepository(Repository).findOne({
              where: { id: Number(params.repoId), projectId },
              select: { id: true, cloneUrl: true, token: true, provider: true, defaultBranch: true },
            });
      if (!repo) return status(404, { error: "Repository not found" });
      const issues = await fetchRepoIssues(repo);
      if (!issues) return status(502, { error: "Issues not available" });
      return json(issues);
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )

  // ---- Tasks eines Repos (weiterhin unter Projekt-Pfad) ----
  .get(
    "/:projectId/repos/:repoId/tasks",
    async ({ params }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const tasks =
        projectId === null
          ? []
          : await ds
              .getRepository(Task)
              .find({
                where: { repositoryId: Number(params.repoId), projectId },
                order: { id: "DESC" },
              });
      return json(tasks);
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  .post(
    "/:projectId/repos/:repoId/tasks",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      if (projectId === null) return status(404, { error: "Project not found" });
      const repoId = Number(params.repoId);
      const repo = await ds.getRepository(Repository).findOneBy({ id: repoId, projectId });
      if (!repo) return status(404, { error: "Repository not found" });
      if (body.agentId != null && !(await isAgentAvailable(ds, projectId, body.agentId))) {
        return status(422, { error: "Agent is not available in this project" });
      }
      const taskRepo = ds.getRepository(Task);
      const saved = await taskRepo.save(
        taskRepo.create({
          projectId,
          repositoryId: repoId,
          agentId: body.agentId,
          title: body.title,
          instructions: body.instructions ?? "",
          status: body.status ?? "backlog",
        }),
      );
      return json(saved, { status: 201 });
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
      }),
      body: t.Object({
        title: t.String({ minLength: 1 }),
        instructions: t.Optional(t.String()),
        status: t.Optional(t.Enum({ ...Object.fromEntries(TASK_STATUSES.map((s) => [s, s])) })),
        agentId: t.Optional(t.Union([t.Number(), t.Null()])),
      }),
    },
  )
  .patch(
    "/:projectId/repos/:repoId/tasks/:taskId",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const taskRepo = ds.getRepository(Task);
      const task =
        projectId === null
          ? null
          : await taskRepo.findOneBy({
              id: Number(params.taskId),
              repositoryId: Number(params.repoId),
              projectId,
            });
      if (!task) return status(404, { error: "Task not found" });
      // Nur beim Wechsel prüfen: eine alte Zuweisung blockiert nichts.
      if (
        body.agentId != null &&
        body.agentId !== task.agentId &&
        !(await isAgentAvailable(ds, task.projectId, body.agentId))
      ) {
        return status(422, { error: "Agent is not available in this project" });
      }
      Object.assign(task, body);
      const saved = await taskRepo.save(task);
      return json(saved);
    },
    {
      params: t.Object({
        projectId: projectParam,
        repoId: t.Numeric({ minimum: 1 }),
        taskId: t.Numeric({ minimum: 1 }),
      }),
      body: t.Object({
        title: t.Optional(t.String({ minLength: 1 })),
        instructions: t.Optional(t.String()),
        status: t.Optional(t.Enum({ ...Object.fromEntries(TASK_STATUSES.map((s) => [s, s])) })),
        branch: t.Optional(t.Union([t.String(), t.Null()])),
        result: t.Optional(t.Union([t.String(), t.Null()])),
        error: t.Optional(t.Union([t.String(), t.Null()])),
        agentId: t.Optional(t.Union([t.Number(), t.Null()])),
      }),
    },
  )

  // ---- Tasks projektweit (alle Repos eines Projekts) ----
  .get(
    "/:projectId/tasks",
    async ({ params }) => {
      const ds = await getDataSource();
      const projectId = await resolveProjectId(params.projectId);
      const tasks =
        projectId === null
          ? []
          : await ds
              .getRepository(Task)
              .find({ where: { projectId }, order: { id: "DESC" } });
      return json(tasks);
    },
    { params: t.Object({ projectId: projectParam }) },
  );