/**
 * System-Metriken-Worker: erfasst CPU-/RAM-Auslastung und Prozess-
 * Statistiken in regelmäßigen Abständen.
 *
 * Zwei Ebenen:
 * - **Live-Ring** (nur im Speicher): die 2-s-Rohsamples. Sie landen nie
 *   in der Datenbank.
 * - **DB** (MetricSample): ein Aggregat je COMPACT_WINDOW_MS. Ist ein
 *   Fenster abgeschlossen, wird es aus dem Ring kompaktiert, geschrieben
 *   und entfernt; Aggregate älter als 90 Tage werden gelöscht.
 */
import { readProcStat, readSystemMemory } from "./system";
import { readFileSync } from "node:fs";
import { getDataSource } from "./db";
import { MetricSample } from "./db/entities";

export interface MetricsSample {
  /** epoch-ms des Samples */
  t: number;
  /** CPU-Auslastung des Gesamtsystems in % (0–100) */
  cpuPercent: number | null;
  /**
   * CPU-Auslastung DES EIGENEN Prozesses in % (0–100) — Delta der
   * kumulierten CPU-Zeit (utime+stime) pro Sample-Intervall. Die
   * kumulierte Zeit allein sagt nichts; das Delta ist die Aussage.
   */
  processCpuPercent: number | null;
  /** CPU-Zeit des eigenen Prozesses in Sekunden (kumuliert, Rohwert) */
  processCpuSeconds: number | null;
  /** RSS des eigenen Prozesses in Bytes */
  processRssBytes: number;
  /** Heap-Used des eigenen Prozesses in Bytes */
  heapUsedBytes: number;
  /** Threads des eigenen Prozesses */
  threads: number | null;
  /** Speicher gesamt/belegt/verfügbar (Bytes) */
  memTotalBytes: number;
  memUsedBytes: number;
  memAvailableBytes: number;
  /** Load Average 1/5/15 min */
  loadAvg: [number, number, number] | null;
}

/** Messintervall in ms. */
const SAMPLE_INTERVAL_MS = 2000;
/** Kompaktierungs-Fenster: die DB hält genau einen Wert je Fenster. */
const COMPACT_WINDOW_MS = 15 * 60 * 1000;
const windowStart = (t: number) => Math.floor(t / COMPACT_WINDOW_MS) * COMPACT_WINDOW_MS;
/**
 * Obergrenze des Rings: 20 min. Reserve über das Fenster hinaus;
 * greift nur, wenn die DB länger nicht beschreibbar ist.
 */
const MAX_SAMPLES = (20 * 60 * 1000) / SAMPLE_INTERVAL_MS;
/** Aufbewahrung der Aggregate: 90 Tage. */
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

// Auf globalThis, damit `bun --hot` den noch nicht geschriebenen Ring
// beim Neuladen des Moduls nicht verwirft.
const STATE_KEY = Symbol.for("grasp:metrics-state");
const state = ((globalThis as Record<PropertyKey, unknown>)[STATE_KEY] ??= {
  samples: [] as MetricsSample[],
  lastWindow: windowStart(Date.now()),
}) as { samples: MetricsSample[]; lastWindow: number };
let timer: ReturnType<typeof setInterval> | undefined;

/** Vorheriger /proc/stat-Snapshot für CPU-Delta-Berechnung. */
let prevSnapshot: { idle: number; total: number } | undefined;
/** Vorheriger Prozess-CPU-Snapshot (kumulierte Sekunden + Zeitstempel). */
let prevProcCpu: { cpuSeconds: number; t: number } | undefined;

function readCpuSnapshot(): { idle: number; total: number } {
  const line = readFileSync("/proc/stat", "utf8").split("\n")[0] ?? "";
  const f = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (f[3] ?? 0) + (f[4] ?? 0);
  const total = f.reduce((a, b) => a + b, 0);
  return { idle, total };
}

