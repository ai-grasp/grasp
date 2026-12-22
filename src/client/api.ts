import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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

/** Repo-Statistiken (live von der Provider-API). */
export interface RepoStats {
  commits: number | null;
  pullRequests: number | null;
  issues: number | null;
  branches: number | null;
  fetchedAt: string;
}

/** Stats eines Repos lazy laden (Expand in der UI). */
export function useRepoStats(slug: string, repoId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["projects", slug, "repos", repoId, "stats"],
    queryFn: () =>
      fetchJson<RepoStats>(
        `/api/projects/${encodeURIComponent(slug)}/repos/${repoId}/stats`,
      ),
    enabled: enabled && repoId > 0,
    staleTime: 5 * 60 * 1000,
  });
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