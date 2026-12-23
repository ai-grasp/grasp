/**
 * Messung der Systemmetriken in einem eigenen Bun Worker. Er misst nur und
 * schickt jedes Sample an den Server; Ringpuffer und Datenbank liegen in
 * `../metrics.ts`.
 */
import { parentPort } from "node:worker_threads";
import {
  getCpuCount,
  readCpuSnapshot,
  readLoadAvg,
  readSystemMemory,
  readThreadCount,
} from "../system";
import { SAMPLE_INTERVAL_MS, type RawSample } from "./metrics-sampler-config";

/** Vorheriger CPU-Snapshot für die Delta-Berechnung. */
let prevSnapshot: { idle: number; total: number } | undefined;
/** Vorheriger Prozess-CPU-Snapshot (kumulierte Sekunden + Zeitstempel). */
let prevProcCpu: { cpuSeconds: number; t: number } | undefined;

function takeSample(): RawSample {
  // cpuUsage und RSS gelten für den ganzen Prozess, also alle Threads.
  const { user, system } = process.cpuUsage();
  const cpuSeconds = (user + system) / 1_000_000;
  const sysMem = readSystemMemory();

  // CPU-Delta zum vorherigen Snapshot:
  let cpuPercent: number | null = null;
  const snapshot = readCpuSnapshot();
  if (prevSnapshot) {
    const dTotal = snapshot.total - prevSnapshot.total;
    const dIdle = snapshot.idle - prevSnapshot.idle;
    cpuPercent = dTotal > 0 ? ((dTotal - dIdle) / dTotal) * 100 : null;
  }
  prevSnapshot = snapshot;

  // CPU-% des EIGENEN Prozesses auf GESAMTSYSTEM-BASIS: Delta der
  // kumulierten CPU-Zeit geteilt durch (Wandzeit × Kernanzahl). Bei
  // 10 Kernen und einem Kern Volllast ergibt das 10 % — die Linie ist
  // damit direkt mit der System-CPU-%-Linie vergleichbar.
  let processCpuPercent: number | null = null;
  const now = Date.now();
  if (prevProcCpu) {
    const dCpu = cpuSeconds - prevProcCpu.cpuSeconds;
    const dWall = (now - prevProcCpu.t) / 1000;
    if (dWall > 0) {
      processCpuPercent = (dCpu / (dWall * getCpuCount())) * 100;
    }
  }
  prevProcCpu = { cpuSeconds, t: now };

  return {
    t: now,
    cpuPercent,
    processCpuPercent,
    processCpuSeconds: cpuSeconds,
    processRssBytes: process.memoryUsage.rss(),
    threads: readThreadCount(),
    memTotalBytes: sysMem.total,
    memUsedBytes: sysMem.used,
    memAvailableBytes: sysMem.available,
    loadAvg: readLoadAvg(),
  };
}

const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

function tick(): void {
  try {
    const sample = takeSample();
    parentPort?.postMessage(sample);
    console.log(
      `CPU ${sample.cpuPercent?.toFixed(1) ?? "—"} % · ` +
        `RAM ${gib(sample.memUsedBytes)} / ${gib(sample.memTotalBytes)} GiB`,
    );
  } catch (error) {
    console.error("Messung fehlgeschlagen", error);
  }
}

// Sofort ein Erst-Sample (ohne CPU-%, da kein Vorwert), dann im Intervall.
tick();
setInterval(tick, SAMPLE_INTERVAL_MS);
