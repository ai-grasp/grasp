import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RepoIssue, WorkflowRule } from "../server/workflow-rules";

export interface Project {
  id: number;
  slug: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends Project {
  repositories: Repository[];
}

/** Repo wie aus der API (Token wird serverseitig nie gesendet). */
export interface Repository {
  id: number;
  projectId: number;
  fullName: string;
  cloneUrl: string;
  /** Transport: ssh (Deploy Key) oder https (PAT). */
  protocol: "ssh" | "https";
  /** Erkannter Git-Host: github, gitlab, bitbucket, gitea, … oder unknown. */
  provider: string;
  /** Nutzername des PATs (kleingeschrieben) — null ohne PAT. */
  tokenUser: string | null;
  defaultBranch: string;
  localPath: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Ergebnis des Verbindungstests vor dem Speichern. */
export interface RepoTestResult {
  ok: boolean;
  provider: string;
  message: string;
  /** Beim PAT ermittelter Nutzername; null ohne Token. */
  tokenUser?: string | null;
  /** Beim SSH-Test ermittelter Nutzername (ssh -T); null ohne Key-Test. */
  sshUser?: string | null;
}

/** Repo-Statistiken, wie sie der Repo-Sync gespeichert hat. */
export interface RepoStats {
  commits: number | null;
  pullRequests: number | null;
  issues: number | null;
  branches: number | null;
  fetchedAt: string;
}

/** Repo-Einstellungen anpassen (PAT / Branch) — jederzeit möglich. */
export function useUpdateRepo(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      repoId,
      token,
      defaultBranch,
    }: {
      repoId: number;
      token?: string | null;
      defaultBranch?: string;
    }) =>
      sendJson<Repository>(
        `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}`,
        "PATCH",
        { token, defaultBranch },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects", slug] });
    },
  });
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

/** Request mit JSON-Body; wirft mit der Fehlermeldung des Servers. */
export async function sendJson<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => fetchJson<Project[]>("/api/projects"),
  });
}

export function useProject(slugOrId: string) {
  return useQuery({
    queryKey: ["projects", slugOrId],
    queryFn: () => fetchJson<ProjectDetail>(`/api/projects/${encodeURIComponent(slugOrId)}`),
    enabled: slugOrId.length > 0,
  });
}

/** SSH-Public-Key eines Projekts (Lazy-Generierung serverseitig). */
export function useProjectKeys(slug: string) {
  return useQuery({
    queryKey: ["projects", slug, "keys"],
    queryFn: () =>
      fetchJson<{ publicKey: string }>(`/api/projects/${encodeURIComponent(slug)}/keys`),
    enabled: slug.length > 0,
  });
}

/** Ein Sample des Metrics-Workers. */
export interface MetricsSample {
  t: number;
  cpuPercent: number | null;
  /** CPU-% des eigenen Prozesses (Delta pro Sample-Intervall) */
  processCpuPercent: number | null;
  processCpuSeconds: number | null;
  processRssBytes: number;
  heapUsedBytes: number;
  threads: number | null;
  memTotalBytes: number;
  memUsedBytes: number;
  memAvailableBytes: number;
  loadAvg: [number, number, number] | null;
}

/** System-Info: Tools, Projekt-Statistiken, Runtime-Ressourcen. */
export interface SystemInfo {
  status: string;
  timestamp: string;
  tools: {
    git: { installed: boolean; version: string | null };
    ssh: { installed: boolean; version: string | null };
    sshKeygen: { installed: boolean; version: string | null };
  };
  projects: { projectCount: number; repoCount: number } | null;
  tasks: { status: string }[] | null;
  /** Genutzte SQLite-Datenbank. */
  database: {
    path: string;
    exists: boolean;
    sizeBytes: number | null;
    /** Im Dev-Modus (Temp-Datei pro Prozess). */
    dev: boolean;
    /** Explizit via DATABASE_PATH gesetzt. */
    explicit: boolean;
  };
  /** Aktive Umgebungsvariablen; Secrets nur mit Name + gesetzt. */
  env: { name: string; value: string | null; secret: boolean }[];
  runtime: {
    bunVersion: string;
    nodeVersion: string;
    platform: string;
    startedAt: number;
    arch: string;
    uptimeSeconds: number;
    pid: number;
  };
  resources: {
    process: {
      rssBytes: number;
      heapUsedBytes: number;
      heapTotalBytes: number;
      /** CPU-Auslastung dieses Prozesses in % (alle Kerne als Basis) */
      cpuPercent: number | null;
      threads: number | null;
    };
    system: {
      cpuPercent: number | null;
      memoryTotalBytes: number;
      memoryUsedBytes: number;
      memoryAvailableBytes: number;
      loadAvg: [number, number, number] | null;
      cpuCount: number | null;
    } | null;
  };
  /** Gemergte Historie: kompattierte DB-Aggregte + Live-Messungen. */
  history: MetricsSample[];
}

