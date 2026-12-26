import { Elysia, t } from "elysia";
import { IsNull } from "typeorm";
import { Agent, Project, ProjectAgent } from "../db/entities";
import { getDataSource } from "../db";
import { isAgentAvailable } from "../agent-availability";
import { agentKey, SLUG_PATTERN, slugify } from "../agent-key";

const notReady = () => new Response("Database not initialized", { status: 503 });

const json = (data: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json" },
    ...init,
  });

/** Pflichtfeld, das nicht nur aus Leerzeichen bestehen darf. */
const required = t.String({ pattern: "\\S" });

const createBody = t.Object({
  name: required,
  /** Ohne Angabe aus dem Namen abgeleitet. */
  slug: t.Optional(t.String({ pattern: `^${SLUG_PATTERN}$` })),
  role: required,
  responsibilities: required,
  prompt: t.Optional(t.String()),
  model: t.Optional(t.String()),
  description: t.Optional(t.String()),
  enabled: t.Optional(t.Boolean()),
});

/** Änderbare Felder. Die Kennung (`key`) bleibt für immer gleich. */
const updateBody = t.Object({
  name: t.Optional(required),
  role: t.Optional(required),
  responsibilities: t.Optional(required),
  prompt: t.Optional(t.String()),
  model: t.Optional(t.Union([t.String(), t.Null()])),
  description: t.Optional(t.String()),
  enabled: t.Optional(t.Boolean()),
});

const UPDATE_ERRORS = {
  404: "Agent not found",
  409: "An agent with this name already exists",
} as const;

/** Agent eines Geltungsbereichs ändern; bei Fehlern der HTTP-Status. */
async function updateAgent(
  id: number,
  projectId: number | ReturnType<typeof IsNull>,
  changes: Partial<Agent> | { model?: string | null },
) {
  const repo = (await getDataSource()).getRepository(Agent);
  const agent = await repo.findOneBy({ id, projectId });
  if (!agent) return 404 as const;
  const { name } = changes as Partial<Agent>;
  if (name && name !== agent.name && (await repo.existsBy({ name, projectId }))) return 409 as const;
  Object.assign(agent, changes);
  return repo.save(agent);
}

/**
 * Agent-Routen in EINER Instanz. Geltungsbereiche:
 * - Global:  `/api/agents` (projectId = null)
 * - Projekt: `/api/projects/:projectId/agents`
 *
 * Globale Agenten greifen in einem Projekt erst nach Aktivierung. Auflösung
 * für die Ausführung: projekteigener Agent mit gleichem Namen schlägt den
 * aktivierten globalen.
 */
