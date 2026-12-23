import { Elysia } from "elysia";
import { getDataSource } from "../db";
import { Project, Repository, Task } from "../db/entities";
import { getLatestSample, getMergedHistory } from "../metrics";
import { getCpuCount } from "../system";
import { getDbInfo } from "../db";
import { canRestart, scheduleRestart } from "../restart";

/**
 * System-Info-Endpoint: prüft benötigte Tools, liefert Projekt- und
 * Runtime-Statistiken (CPU/RAM des eigenen Prozesses + Gesamtsystem),
 * die genutzte Datenbank und die aktiven Umgebungsvariablen.
 */
export default new Elysia({ prefix: "/api" })
  .post("/system/restart", ({ request, status }) => {
    // Der eigene Header erzwingt bei fremden Origins einen CORS-Preflight,
    // den wir nicht beantworten: andere Websites können nicht neu starten.
    if (request.headers.get("x-grasp-action") !== "restart") {
      return status(403, { error: "Missing restart header" });
    }
    if (!canRestart) return status(501, { error: "Restart is not supported on this platform" });
    scheduleRestart();
    return { restarting: true };
  })
  .get("/system", async () => {
    // ---- Tools prüfen (welche Version?, installiert?) ----
    const tools = await checkTools();

    // ---- Projekt-Statistiken ----
    let projectStats = null;
    let taskStats = null;
    try {
      const ds = await getDataSource();
      const projectCount = await ds.getRepository(Project).count();
      const repoCount = await ds.getRepository(Repository).count();
      taskStats = await ds.getRepository(Task)
        .createQueryBuilder("task")
        .select("task.status", "status")
        .groupBy("task.status")
        .getRawMany();
      projectStats = { projectCount, repoCount };
    } catch {
      // DB noch nicht initialisiert — Statistiken bleiben null.
    }

    // ---- Runtime / Ressourcen ----
    // Aktuelle Werte kommen aus dem Metrics-Worker (permanent erfasst),
    // nicht mehr aus One-Shot-Samples.
    const mem = process.memoryUsage();
    const latest = getLatestSample();

    return {
      status: "ok",
      timestamp: new Date().toISOString(),
      tools,
      projects: projectStats,
      tasks: taskStats,
      // ---- Datenbank + Umgebungsvariablen ----
      database: getDbInfo(),
      env: getEnvInfo(),
      runtime: {
        // Bun.version ist die echte Runtime-Version; process.version
        // gibt die kompatible Node-Version aus (Node-Compatibility).
        bunVersion: Bun.version,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeSeconds: Math.floor(process.uptime()),
        pid: process.pid,
        // ändert sich nur bei einem echten Neustart, nicht bei Hot Reload
        startedAt: Math.round(performance.timeOrigin),
      },
      resources: {
        // Dieser Prozess:
        process: {
          rssBytes: mem.rss,
          heapUsedBytes: mem.heapUsed,
          heapTotalBytes: mem.heapTotal,
          // CPU-Auslastung in % (relativ zu ALLEN Kernen), aus dem
          // letzten Worker-Sample — die kumulierte CPU-Zeit allein
          // sagt nichts.
          cpuPercent: latest?.processCpuPercent ?? null,
          threads: latest?.threads ?? null,
        },
        // Gesamtsystem (aus dem Worker):
        system: latest
          ? {
              cpuPercent: latest.cpuPercent,
              memoryTotalBytes: latest.memTotalBytes,
              memoryUsedBytes: latest.memUsedBytes,
              memoryAvailableBytes: latest.memAvailableBytes,
              loadAvg: latest.loadAvg,
              cpuCount: getCpuCount(),
            }
          : null,
      },
      // Historie: gemergte Zeitreihe — bis zum letzten DB-Eintrag
      // kompattierte Aggregte, danach Live-Messungen (lückenlos,
      // ohne Doppelungen).
      history: await getMergedHistory(),
    };
  });

/**
 * Verfügbare Tools prüfen: `git` und `ssh-keygen` (beide werden vom
 * Orchestrator bzw. für Projekt-Keys gebraucht). ssh-keygen kennt kein
 * Versions-Flag — installiert gilt, wenn der Aufruf mit Exit-Code 0
 * oder der erwarteten Usage-Ausgabe (Exit 1) endet.
 */
async function checkTools() {
  const check = async (cmd: string, args: string[]) => {
    try {
      const result = await Bun.$`${cmd} ${args}`.quiet().nothrow();
      const output = (result.stdout.toString() + result.stderr.toString()).trim();
      const lower = output.toLowerCase();
      return {
        // Ein nicht installiertes Tool liefert im Shell-Aufruf einen
        // ENOENT-Fehler, den Bun.$ nach nothrow() als exitCode != 0 meldet.
        // ssh-keygen hat kein Versions-Flag; "usage:"-Ausgabe bedeutet,
        // das Tool existiert (nur der Parameter fehlte).
        installed: result.exitCode === 0 || lower.includes("usage:"),
        version: result.exitCode === 0 ? (output.split("\n")[0] ?? "").trim() : null,
      };
    } catch {
      return { installed: false, version: null };
    }
  };
  // ssh meldet seine Version auf stderr — das check() kombiniert stdout+stderr.
  const [git, ssh, sshKeygen] = await Promise.all([
    check("git", ["--version"]),
    check("ssh", ["-V"]),
    check("ssh-keygen", ["-V"]),
  ]);
  return { git, ssh, sshKeygen };
}

/**
 * Umgebungsvariablen des Prozesses, die für den Betrieb relevant sind.
 * Secrets (TOKEN, PAT, KEY, SECRET, PASSWORD, CREDENTIAL) werden NIE im
 * Wert ausgegeben — nur der Name und ob sie gesetzt sind. Reine Pfad-/
 * Konfig-Variablen (PATH, MANPATH, …) sind keine Secrets.
 */
const SECRET_PATTERN = /(^|_)(api_?key|access_?token|auth_?token|token|pat|key|secret|password|credential)$/i;

/** Env-Variablen, die nie ausgegeben werden (Tooling-Interne). */
const HIDDEN_ENV = /^(CLAUDE_CODE|SNAP|NoDefault|XDG|GEMINI|SONAR|MANPATH|PATH)/;

function getEnvInfo(): { name: string; value: string | null; secret: boolean }[] {
  const names = [
    "NODE_ENV",
    "PORT",
    "DATABASE_PATH",
    "HOSTNAME",
    "HOME",
    "PWD",
    "LANG",
    "TERM",
    "USER",
    "SHELL",
    "CI",
  ];
  const info = names.map((name) => {
    const value = process.env[name];
    const secret = SECRET_PATTERN.test(name);
    // Secrets: Wert nie ausgeben, nur gesetzt/nicht gesetzt.
    return { name, value: secret ? null : value ?? null, secret };
  });
  // Zusätzlich alle weiteren Env-Variablen mit Secret-Muster (Namen + gesetzt?)
  for (const name of Object.keys(process.env)) {
    if (SECRET_PATTERN.test(name) && !names.includes(name) && !HIDDEN_ENV.test(name)) {
      info.push({ name, value: null, secret: true });
    }
  }
  return info;
}