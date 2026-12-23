import { test, expect, afterAll } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchRepoLabels, fetchRepoStats } from "./repo-probe";

const dbPath = join(tmpdir(), `grasp-sync-${process.pid}.sqlite`);
process.env.DATABASE_PATH = dbPath;
const realFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = realFetch;
  for (const suffix of ["", "-wal", "-shm"]) await rm(dbPath + suffix, { force: true });
});

function mockFetch(handler: (url: string) => Response) {
  globalThis.fetch = (async (url: string) => handler(url)) as unknown as typeof fetch;
}

test("Labels werden über alle Seiten gelesen", async () => {
  mockFetch((url) => {
    const page = Number(new URL(url).searchParams.get("page"));
    const count = page === 1 ? 100 : 1;
    return Response.json(Array.from({ length: count }, (_, i) => ({ name: `${page}-${i}`, color: "ff0000" })));
  });
  const labels = await fetchRepoLabels({ cloneUrl: "https://github.com/a/b.git" });
  expect(labels).toHaveLength(101);
  expect(labels![0]).toEqual({ name: "1-0", color: "#ff0000", description: null });
});

test("Fehler beim Abruf ergibt null statt leerer Liste", async () => {
  mockFetch(() => new Response("rate limited", { status: 403 }));
  expect(await fetchRepoLabels({ cloneUrl: "https://github.com/a/b.git" })).toBeNull();
});

test("GitHub: nur offene PRs, Issues ohne PRs", async () => {
  const urls: string[] = [];
  mockFetch((url) => {
    urls.push(url);
    if (url.endsWith("/repos/a/b")) return Response.json({ open_issues_count: 10 });
    const total = url.includes("/pulls?") ? 4 : 2;
    return Response.json([{}], { headers: { link: `<${url}&page=${total}>; rel="last"` } });
  });
  const stats = await fetchRepoStats({ cloneUrl: "https://github.com/a/b.git" });
  expect(stats).toMatchObject({ pullRequests: 4, issues: 6 });
  expect(urls.find((u) => u.includes("/pulls?"))).toContain("state=open");
});

test("Snapshot: fällig, gespeichert, Teilausfall behält alte Werte, Löschen räumt auf", async () => {
  const { getDataSource } = await import("./db");
  const { Project, RepoSnapshot, Repository } = await import("./db/entities");
  const { dueRepos, saveSnapshot } = await import("./repo-sync");
  const ds = await getDataSource();
  const project = await ds.getRepository(Project).save({ slug: "p", name: "P" });
  const repo = await ds.getRepository(Repository).save({
    projectId: project.id,
    fullName: "a/b",
    cloneUrl: "https://github.com/a/b.git",
    token: "test-token",
  });

  expect((await dueRepos()).map((r) => [r.id, r.token])).toEqual([[repo.id, "test-token"]]);

  const stats = { commits: 5, pullRequests: 2, issues: 1, branches: 3, fetchedAt: "x" };
  const labels = [{ name: "bug", color: "#ff0000", description: null }];
  await saveSnapshot({ type: "result", repoId: repo.id, stats, labels });
  expect(await dueRepos()).toEqual([]);
  expect(await dueRepos(Date.now() + 31 * 60 * 1000)).toHaveLength(1);

  await saveSnapshot({ type: "result", repoId: repo.id, stats: { ...stats, commits: null, issues: 0 }, labels: null });
  const saved = await ds.getRepository(RepoSnapshot).findOneByOrFail({ repositoryId: repo.id });
  expect(saved.stats).toMatchObject({ commits: 5, issues: 0 });
  expect(saved.labels).toEqual(labels);

  await ds.getRepository(Repository).delete({ id: repo.id });
  expect(await ds.getRepository(RepoSnapshot).count()).toBe(0);
});
