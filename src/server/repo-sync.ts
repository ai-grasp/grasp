/**
 * Regelmäßiger Abgleich von Repo-Statistiken und Labels. Abgefragt wird im
 * Bun Worker `workers/repo-sync-worker.ts`, gespeichert wird hier.
 */
import { getDataSource } from "./db";
import { RepoSnapshot, Repository } from "./db/entities";
import { fetchRepoLabels, fetchRepoStats } from "./repo-probe";
import { startWorker, workerScript } from "./workers/manager";
import type { SyncRequest, SyncTarget, SyncTargets } from "./workers/repo-sync-protocol";

/** Abstand zwischen zwei Abgleichen eines Repos. */
const SYNC_INTERVAL_MS = Number(process.env.GRASP_REPO_SYNC_MINUTES || 30) * 60 * 1000;

/** Repos, die noch nie oder zu lange nicht abgeglichen wurden. */
export async function dueRepos(now = Date.now()): Promise<SyncTarget[]> {
  const ds = await getDataSource();
  const snapshots = await ds.getRepository(RepoSnapshot).find();
  const syncedAt = new Map(snapshots.map((s) => [s.repositoryId, s.syncedAt]));
  const repos = await ds.getRepository(Repository).find({
    // token ist select: false — für den API-Call explizit laden.
    select: { id: true, fullName: true, cloneUrl: true, provider: true, token: true },
  });
  return repos
    .filter((r) => now - (syncedAt.get(r.id) ?? 0) >= SYNC_INTERVAL_MS)
    .map(({ id, fullName, cloneUrl, provider, token }) => ({ id, fullName, cloneUrl, provider, token }));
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
 * null, wenn es das Repo nicht gibt; "unavailable", wenn nichts abrufbar war.
 */
export async function syncRepo(repoId: number) {
  const ds = await getDataSource();
  const repo = await ds.getRepository(Repository).findOne({
    where: { id: repoId },
    select: { id: true, cloneUrl: true, provider: true, token: true },
  });
  if (!repo) return null;
  const [stats, labels] = await Promise.all([fetchRepoStats(repo), fetchRepoLabels(repo)]);
  const statsEmpty =
    !stats ||
    [stats.commits, stats.pullRequests, stats.issues, stats.branches].every((v) => v === null);
  if (statsEmpty && labels === null) return "unavailable" as const;
  await saveSnapshot({ type: "result", repoId, stats, labels });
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
          : saveSnapshot(request);
      handle.catch((error) => console.error("repo-sync: nicht gespeichert", error));
    },
  });
}