function readLoadAvg(): [number, number, number] | null {
  try {
    const raw = readFileSync("/proc/loadavg", "utf8").trim().split(/\s+/);
    return [Number(raw[0]), Number(raw[1]), Number(raw[2])];
  } catch {
    return null;
  }
}

/** Ein Sample aufnehmen und in den Ring-Puffer schreiben. */
function takeSample(): MetricsSample {
  const mem = process.memoryUsage();
  const proc = readProcStat();
  const sysMem = readSystemMemory();

  // CPU-Delta zum vorherigen Snapshot:
  let cpuPercent: number | null = null;
  try {
    const now = readCpuSnapshot();
    if (prevSnapshot) {
      const dTotal = now.total - prevSnapshot.total;
      const dIdle = now.idle - prevSnapshot.idle;
      cpuPercent = dTotal > 0 ? ((dTotal - dIdle) / dTotal) * 100 : null;
    }
    prevSnapshot = now;
  } catch {
    // /proc/stat nicht lesbar — cpuPercent bleibt null.
  }

  // CPU-% des EIGENEN Prozesses auf GESAMTSYSTEM-BASIS: Delta der
  // kumulierten CPU-Zeit geteilt durch (Wandzeit × Kernanzahl). Bei
  // 10 Kernen und einem Kern Volllast ergibt das 10 % — die Linie ist
  // damit direkt mit der System-CPU-%-Linie vergleichbar.
  let processCpuPercent: number | null = null;
  const now = Date.now();
  if (proc && prevProcCpu) {
    const dCpu = proc.cpuSeconds - prevProcCpu.cpuSeconds;
    const dWall = (now - prevProcCpu.t) / 1000;
    if (dWall > 0) {
      processCpuPercent = (dCpu / (dWall * proc.cpuCount)) * 100;
    }
  }
  if (proc) prevProcCpu = { cpuSeconds: proc.cpuSeconds, t: now };

  return {
    t: now,
    cpuPercent,
    processCpuPercent,
    processCpuSeconds: proc?.cpuSeconds ?? null,
    processRssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    threads: proc?.threads ?? null,
    memTotalBytes: sysMem.total,
    memUsedBytes: sysMem.used,
    memAvailableBytes: sysMem.available,
    loadAvg: readLoadAvg(),
  };
}

/**
 * Worker starten: sofort ein Erst-Sample (ohne CPU-%, da kein
 * Vorwert), dann alle SAMPLE_INTERVAL_MS. Idempotent — mehrfaches
 * Aufrufen startet den Timer nicht erneut.
 *
 * Alle Timer-Handles liegen auf globalThis (als ARRAY): Bei `bun --hot`
 * ersetzt der Reload das Modul (neue Modul-Instanz, neues `timer`-Feld
 * = undefined), die ALLEN alten Intervalle laufen aber im Closure der
 * alten Module weiter. Ohne globalen Griff würde jeder Reload einen
 * ZUSÄTZLICHEN Worker-Timer starten → Bursts paralleler Samples
 * (beobachtet: ~19 Timer nach mehreren Reloads). Deshalb: ALLE alten
 * Handles stoppen, dann genau einen neuen setzen.
 */
const TIMERS_KEY = Symbol.for("grasp:metrics-timers");

export function startMetricsWorker(): void {
  const g = globalThis as Record<PropertyKey, unknown>;
  if (timer) return;
  // ALTE Timer (aus vorherigen Modul-Reloads) stoppen, damit nicht
  // Dutzende Worker parallel in die DB schreiben.
  const old = g[TIMERS_KEY] as ReturnType<typeof setInterval>[] | undefined;
  if (old?.length) {
    for (const t of old) clearInterval(t);
    g[TIMERS_KEY] = [];
  }
  void compactDb();
  const tick = () => {
    const sample = takeSample();
    state.samples.push(sample);
    if (state.samples.length > MAX_SAMPLES) {
      state.samples.splice(0, state.samples.length - MAX_SAMPLES);
    }
    if (windowStart(sample.t) !== state.lastWindow) {
      state.lastWindow = windowStart(sample.t);
      void flushRing(sample.t);
    }
  };
  tick();
  timer = setInterval(tick, SAMPLE_INTERVAL_MS);
  timer.unref?.(); // hält den Prozess nicht offen
  const timers = (g[TIMERS_KEY] as ReturnType<typeof setInterval>[]) ?? [];
  timers.push(timer);
  g[TIMERS_KEY] = timers;
}

