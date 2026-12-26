/** Nachrichten zwischen Server und Repo-Sync-Worker. */
import type { IndexResult } from "../repo-index";
import type { RepoLabel, RepoStats } from "../repo-probe";
import type { RepoIssue } from "../workflow-rules";

export interface SyncTarget {
  id: number;
  fullName: string;
  cloneUrl: string;
  provider: string;
  token: string | null;
  defaultBranch: string;
  sshKey: string | null;
  /** Stand des Dateiindex; null, wenn noch keiner besteht. */
  indexedCommit: string | null;
  /** Aktiver Workflow: auch die offenen Issues abrufen. */
  workflow: boolean;
}

/** Worker → Server */
export type SyncRequest =
  | { type: "list" }
  | { type: "issues"; repoId: number; issues: RepoIssue[] }
  | { type: "result"; repoId: number; stats: RepoStats | null; labels: RepoLabel[] | null }
  | ({ type: "index"; repoId: number } & { result: IndexResult });

/** Server → Worker */
export interface SyncTargets {
  type: "targets";
  repos: SyncTarget[];
}