export default new Elysia({ prefix: "/api" })
  .onBeforeHandle(async () => {
    try {
      await getDataSource();
    } catch {
      return notReady();
    }
  })

  // ---- Globale Agenten ----
  .get("/agents", async () => {
    const ds = await getDataSource();
    const agents = await ds.getRepository(Agent).find({
      where: { projectId: IsNull() },
      order: { id: "ASC" },
    });
    return json(agents);
  })
  .post(
    "/agents",
    async ({ body, status }) => {
      const ds = await getDataSource();
      const agent = ds.getRepository(Agent);
      const existing = await agent.findOneBy({ name: body.name, projectId: IsNull() });
      if (existing) return status(409, { error: "Global agent with this name already exists" });
      const slug = body.slug ?? slugify(body.name);
      if (!slug) return status(422, { error: "Slug is required" });
      const key = agentKey(slug);
      if (await agent.existsBy({ key })) return status(409, { error: `Agent "${key}" already exists` });
      const saved = await agent.save(
        agent.create({
          name: body.name,
          projectId: undefined, // globaler Agent: projectId bleibt null
          key,
          role: body.role,
          responsibilities: body.responsibilities,
          prompt: body.prompt ?? "",
          model: body.model,
          description: body.description ?? "",
          enabled: body.enabled ?? true,
        }),
      );
      return json(saved, { status: 201 });
    },
    {
      body: createBody,
    },
  )
  .get(
    "/agents/:agentId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const agent = await ds.getRepository(Agent).findOneBy({
        id: Number(params.agentId),
        projectId: IsNull(),
      });
      if (!agent) return status(404, { error: "Agent not found" });
      return json(agent);
    },
    { params: t.Object({ agentId: t.Numeric({ minimum: 1 }) }) },
  )
  .patch(
    "/agents/:agentId",
    async ({ params, body, status }) => {
      const result = await updateAgent(params.agentId, IsNull(), body);
      return typeof result === "number" ? status(result, { error: UPDATE_ERRORS[result] }) : json(result);
    },
    { params: t.Object({ agentId: t.Numeric({ minimum: 1 }) }), body: updateBody },
  )
  .delete(
    "/agents/:agentId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const res = await ds
        .getRepository(Agent)
        .delete({ id: Number(params.agentId), projectId: IsNull() });
      if (!res.affected) return status(404, { error: "Agent not found" });
      return json({ deleted: true });
    },
    { params: t.Object({ agentId: t.Numeric({ minimum: 1 }) }) },
  )

  // ---- Projektspezifische Agenten ----
  .get("/projects/:projectId/agents", async ({ params }) => {
    const ds = await getDataSource();
    const agents = await ds
      .getRepository(Agent)
      .find({ where: { projectId: Number(params.projectId) }, order: { id: "ASC" } });
    return json(agents);
  })
  .post(
    "/projects/:projectId/agents",
    async ({ params, body, status }) => {
      const ds = await getDataSource();
      const projectId = Number(params.projectId);
      const project = await ds.getRepository(Project).findOneBy({ id: projectId });
      if (!project) return status(404, { error: "Project not found" });
      const agent = ds.getRepository(Agent);
      const existing = await agent.findOneBy({ name: body.name, projectId });
      if (existing) return status(409, { error: "Project agent with this name already exists" });
      const slug = body.slug ?? slugify(body.name);
      if (!slug) return status(422, { error: "Slug is required" });
      const key = agentKey(slug, project.slug);
      if (await agent.existsBy({ key })) return status(409, { error: `Agent "${key}" already exists` });
      const saved = await agent.save(
        agent.create({
          name: body.name,
          projectId,
          key,
          role: body.role,
          responsibilities: body.responsibilities,
          prompt: body.prompt ?? "",
          model: body.model,
          description: body.description ?? "",
          enabled: body.enabled ?? true,
        }),
      );
      return json(saved, { status: 201 });
    },
    {
      params: t.Object({ projectId: t.Numeric({ minimum: 1 }) }),
      body: createBody,
    },
  )

  .patch(
    "/projects/:projectId/agents/:agentId",
    async ({ params, body, status }) => {
      const result = await updateAgent(params.agentId, params.projectId, body);
      return typeof result === "number" ? status(result, { error: UPDATE_ERRORS[result] }) : json(result);
    },
    {
      params: t.Object({
        projectId: t.Numeric({ minimum: 1 }),
        agentId: t.Numeric({ minimum: 1 }),
      }),
      body: updateBody,
    },
  )

  // ---- Globale Agenten im Projekt aktivieren ----
  .get("/projects/:projectId/agents/global", async ({ params }) => {
    const ds = await getDataSource();
    const agents = await ds
      .getRepository(Agent)
      .find({ where: { projectId: IsNull() }, order: { id: "ASC" } });
    const links = await ds
      .getRepository(ProjectAgent)
      .findBy({ projectId: Number(params.projectId) });
    const active = new Set(links.map((l) => l.agentId));
    return json(agents.map((a) => ({ ...a, active: active.has(a.id) })));
  })
  .put(
    "/projects/:projectId/agents/global/:agentId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const { projectId, agentId } = params;
      if (!(await ds.getRepository(Project).existsBy({ id: projectId }))) {
        return status(404, { error: "Project not found" });
      }
      if (!(await ds.getRepository(Agent).existsBy({ id: agentId, projectId: IsNull() }))) {
        return status(404, { error: "Global agent not found" });
      }
      await ds.getRepository(ProjectAgent).save({ projectId, agentId });
      return json({ active: true });
    },
    {
      params: t.Object({
        projectId: t.Numeric({ minimum: 1 }),
        agentId: t.Numeric({ minimum: 1 }),
      }),
    },
  )
  .delete(
    "/projects/:projectId/agents/global/:agentId",
    async ({ params }) => {
      const ds = await getDataSource();
      await ds
        .getRepository(ProjectAgent)
        .delete({ projectId: params.projectId, agentId: params.agentId });
      return json({ active: false });
    },
    {
      params: t.Object({
        projectId: t.Numeric({ minimum: 1 }),
        agentId: t.Numeric({ minimum: 1 }),
      }),
    },
  )

  // ---- Verfügbarkeit eines Agenten in einem Projekt auflösen ----
  // Reihenfolge: projektspezifischer Agent mit diesem Namen → im Projekt
  // aktivierter globaler Agent. Sonst 404.
  .get(
    "/projects/:projectId/agents/resolve/:name",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const projectId = Number(params.projectId);
      const agentRepo = ds.getRepository(Agent);
      const projectAgent = await agentRepo.findOneBy({
        name: params.name,
        projectId,
        enabled: true,
      });
      if (projectAgent) return json(projectAgent);
      const globalAgent = await agentRepo.findOneBy({
        name: params.name,
        projectId: IsNull(),
        enabled: true,
      });
      if (globalAgent && (await isAgentAvailable(ds, projectId, globalAgent.id))) {
        return json(globalAgent);
      }
      return status(404, { error: "Agent not available in this project" });
    },
    {
      params: t.Object({
        projectId: t.Numeric({ minimum: 1 }),
        name: t.String({ minLength: 1 }),
      }),
    },
  )
  .delete(
    "/projects/:projectId/agents/:agentId",
    async ({ params, status }) => {
      const ds = await getDataSource();
      const res = await ds
        .getRepository(Agent)
        .delete({ id: Number(params.agentId), projectId: Number(params.projectId) });
      if (!res.affected) return status(404, { error: "Agent not found" });
      return json({ deleted: true });
    },
    {
      params: t.Object({
        projectId: t.Numeric({ minimum: 1 }),
        agentId: t.Numeric({ minimum: 1 }),
      }),
    },
  );