/** Samples eines Fensters zusammenfassen: CPU gemittelt, Rest Maximum. */
function aggregateWindow(t: number, group: MetricsSample[]) {
  const avg = (values: (number | null)[]) => {
    const v = values.filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const max = (values: (number | null)[]) => {
    const v = values.filter((x): x is number => x !== null);
    return v.length ? Math.max(...v) : null;
  };
  return [
    String(t),
    avg(group.map((s) => s.cpuPercent)),
    avg(group.map((s) => s.processCpuPercent)),
    max(group.map((s) => s.processCpuSeconds)),
    max(group.map((s) => s.processRssBytes)),
    max(group.map((s) => s.heapUsedBytes)),
    max(group.map((s) => s.threads)),
    max(group.map((s) => s.memTotalBytes)),
    max(group.map((s) => s.memUsedBytes)),
    max(group.map((s) => s.memAvailableBytes)),
  ];
}

const COLUMNS = `t, cpuPercent, processCpuPercent, processCpuSeconds, processRssBytes,
  heapUsedBytes, threads, memTotalBytes, memUsedBytes, memAvailableBytes, loadAvg`;

/**
 * Alle abgeschlossenen Fenster aus dem Ring als Aggregate in die DB
 * schreiben und danach aus dem Ring entfernen. Das laufende Fenster bleibt
 * liegen. Schlägt das Schreiben fehl, bleibt alles für den nächsten Lauf.
 */
export async function flushRing(now = Date.now()): Promise<void> {
  const cutoff = windowStart(now);
  const windows = new Map<number, MetricsSample[]>();
  for (const s of state.samples) {
    if (s.t >= cutoff) continue;
    const group = windows.get(windowStart(s.t));
    if (group) group.push(s);
    else windows.set(windowStart(s.t), [s]);
  }
  if (windows.size === 0) return;

  try {
    const repo = (await getDataSource()).getRepository(MetricSample);
    const rows = [...windows].map(([t, group]) => aggregateWindow(t, group));
    const placeholders = rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '__agg__')");
    await repo.query(
      `INSERT INTO metric_sample (${COLUMNS}) VALUES ${placeholders.join(", ")}`,
      rows.flat(),
    );
    state.samples = state.samples.filter((s) => s.t >= cutoff);
    await repo.query(`DELETE FROM metric_sample WHERE CAST(t AS INTEGER) < ?`, [
      String(now - KEEP_MS),
    ]);
    await compactDb();
  } catch (error) {
    console.error("metrics: flush fehlgeschlagen", error);
  }
}

/**
 * Die DB auf das Fensterraster bringen: Fenster mit mehreren Zeilen oder
 * Zeilen abseits des Rasters (ältere Versionen, Neustarts) werden zu einer
 * Zeile am Fensterbeginn zusammengefasst. Mehrfach ausführbar.
 */
