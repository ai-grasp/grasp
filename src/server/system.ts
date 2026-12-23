/**
 * System-Metriken für Linux und macOS — ohne externe Abhängigkeiten.
 *
 * CPU und Load Average kommen plattformneutral aus `node:os`. Nur
 * Speicher und Thread-Anzahl brauchen je Betriebssystem eine eigene
 * Quelle (Linux: /proc, macOS: vm_stat bzw. ps).
 */
import { readFileSync } from "node:fs";
import { cpus, freemem, loadavg, totalmem } from "node:os";

/** Anzahl logischer Kerne. */
export function getCpuCount(): number {
  return cpus().length || 1;
}

/** Kumulierte Zeiten aller Kerne; zwei Snapshots ergeben die Auslastung. */
export function readCpuSnapshot(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

export function readLoadAvg(): [number, number, number] {
  return loadavg() as [number, number, number];
}

/** Thread-Anzahl des eigenen Prozesses; null, wenn nicht ermittelbar. */
export function readThreadCount(): number | null {
  try {
    if (process.platform === "darwin") {
      // `ps -M` gibt eine Kopfzeile und je Thread eine Zeile aus.
      const ps = Bun.spawnSync(["/bin/ps", "-M", "-p", String(process.pid)]);
      if (!ps.success) return null;
      return ps.stdout.toString().trim().split("\n").length - 1;
    }
    const status = readFileSync("/proc/self/status", "utf8");
    const match = status.match(/^Threads:\s+(\d+)/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

export interface SystemMemory {
  total: number;
  used: number;
  available: number;
}

/**
 * Belegter Speicher wie in der Aktivitätsanzeige: App-Speicher (anonym
 * ohne purgeable) + reserviert (wired) + komprimiert. `os.freemem()`
 * zählt auf macOS den Datei-Cache als belegt und taugt dafür nicht.
 */
export function parseVmStat(output: string, total: number): SystemMemory | null {
  const pageSize = Number(output.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (label: string) =>
    Number(output.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1]);
  const used =
    (pages("Anonymous pages") -
      pages("Pages purgeable") +
      pages("Pages wired down") +
      pages("Pages occupied by compressor")) *
    pageSize;
  if (!Number.isFinite(used)) return null;
  return { total, used, available: total - used };
}

export function parseMeminfo(meminfo: string): SystemMemory {
  const kB = (label: string) => {
    const m = meminfo.match(new RegExp(`^${label}:\\s+(\\d+) kB`, "m"));
    return m ? Number(m[1]) * 1024 : 0;
  };
  const total = kB("MemTotal");
  const available = kB("MemAvailable");
  return { total, used: total - available, available };
}

/** Gesamtspeicher des Systems (in Bytes). */
export function readSystemMemory(): SystemMemory {
  try {
    if (process.platform === "linux") {
      return parseMeminfo(readFileSync("/proc/meminfo", "utf8"));
    }
    if (process.platform === "darwin") {
      const vmStat = Bun.spawnSync(["/usr/bin/vm_stat"]);
      const memory = parseVmStat(vmStat.stdout.toString(), totalmem());
      if (memory) return memory;
    }
  } catch {
    // Quelle nicht lesbar — unten folgt der grobe Fallback.
  }
  const total = totalmem();
  const available = freemem();
  return { total, used: total - available, available };
}
