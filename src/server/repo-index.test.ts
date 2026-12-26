import { test, expect, afterAll } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFiles, MAX_FILE_BYTES, readFile } from "./repo-git";

const dir = await mkdtemp(join(tmpdir(), "grasp-git-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

async function git(...args: string[]) {
  await Bun.$`git -C ${dir} -c user.name=t -c user.email=t@localhost -c commit.gpgsign=false ${args}`.quiet();
}

test("Dateiliste des Default-Branches indexieren und als Baum lesen", async () => {
  await git("init", "-q", "-b", "main");
  for (const path of ["README.md", "src/app/Main.ts", "src/app/ü 100%.txt", "docs/a_b.md", "src.txt"]) {
    await Bun.write(join(dir, path), "x");
  }
  await git("add", ".");
  await git("commit", "-qm", "init");
  const target = { cloneUrl: `file://${dir}`, defaultBranch: "main" };

  const files = (await listFiles(target, null, "file"))!;
  expect(files.paths.sort()).toEqual(["README.md", "docs/a_b.md", "src.txt", "src/app/Main.ts", "src/app/ü 100%.txt"]);
  expect(await listFiles(target, files.commit, "file")).toBeNull();
  expect(listFiles({ ...target, defaultBranch: "fehlt" }, null, "file")).rejects.toThrow("nicht gefunden");

  const { getDataSource } = await import("./db");
  const { Project, RepoFile, Repository } = await import("./db/entities");
  const { saveIndex, listDirectory } = await import("./repo-index");
  const ds = await getDataSource();
  const project = await ds.getRepository(Project).save({ slug: `i${Date.now()}`, name: "I" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: `i/${Date.now()}`,
    cloneUrl: target.cloneUrl,
  });

  await saveIndex(repo.id, { files });
  const list = async (dir?: string) =>
    (await listDirectory(repo.id, dir)).entries.map((e) => (e.directory ? `${e.path}/` : e.path));
  expect(await list()).toEqual(["docs/", "src/", "README.md", "src.txt"]);
  expect(await list("src")).toEqual(["src/app/"]);
  expect(await list("src/app")).toEqual(["src/app/Main.ts", "src/app/ü 100%.txt"]);
  // Nur ganze Ordnernamen, keine Platzhalter.
  expect([await list("sr"), await list("%")]).toEqual([[], []]);

  // Ein Fehler lässt den alten Index stehen.
  await saveIndex(repo.id, { error: "offline" });
  const after = await listDirectory(repo.id);
  expect(after.entries).toHaveLength(4);
  expect(after.index).toMatchObject({ error: "offline", fileCount: 5 });

  await ds.getRepository(Repository).delete({ id: repo.id });
  expect(await ds.getRepository(RepoFile).countBy({ repositoryId: repo.id })).toBe(0);
});

test("Befehls-Transporte sind gesperrt", async () => {
  const marker = join(dir, "pwned");
  await expect(listFiles({ cloneUrl: `ext::touch ${marker}`, defaultBranch: "main" })).rejects.toThrow();
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("Dateiinhalt: Text, Binär, zu groß, fehlt", async () => {
  await Bun.write(join(dir, "bin.dat"), new Uint8Array([1, 0, 2]));
  await Bun.write(join(dir, "big.txt"), "x".repeat(MAX_FILE_BYTES + 1));
  await git("add", "bin.dat", "big.txt");
  await git("commit", "-qm", "files");
  const read = (path: string) => readFile({ cloneUrl: `file://${dir}`, defaultBranch: "main" }, path, "file");

  expect(await read("src/app/ü 100%.txt")).toMatchObject({ content: "x", size: 1, binary: false });
  expect(await read("bin.dat")).toMatchObject({ content: null, binary: true });
  expect(await read("big.txt")).toMatchObject({ content: null, binary: false });
  await expect(read("fehlt.txt")).rejects.toThrow();
});