export async function compactDb(): Promise<void> {
  const bucket = `(CAST(t AS INTEGER) / ${COMPACT_WINDOW_MS})`;
  const offGrid = `SELECT ${bucket} FROM metric_sample GROUP BY ${bucket}
    HAVING COUNT(*) > 1 OR MIN(CAST(t AS INTEGER) % ${COMPACT_WINDOW_MS}) != 0`;
  try {
    const repo = (await getDataSource()).getRepository(MetricSample);
    const [{ maxId }] = await repo.query(`SELECT MAX(id) AS maxId FROM metric_sample`);
    if (maxId === null) return;
    await repo.query(
      `INSERT INTO metric_sample (${COLUMNS})
       SELECT ${bucket} * ${COMPACT_WINDOW_MS},
         AVG(cpuPercent), AVG(processCpuPercent), MAX(processCpuSeconds),
         MAX(processRssBytes), MAX(heapUsedBytes), MAX(threads),
         MAX(memTotalBytes), MAX(memUsedBytes), MAX(memAvailableBytes), '__agg__'
       FROM metric_sample
       WHERE ${bucket} IN (${offGrid})
       GROUP BY ${bucket}`,
    );
    // Nur die alten Zeilen (id <= maxId) der zusammengefassten Fenster.
    await repo.query(
      `DELETE FROM metric_sample WHERE id <= ? AND ${bucket} IN
         (SELECT ${bucket} FROM metric_sample WHERE id > ?)`,
      [maxId, maxId],
    );
  } catch (error) {
    console.error("metrics: DB nicht kompaktiert", error);
  }
}

/**
 * Alle Rohsamples im Live-Ring (älteste zuerst), höchstens seit dem
 * letzten Flush.
 */
export function getMetricsHistory(): MetricsSample[] {
  return [...state.samples];
}

/**
 * Samples aus der DB für das Diagramm (langfristig): alles zwischen
 * `fromMs` und jetzt, aufsteigend sortiert.
 */
export async function getDbHistory(fromMs: number): Promise<MetricsSample[]> {
  try {
    const ds = await getDataSource();
    const rows = await ds
      .getRepository(MetricSample)
      .createQueryBuilder("m")
      .where("CAST(m.t AS INTEGER) >= :from", { from: String(fromMs) })
      .orderBy("CAST(m.t AS INTEGER)", "ASC")
      .getRawMany();
    return rows
      // QueryBuilder mit Alias "m" prägt die Raw-Spalten mit "m_"-Prefix.
      .map((r) => ({
        t: Number(r.m_t),
        cpuPercent: r.m_cpuPercent === null ? null : Number(r.m_cpuPercent),
        processCpuPercent:
          r.m_processCpuPercent === null ? null : Number(r.m_processCpuPercent),
        processCpuSeconds:
          r.m_processCpuSeconds === null ? null : Number(r.m_processCpuSeconds),
        processRssBytes: Number(r.m_processRssBytes),
        heapUsedBytes: Number(r.m_heapUsedBytes),
        threads: r.m_threads === null ? null : Number(r.m_threads),
        memTotalBytes: Number(r.m_memTotalBytes),
        memUsedBytes: Number(r.m_memUsedBytes),
        memAvailableBytes: Number(r.m_memAvailableBytes),
        // '__agg__' ist der Kompaktierungs-Marker, kein Load-Average —
        // sonst wirft JSON.parse und die gesamte Historie fällt aus.
        loadAvg:
          r.m_loadAvg && r.m_loadAvg !== "__agg__" ? JSON.parse(r.m_loadAvg) : null,
      }));
  } catch {
    return [];
  }
}

/**
 * Zeitreihe für das Diagramm: aus der DB nur, was VOR dem ältesten
 * Rohsample des Live-Rings liegt, danach der Ring selbst. So überlappen
 * sich beide Quellen nie.
 */
export async function getMergedHistory(): Promise<MetricsSample[]> {
  const dbSamples = await getDbHistory(0);
  const liveSamples = getMetricsHistory();
  const firstLive = liveSamples[0]?.t ?? Infinity;
  return [...dbSamples.filter((s) => s.t < firstLive), ...liveSamples];
}

/** Letztes Sample (aktuelle Momentaufnahme). */
export function getLatestSample(): MetricsSample | null {
  return state.samples[state.samples.length - 1] ?? null;
}