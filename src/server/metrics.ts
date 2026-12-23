/**
 * Systemmetriken: CPU-/RAM-Auslastung und Prozess-Statistiken. Gemessen
 * wird im Bun Worker `workers/metrics-sampler.ts`; hier werden die Samples
 * gehalten und gespeichert.
 *
 * Zwei Ebenen:
 * - **Live-Ring** (nur im Speicher): die 2-s-Rohsamples. Sie landen nie
 *   in der Datenbank.
 * - **DB** (MetricSample): ein Aggregat je COMPACT_WINDOW_MS. Ist ein
 *   Fenster abgeschlossen, wird es aus dem Ring kompaktiert, geschrieben
 *   und entfernt; Aggregate älter als 90 Tage werden gelöscht.
 */
import { startWorker, workerScript } from "./workers/manager";
import { SAMPLE_INTERVAL_MS, type RawSample } from "./workers/metrics-sampler-config";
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

const WORKER_NAME = "Systemmetriken";
/** Ein Sample aus dem Worker in den Ring-Puffer übernehmen. */
function recordSample(raw: RawSample): void {
  const sample: MetricsSample = { ...raw, heapUsedBytes: process.memoryUsage().heapUsed };
  state.samples.push(sample);
  if (state.samples.length > MAX_SAMPLES) {
    state.samples.splice(0, state.samples.length - MAX_SAMPLES);
  }
  if (windowStart(sample.t) !== state.lastWindow) {
    state.lastWindow = windowStart(sample.t);
    void flushRing(sample.t);
  }
}

/**
 * Den Mess-Worker starten. `restartable` ersetzt einen bereits laufenden
 * (nach `bun --hot`), damit nie zwei parallel messen.
 */
export function startMetricsWorker(): void {
  void compactDb();
  startWorker({
    name: WORKER_NAME,
    script: workerScript("metrics-sampler.ts"),
    // Ein Abbruch würde die Überwachung bis zum Neustart abschalten.
    abortable: false,
    restartable: true,
    onMessage: (message) => recordSample(message as RawSample),
  });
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

/** Alles schreiben, auch das laufende Fenster (vor einem Server-Neustart). */
export const flushAll = () => flushRing(Date.now() + COMPACT_WINDOW_MS);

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
