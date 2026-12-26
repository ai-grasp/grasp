import { test, expect, afterAll } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFiles } from "./repo-git";

const dir = await mkdtemp(join(tmpdir(), "grasp-git-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

async function git(...args: string[]) {
  await Bun.$`git -C ${dir} -c user.name=t -c user.email=t@localhost -c commit.gpgsign=false ${args}`.quiet();
}

test("Dateiliste des Default-Branches indexieren und durchsuchen", async () => {
  await git("init", "-q", "-b", "main");
  for (const path of ["README.md", "src/app/Main.ts", "src/app/ü 100%.txt", "docs/a_b.md"]) {
    await Bun.write(join(dir, path), "x");
  }
  await git("add", ".");
  await git("commit", "-qm", "init");
  const target = { cloneUrl: `file://${dir}`, defaultBranch: "main" };

  const files = (await listFiles(target, null, "file"))!;
  expect(files.paths.sort()).toEqual(["README.md", "docs/a_b.md", "src/app/Main.ts", "src/app/ü 100%.txt"]);
  expect(await listFiles(target, files.commit, "file")).toBeNull();
  expect(listFiles({ ...target, defaultBranch: "fehlt" }, null, "file")).rejects.toThrow("nicht gefunden");

  const { getDataSource } = await import("./db");
  const { Project, RepoFile, Repository } = await import("./db/entities");
  const { saveIndex, searchFiles } = await import("./repo-index");
  const ds = await getDataSource();
  const project = await ds.getRepository(Project).save({ slug: `i${Date.now()}`, name: "I" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: `i/${Date.now()}`,
    cloneUrl: target.cloneUrl,
  });

  await saveIndex(repo.id, { files });
  const search = async (q: string) => (await searchFiles(repo.id, q)).matches;
  expect(await search("main APP")).toEqual(["src/app/Main.ts"]);
  // % und _ sind normale Zeichen, keine Platzhalter.
  expect(await search("%")).toEqual(["src/app/ü 100%.txt"]);
  expect(await search("a_b")).toEqual(["docs/a_b.md"]);
  expect(await search("")).toEqual([]);

  // Ein Fehler lässt den alten Index stehen.
  await saveIndex(repo.id, { error: "offline" });
  const after = await searchFiles(repo.id, "readme");
  expect(after.matches).toEqual(["README.md"]);
  expect(after.index).toMatchObject({ error: "offline", fileCount: 4 });

  await ds.getRepository(Repository).delete({ id: repo.id });
  expect(await ds.getRepository(RepoFile).countBy({ repositoryId: repo.id })).toBe(0);
});

test("Befehls-Transporte sind gesperrt", async () => {
  const marker = join(dir, "pwned");
  await expect(listFiles({ cloneUrl: `ext::touch ${marker}`, defaultBranch: "main" })).rejects.toThrow();
  expect(await Bun.file(marker).exists()).toBe(false);
});