export function useSystemInfo() {
  return useQuery({
    queryKey: ["system"],
    queryFn: () => fetchJson<SystemInfo>("/api/system"),
    refetchInterval: 5000,
  });
}
export interface WorkerInfo {
  id: string;
  name: string;
  script: string;
  threadId: number;
  abortable: boolean;
  restartable: boolean;
  status: "running" | "aborting" | "exited" | "failed" | "aborted";
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
}

export interface WorkerLogLine {
  seq: number;
  stream: "stdout" | "stderr";
  text: string;
}

/** Laufende und neu startbare Worker. */
export function useWorkers() {
  return useQuery({
    queryKey: ["workers"],
    queryFn: () => fetchJson<WorkerInfo[]>("/api/workers"),
    refetchInterval: 1000,
  });
}

/** Livelogs eines Workers: sekündlich nur die neuen Zeilen nachladen. */
export function useWorkerLogs(id: string) {
  const queryClient = useQueryClient();
  const queryKey = ["workers", "logs", id];
  const { data, error } = useQuery({
    queryKey,
    queryFn: async () => {
      const previous = queryClient.getQueryData<{ worker: WorkerInfo; lines: WorkerLogLine[] }>(
        queryKey,
      );
      const after = previous?.lines.at(-1)?.seq ?? 0;
      const next = await fetchJson<{ worker: WorkerInfo; lines: WorkerLogLine[] }>(
        `/api/workers/${id}/logs?after=${after}`,
      );
      return {
        worker: next.worker,
        lines: [...(previous?.lines ?? []), ...next.lines].slice(-2000),
      };
    },
    refetchInterval: 1000,
    gcTime: 0,
  });
  return { worker: data?.worker, lines: data?.lines ?? [], error };
}

export function useAbortWorker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => sendJson<{ aborted: boolean }>(`/api/workers/${id}/abort`, "POST"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["workers"] }),
  });
}

export function useRestartWorker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => sendJson<WorkerInfo>(`/api/workers/${id}/restart`, "POST"),
    // Nur die Liste neu laden und nicht darauf warten: die Logs des alten
    // Workers gibt es nicht mehr, ihr 404 würde den Neustart aufhalten.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["workers"], exact: true });
    },
  });
}

/** Server neu starten und warten, bis der neue Prozess antwortet. */
export function useRestartServer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (startedAt: number) => {
      const res = await fetch("/api/system/restart", {
        method: "POST",
        headers: { "x-grasp-action": "restart" },
      });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      for (let i = 0; i < 60; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        // Fehler sind normal, solange der Server noch nicht lauscht.
        const next = await fetchJson<SystemInfo>("/api/system").catch(() => null);
        if (next && next.runtime.startedAt !== startedAt) return;
      }
      throw new Error("Timeout");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });
}

/** Gespeicherter Stand des Repo-Syncs; null, solange noch keiner lief. */
export interface RepoSnapshot {
  stats: RepoStats | null;
  labels: { name: string; color: string | null; description: string | null }[] | null;
  syncedAt: number;
}

const repoKey = (slug: string, repoId: number) => ["projects", slug, "repos", repoId];

export function useRepoSnapshot(slug: string, repoId: number, enabled: boolean) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "snapshot"],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/snapshot`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return (await res.json()) as RepoSnapshot;
    },
    enabled,
    // Neue Repos gleicht der Worker innerhalb einer Minute ab.
    refetchInterval: (query) => (query.state.data ? 60_000 : 5000),
  });
}

/** Ein Repo sofort abgleichen. */
export function useSyncRepo(slug: string, repoId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      sendJson<RepoSnapshot>(
        `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/sync`,
        "POST",
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: [...repoKey(slug, repoId), "files"] });
    },
    onSuccess: (snapshot) => {
      queryClient.setQueryData([...repoKey(slug, repoId), "snapshot"], snapshot);
    },
  });
}

export interface Agent {
  id: number;
  key: string;
  name: string;
  projectId: number | null;
  role: string;
  responsibilities: string;
  prompt: string;
}

const agentsUrl = (projectId?: number) =>
  projectId ? `/api/projects/${projectId}/agents` : "/api/agents";

export function useAgents(projectId?: number) {
  return useQuery({
    queryKey: ["agents", projectId ?? "global"],
    queryFn: () => fetchJson<Agent[]>(agentsUrl(projectId)),
  });
}

export function useCreateAgent(projectId?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; slug: string; role: string; responsibilities: string }) =>
      sendJson<Agent>(agentsUrl(projectId), "POST", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useDeleteAgent(projectId?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => sendJson(`${agentsUrl(projectId)}/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

