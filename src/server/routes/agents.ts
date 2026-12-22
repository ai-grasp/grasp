import { Elysia, t } from "elysia";
import { IsNull } from "typeorm";
import { Agent, Project } from "../db/entities";
import { getDataSource } from "../db";

const notReady = () => new Response("Database not initialized", { status: 503 });

const json = (data: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json" },
    ...init,
  });

/**
 * Agent-Routen in EINER Instanz. Geltungsbereiche:
 * - Global:  `/api/agents` (projectId = null)
 * - Projekt: `/api/projects/:projectId/agents`
 *
 * Auflösung für die Ausführung: projektspezifischer Agent mit gleichem
 * Namen schlägt den globalen (siehe `resolveAgent`).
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
      const saved = await agent.save(
        agent.create({
          name: body.name,
          projectId: undefined, // globaler Agent: projectId bleibt null
          prompt: body.prompt ?? "",
          model: body.model,
          description: body.description ?? "",
          enabled: body.enabled ?? true,
        }),
      );
      return json(saved, { status: 201 });
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        prompt: t.Optional(t.String()),
        model: t.Optional(t.String()),
        description: t.Optional(t.String()),
        enabled: t.Optional(t.Boolean()),
      }),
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
      const ds = await getDataSource();
      const agentRepo = ds.getRepository(Agent);
      const agent = await agentRepo.findOneBy({ id: Number(params.agentId), projectId: IsNull() });
      if (!agent) return status(404, { error: "Agent not found" });
      Object.assign(agent, body);
      const saved = await agentRepo.save(agent);
      return json(saved);
    },
    {
      params: t.Object({ agentId: t.Numeric({ minimum: 1 }) }),
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        prompt: t.Optional(t.String()),
        model: t.Optional(t.Union([t.String(), t.Null()])),
        description: t.Optional(t.String()),
        enabled: t.Optional(t.Boolean()),
      }),
    },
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
      const saved = await agent.save(
        agent.create({
          name: body.name,
          projectId,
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
      body: t.Object({
        name: t.String({ minLength: 1 }),
        prompt: t.Optional(t.String()),
        model: t.Optional(t.String()),
        description: t.Optional(t.String()),
        enabled: t.Optional(t.Boolean()),
      }),
    },
  )

  // ---- Verfügbarkeit eines Agenten in einem Projekt auflösen ----
  // Reihenfolge: projektspezifischer Agent mit diesem Namen → globaler
  // Agent mit diesem Namen. Beides deaktiviert → 404.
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
      if (globalAgent) return json(globalAgent);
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