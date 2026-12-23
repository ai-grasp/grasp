/** Nachrichten zwischen Server und Repo-Sync-Worker. */
import type { RepoLabel, RepoStats } from "../repo-probe";

export interface SyncTarget {
  id: number;
  fullName: string;
  cloneUrl: string;
  provider: string;
  token: string | null;
}

/** Worker → Server */
export type SyncRequest =
  | { type: "list" }
  | { type: "result"; repoId: number; stats: RepoStats | null; labels: RepoLabel[] | null };

/** Server → Worker */
export interface SyncTargets {
  type: "targets";
  repos: SyncTarget[];
}