/** Globale Agenten mit ihrem Aktivierungsstand im Projekt. */
export function useGlobalAgents(projectId: number) {
  return useQuery({
    queryKey: ["agents", "activation", projectId],
    queryFn: () => fetchJson<(Agent & { active: boolean })[]>(`/api/projects/${projectId}/agents/global`),
  });
}

export function useSetAgentActive(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, active }: { agentId: number; active: boolean }) =>
      sendJson(`/api/projects/${projectId}/agents/global/${agentId}`, active ? "PUT" : "DELETE"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useUpdateAgent(projectId?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: Pick<Agent, "id" | "name" | "role" | "responsibilities" | "prompt">) =>
      sendJson<Agent>(`${agentsUrl(projectId)}/${id}`, "PATCH", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export interface FileTree {
  index: {
    commit: string | null;
    branch: string | null;
    fileCount: number;
    indexedAt: number | null;
    error: string | null;
  } | null;
  entries: { name: string; path: string; directory: boolean }[];
}

export function useDirectory(slug: string, repoId: number, dir: string) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "files", dir],
    queryFn: () =>
      fetchJson<FileTree>(
        `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/files?dir=${encodeURIComponent(dir)}`,
      ),
  });
}

export interface Workflow {
  enabled: boolean;
  rules: WorkflowRule[];
}

const workflowUrl = (slug: string, repoId: number) =>
  `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/workflow`;

export function useWorkflow(slug: string, repoId: number) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "workflow"],
    queryFn: () => fetchJson<Workflow>(workflowUrl(slug, repoId)),
  });
}

export function useSaveWorkflow(slug: string, repoId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (workflow: Workflow) =>
      sendJson<Workflow>(workflowUrl(slug, repoId), "PUT", workflow),
    onSuccess: (workflow) => {
      queryClient.setQueryData([...repoKey(slug, repoId), "workflow"], workflow);
    },
  });
}

export interface Task {
  id: number;
  title: string;
  status: string;
  agentId: number | null;
  issueNumber: number | null;
}

export function useRepoTasks(slug: string, repoId: number) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "tasks"],
    queryFn: () =>
      fetchJson<Task[]>(`/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/tasks`),
    refetchInterval: 10_000,
  });
}

export function useRepoIssues(slug: string, repoId: number) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "issues"],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/issues`);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return (await res.json()) as RepoIssue[];
    },
    // Fragt live beim Provider an: nicht bei jedem Öffnen (Rate-Limit).
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export interface ProjectGroup {
  id: number;
  name: string;
  members: string[];
}

const groupsUrl = (slug: string) => `/api/projects/${encodeURIComponent(slug)}/groups`;

export function useProjectGroups(slug: string) {
  return useQuery({
    queryKey: ["projects", slug, "groups"],
    queryFn: () => fetchJson<ProjectGroup[]>(groupsUrl(slug)),
  });
}

/** Ohne `id` anlegen, sonst ändern. */
export function useSaveGroup(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: number; name: string; members: string[] }) =>
      sendJson<ProjectGroup>(id ? `${groupsUrl(slug)}/${id}` : groupsUrl(slug), id ? "PATCH" : "POST", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects", slug, "groups"] }),
  });
}

export function useDeleteGroup(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => sendJson(`${groupsUrl(slug)}/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects", slug, "groups"] }),
  });
}

export interface FileContent {
  commit: string;
  size: number;
  content: string | null;
  binary: boolean;
}

export function useFileContent(slug: string, repoId: number, path: string) {
  return useQuery({
    queryKey: [...repoKey(slug, repoId), "files", "content", path],
    queryFn: async () => {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/files/content?path=${encodeURIComponent(path)}`,
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `${res.status} ${res.statusText}`);
      return data as FileContent;
    },
    retry: false,
  });
}
