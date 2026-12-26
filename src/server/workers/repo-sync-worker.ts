/**
 * Repo-Sync in einem eigenen Bun Worker: fragt Statistiken und Labels beim
 * Provider ab. Welche Repos fällig sind und wohin gespeichert wird,
 * entscheidet der Server (`../repo-sync.ts`).
 */
import { parentPort } from "node:worker_threads";
import { indexRepo } from "../repo-git-index";
import { fetchRepoIssues, fetchRepoLabels, fetchRepoStats } from "../repo-probe";
import type { SyncRequest, SyncTargets } from "./repo-sync-protocol";

/** So oft wird nach fälligen Repos gefragt. */
const CHECK_INTERVAL_MS = 60 * 1000;

const send = (message: SyncRequest) => parentPort?.postMessage(message);
const askLater = () => setTimeout(() => send({ type: "list" }), CHECK_INTERVAL_MS);

parentPort?.on("message", async ({ repos }: SyncTargets) => {
  for (const repo of repos) {
    try {
      const [stats, labels] = await Promise.all([fetchRepoStats(repo), fetchRepoLabels(repo)]);
      send({ type: "result", repoId: repo.id, stats, labels });
      const values = stats
        ? [stats.commits, stats.pullRequests, stats.issues, stats.branches]
        : [];
      if (values.every((v) => v === null) && labels === null) {
        console.error(`${repo.fullName}: keine Daten (Zugriff, Rate-Limit oder Provider prüfen)`);
      } else {
        console.log(
          `${repo.fullName}: ${values.map((v) => v ?? "—").join(" / ")} ` +
            `(Commits/PRs/Issues/Branches), ${labels?.length ?? "—"} Labels`,
        );
      }
    } catch (error) {
      console.error(`${repo.fullName}: Abgleich fehlgeschlagen`, error);
    }
    if (repo.workflow) {
      const issues = await fetchRepoIssues(repo);
      if (issues) send({ type: "issues", repoId: repo.id, issues });
      else console.error(`${repo.fullName}: Issues nicht abrufbar`);
    }
    const result = await indexRepo(repo);
    send({ type: "index", repoId: repo.id, result });
    if ("error" in result) console.error(`${repo.fullName}: Index: ${result.error}`);
    else if (result.files) console.log(`${repo.fullName}: ${result.files.paths.length} Dateien indexiert`);
  }
  askLater();
});

send({ type: "list" });
