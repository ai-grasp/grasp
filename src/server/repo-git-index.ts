import type { IndexResult } from "./repo-index";
import { listFiles, type GitTarget } from "./repo-git";

/** `listFiles` mit Fehler als Ergebnis (ohne DB, auch im Worker nutzbar). */
export async function indexRepo(
  target: GitTarget & { indexedCommit: string | null },
): Promise<IndexResult> {
  try {
    return { files: await listFiles(target, target.indexedCommit) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
