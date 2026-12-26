import { test, expect } from "bun:test";
import { agentKey, slugify } from "../agent-key";

test("Slug und Kennung", () => {
  expect(slugify("  Code Prüfer (Ärger)! ")).toBe("code-pruefer-aerger");
  expect(agentKey("x")).toBe("global-x");
  expect(agentKey("x", "demo")).toBe("project-demo-x");
});

test("Agenten global und pro Projekt anlegen", async () => {
  const { default: routes } = await import("./agents");
  const { getDataSource } = await import("../db");
  const { Project } = await import("../db/entities");
  const unique = `t${Date.now()}`;
  const project = await (await getDataSource()).getRepository(Project).save({ slug: unique, name: "A" });
  const post = async (path: string, body: object) => {
    const res = await routes.handle(
      new Request(`http://localhost/api${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json().catch(() => null)) as { key?: string } };
  };
  const fields = { name: unique, role: "Reviewer", responsibilities: "Prüfen" };

  const global = await post("/agents", fields);
  expect([global.status, global.body.key]).toEqual([201, `global-${unique}`]);
  const scoped = await post(`/projects/${project.id}/agents`, { ...fields, slug: "rev" });
  expect([scoped.status, scoped.body.key]).toEqual([201, `project-${unique}-rev`]);

  // Kennung bleibt eindeutig, auch bei anderem Namen.
  expect((await post("/agents", { ...fields, name: "anders", slug: unique })).status).toBe(409);
  expect((await post("/agents", { ...fields, name: "a2", role: "  " })).status).toBe(422);
  expect((await post("/agents", { name: "a3", role: "x" })).status).toBe(422);
  expect((await post("/agents", { ...fields, name: "a4", slug: "Nicht Gültig" })).status).toBe(422);
});

test("Globaler Agent greift erst nach Aktivierung im Projekt", async () => {
  const { default: routes } = await import("./agents");
  const { default: repoRoutes } = await import("./repos");
  const { getDataSource } = await import("../db");
  const { Project, ProjectAgent, Repository } = await import("../db/entities");
  const ds = await getDataSource();
  const unique = `a${Date.now()}`;
  const project = await ds.getRepository(Project).save({ slug: unique, name: "A" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: `o/${unique}`,
    cloneUrl: "https://github.com/o/r.git",
  });
  const call = async (app: { handle: (r: Request) => Promise<Response> }, method: string, path: string, body?: object) => {
    const res = await app.handle(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body && JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const agent = (await call(routes, "POST", "/agents", { name: unique, role: "r", responsibilities: "v" })).body;
  const base = `/projects/${project.id}/agents`;
  const resolve = () => call(routes, "GET", `${base}/resolve/${unique}`);
  const assign = () =>
    call(repoRoutes, "POST", `/projects/${project.id}/repos/${repo.id}/tasks`, { title: "t", agentId: agent.id });

  expect((await resolve()).status).toBe(404);
  expect((await assign()).status).toBe(422);

  expect((await call(routes, "PUT", `${base}/global/${agent.id}`)).status).toBe(200);
  expect((await call(routes, "PUT", `${base}/global/${agent.id}`)).status).toBe(200);
  expect((await call(routes, "GET", `${base}/global`)).body.find((a: any) => a.id === agent.id).active).toBe(true);
  expect((await resolve()).body.id).toBe(agent.id);
  expect((await assign()).status).toBe(201);

  await call(routes, "DELETE", `${base}/global/${agent.id}`);
  expect((await resolve()).status).toBe(404);

  // Löschen des Agenten räumt die Aktivierung mit weg.
  await call(routes, "PUT", `${base}/global/${agent.id}`);
  await call(routes, "DELETE", `/agents/${agent.id}`);
  expect(await ds.getRepository(ProjectAgent).countBy({ agentId: agent.id })).toBe(0);
});

test("Agenten bearbeiten: Kennung bleibt, Namen bleiben eindeutig", async () => {
  const { default: routes } = await import("./agents");
  const { getDataSource } = await import("../db");
  const { Project } = await import("../db/entities");
  const unique = `e${Date.now()}`;
  const project = await (await getDataSource()).getRepository(Project).save({ slug: unique, name: "E" });
  const call = async (method: string, path: string, body: object) => {
    const res = await routes.handle(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const fields = { role: "r", responsibilities: "v" };
  for (const base of ["/agents", `/projects/${project.id}/agents`]) {
    const a = (await call("POST", base, { ...fields, name: `${unique}-a` })).body;
    await call("POST", base, { ...fields, name: `${unique}-b` });

    const changed = await call("PATCH", `${base}/${a.id}`, { role: "new role", prompt: "p", key: "global-hack" });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ role: "new role", prompt: "p", key: a.key });
    expect((await call("PATCH", `${base}/${a.id}`, { name: `${unique}-b` })).status).toBe(409);
    expect((await call("PATCH", `${base}/${a.id}`, { role: " " })).status).toBe(422);
    expect((await call("PATCH", `${base}/999999`, { role: "x" })).status).toBe(404);
  }
});
