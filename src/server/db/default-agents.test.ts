import { test, expect } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Standard-Agenten nur beim ersten Start", async () => {
  const dbPath = join(tmpdir(), `grasp-seed-${process.pid}.sqlite`);
  // Eigener Prozess je "Serverstart" mit derselben Datenbank.
  const start = async (then = "") => {
    const code = `
      const { getDataSource } = await import("${import.meta.dir}/index.ts");
      const { Agent } = await import("${import.meta.dir}/entities.ts");
      const repo = (await getDataSource()).getRepository(Agent);
      console.log(JSON.stringify((await repo.find({ order: { id: "ASC" } })).map((a) => a.key)));
      ${then}`;
    const proc = Bun.spawn([process.execPath, "-e", code], {
      cwd: join(import.meta.dir, "../../.."),
      env: { ...process.env, DATABASE_PATH: dbPath },
      stderr: "inherit",
    });
    return JSON.parse(await new Response(proc.stdout).text());
  };

  try {
    const defaults = ["global-fullstack-dev", "global-code-reviewer", "global-orchestrator"];
    expect(await start()).toEqual(defaults);
    expect(await start("await repo.clear();")).toEqual(defaults);
    // Gelöschte Agenten kommen nicht wieder.
    expect(await start()).toEqual([]);
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) await rm(dbPath + suffix, { force: true });
  }
}, 30_000);
