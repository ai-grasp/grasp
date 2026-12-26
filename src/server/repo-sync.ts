/**
 * Regelmäßiger Abgleich von Repo-Statistiken und Labels. Abgefragt wird im
 * Bun Worker `workers/repo-sync-worker.ts`, gespeichert wird hier.
 */
import { getDataSource } from "./db";
import { Project, RepoIndex, RepoSnapshot, Repository, Workflow } from "./db/entities";
import { indexRepo } from "./repo-git-index";
import { saveIndex } from "./repo-index";
import { fetchRepoIssues, fetchRepoLabels, fetchRepoStats } from "./repo-probe";
import { routeIssues } from "./workflow";
import { startWorker, workerScript } from "./workers/manager";
import type { SyncRequest, SyncTarget, SyncTargets } from "./workers/repo-sync-protocol";

/** Abstand zwischen zwei Abgleichen eines Repos. */
const SYNC_INTERVAL_MS = Number(process.env.GRASP_REPO_SYNC_MINUTES || 30) * 60 * 1000;

/** Repos, die noch nie oder zu lange nicht abgeglichen wurden. */
export async function dueRepos(now = Date.now()): Promise<SyncTarget[]> {
  const ds = await getDataSource();
  const snapshots = await ds.getRepository(RepoSnapshot).find();
  const syncedAt = new Map(snapshots.map((s) => [s.repositoryId, s.syncedAt]));
  const repos = await ds.getRepository(Repository).find({ select: { id: true } });
  const due = repos.filter((r) => now - (syncedAt.get(r.id) ?? 0) >= SYNC_INTERVAL_MS);
  return Promise.all(due.map((r) => syncTarget(r.id))).then((targets) => targets.filter((t) => t !== null));
}

/** Alles, was für den Abgleich eines Repos gebraucht wird. */
async function syncTarget(repoId: number): Promise<SyncTarget | null> {
  const ds = await getDataSource();
  // token und privateKeyPem sind select: false — explizit laden.
  const repo = await ds.getRepository(Repository).findOne({
    where: { id: repoId },
    select: {
      id: true, projectId: true, fullName: true, cloneUrl: true,
      provider: true, token: true, defaultBranch: true,
    },
  });
  if (!repo) return null;
  const project = await ds.getRepository(Project).findOne({
    where: { id: repo.projectId },
    select: { id: true, privateKeyPem: true },
  });
  const index = await ds.getRepository(RepoIndex).findOneBy({ repositoryId: repoId });
  const { id, fullName, cloneUrl, provider, token, defaultBranch } = repo;
  return {
    id, fullName, cloneUrl, provider, token, defaultBranch,
    sshKey: project?.privateKeyPem ?? null,
    // Nach einem Branch-Wechsel neu indexieren, auch bei gleichem Commit.
    indexedCommit: index?.branch === defaultBranch ? index.commit : null,
    workflow: await ds.getRepository(Workflow).existsBy({ repositoryId: repoId, enabled: true }),
  };
}

/** Ergebnis speichern. Was diesmal nicht abrufbar war, behält den alten Wert. */
export async function saveSnapshot(
  result: Extract<SyncRequest, { type: "result" }>,
  now = Date.now(),
): Promise<void> {
  const ds = await getDataSource();
  // Das Repo kann während der Abfrage gelöscht worden sein.
  if (!(await ds.getRepository(Repository).existsBy({ id: result.repoId }))) return;
  const snapshots = ds.getRepository(RepoSnapshot);
  const old = await snapshots.findOneBy({ repositoryId: result.repoId });
  const { stats } = result;
  await snapshots.save({
    repositoryId: result.repoId,
    stats: stats
      ? {
          commits: stats.commits ?? old?.stats?.commits ?? null,
          pullRequests: stats.pullRequests ?? old?.stats?.pullRequests ?? null,
          issues: stats.issues ?? old?.stats?.issues ?? null,
          branches: stats.branches ?? old?.stats?.branches ?? null,
          fetchedAt: stats.fetchedAt,
        }
      : (old?.stats ?? null),
    labels: result.labels ?? old?.labels ?? null,
    syncedAt: now,
  });
}

/**
 * Ein Repo sofort abgleichen (Refresh-Button), unabhängig vom Worker.
 * null, wenn es das Repo nicht gibt; "unavailable", wenn weder Statistiken
 * noch Labels noch die Dateien abrufbar waren.
 */
export async function syncRepo(repoId: number) {
  const target = await syncTarget(repoId);
  if (!target) return null;
  const [stats, labels, index, issues] = await Promise.all([
    fetchRepoStats(target),
    fetchRepoLabels(target),
    indexRepo(target),
    target.workflow ? fetchRepoIssues(target) : null,
  ]);
  await saveIndex(repoId, index);
  if (issues) await routeIssues(repoId, issues);
  const statsEmpty =
    !stats ||
    [stats.commits, stats.pullRequests, stats.issues, stats.branches].every((v) => v === null);
  if (statsEmpty && labels === null && "error" in index) return "unavailable" as const;
  await saveSnapshot({ type: "result", repoId, stats, labels });
  const ds = await getDataSource();
  return ds.getRepository(RepoSnapshot).findOneBy({ repositoryId: repoId });
}

export function startRepoSync(): void {
  startWorker({
    name: "Repo-Sync",
    script: workerScript("repo-sync-worker.ts"),
    abortable: false,
    restartable: true,
    onMessage: (message, reply) => {
      const request = message as SyncRequest;
      const handle =
        request.type === "list"
          ? dueRepos()
              .catch((error) => {
                console.error("repo-sync: Repos nicht lesbar", error);
                return [];
              })
              .then((repos) => reply({ type: "targets", repos } satisfies SyncTargets))
          : request.type === "issues"
            ? routeIssues(request.repoId, request.issues).then((created) => {
                if (created) console.log(`repo-sync: ${created} Issue(s) an Agenten weitergeleitet`);
              })
            : request.type === "index"
            ? saveIndex(request.repoId, request.result)
            : saveSnapshot(request);
      handle.catch((error) => console.error("repo-sync: nicht gespeichert", error));
    },
  });
}
