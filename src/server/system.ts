/**
 * System-Metriken aus Linux /proc — ohne externe Abhängigkeiten.
 *
 * - `readProcStat()`: CPU-Zeit + Thread-Anzahl DES EIGENEN Prozesses
 *   (/proc/self/stat, /proc/self/statm).
 * - `readCpuStat()`: Gesamtsystem-CPU-Auslastung über zwei Samples mit
 *   Delta (/proc/stat) plus Load Average aus /proc/loadavg.
 * - `readSystemMemory()`: Gesamtspeicher aus /proc/meminfo.
 */
import { readFileSync } from "node:fs";

export interface ProcStat {
  /** kumulierte CPU-Zeit des Prozesses in Sekunden */
  cpuSeconds: number;
  /** Anzahl logischer Kerne (für % auf Gesamtsystem-Basis) */
  cpuCount: number;
  /** RSS in Bytes */
  rssBytes: number;
  threads: number;
}

const CLOCK_TICKS = 100; // user_hz auf Linux typischerweise 100

/** Anzahl logischer Kerne (aus /proc/cpuinfo, gecacht). */
let cpuCountCache: number | undefined;
export function getCpuCount(): number {
  if (cpuCountCache === undefined) {
    try {
      // "processor" kommt pro Kern genau einmal vor ( pro Kern-Block );
      // ^-Anker wird von Bun Regex nicht zuverläsig unterstützt.
      cpuCountCache =
        readFileSync("/proc/cpuinfo", "utf8").match(/processor/g)?.length ?? 1;
    } catch {
      cpuCountCache = 1;
    }
  }
  return cpuCountCache;
}

/** CPU-Zeit + RSS des eigenen Prozesses aus /proc/self/*. */
export function readProcStat(): ProcStat | null {
  try {
    const stat = readFileSync("/proc/self/stat", "utf8");
    // Komma in comm (Feld 2) kann Klammern enthalten — nach dem
    // letzten ")" aufteilen.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    // Feldindizes nach comm: state(0) ppid(1) ... utime(11) stime(12)
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const threads = Number(fields[17]);
    const statm = readFileSync("/proc/self/statm", "utf8").split(" ");
    const pageSize = Number(statm[0]);
    const rssPages = Number(statm[1]);
    return {
      cpuSeconds: (utime + stime) / CLOCK_TICKS,
      cpuCount: getCpuCount(),
      rssBytes: rssPages * pageSize,
      threads,
    };
  } catch {
    return null;
  }
}

export interface CpuStat {
  /** Gesamtsystem-CPU-Auslastung in % (0–100) über ein kurzes Delta-Sample */
  percent: number | null;
  loadAvg: [number, number, number] | null;
  cpuCount: number;
}

function readCpuSnapshot(): { idle: number; total: number } {
  const line = readFileSync("/proc/stat", "utf8").split("\n")[0] ?? "";
  const f = line.trim().split(/\s+/).slice(1).map(Number);
  // Felder: user nice system idle iowait irq softirq steal ...
  const idle = (f[3] ?? 0) + (f[4] ?? 0); // idle + iowait
  const total = f.reduce((a, b) => a + b, 0);
  return { idle, total };
}

/**
 * System-CPU-Auslastung: zwei Samples mit ~250 ms Abstand. Der
 * Aufrufer sollte die Funktion nicht in engem Intervall aufrufen.
 */
export async function readCpuStat(): Promise<CpuStat | null> {
  try {
    const a = readCpuSnapshot();
    await new Promise((r) => setTimeout(r, 250));
    const b = readCpuSnapshot();
    const dTotal = b.total - a.total;
    const dIdle = b.idle - a.idle;
    const percent = dTotal > 0 ? ((dTotal - dIdle) / dTotal) * 100 : null;

    const loadAvgRaw = readFileSync("/proc/loadavg", "utf8").trim().split(/\s+/);
    const loadAvg: [number, number, number] = [
      Number(loadAvgRaw[0]),
      Number(loadAvgRaw[1]),
      Number(loadAvgRaw[2]),
    ];
    const cpuCount = readFileSync("/proc/cpuinfo", "utf8").match(/processor/g)?.length ?? 0;
    return { percent, loadAvg, cpuCount };
  } catch {
    return null;
  }
}

export interface SystemMemory {
  total: number;
  used: number;
  available: number;
}

/** Gesamtspeicher aus /proc/meminfo (in Bytes). */
export function readSystemMemory(): SystemMemory {
  const meminfo = readFileSync("/proc/meminfo", "utf8");
  const kB = (label: string) => {
    const m = meminfo.match(new RegExp(`^${label}:\\s+(\\d+) kB`, "m"));
    return m ? Number(m[1]) * 1024 : 0;
  };
  const total = kB("MemTotal");
  const available = kB("MemAvailable");
  return { total, used: total - available, available };
}