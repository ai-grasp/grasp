/**
 * Workerverwaltung auf Basis von Bun Workern: jeder Worker führt ein Script
 * in einem eigenen Thread aus. Ausgaben über console.* und
 * process.stdout/stderr landen in einem Ringpuffer pro Worker.
 *
 * Grenzen von Threads gegenüber Prozessen:
 * - Vom Script gestartete Kindprozesse überleben den Abbruch.
 * - Blockiert das Script in `Bun.spawnSync`, greift der Abbruch erst, wenn
 *   der Kindprozess endet (Status bis dahin "aborting").
 * - Ausgaben von Kindprozessen und `Bun.write(Bun.stdout, …)` gehen am
 *   Log vorbei auf die Server-Konsole.
 *
 * Worker werden bewusst nur serverseitig über `startWorker()` gestartet —
 * die HTTP-API kann auflisten, Logs lesen und abbrechen, aber nichts
 * starten.
 */
// node:worker_threads statt `new Worker()` aus dem Web-API: derselbe
// Bun Worker, liefert aber stdout/stderr als Streams.
import { Worker } from "node:worker_threads";
import type { Readable } from "node:stream";

export type WorkerStatus = "running" | "aborting" | "exited" | "failed" | "aborted";

export interface LogLine {
  /** fortlaufend je Worker; Cursor für das Nachladen */
  seq: number;
  stream: "stdout" | "stderr";
  text: string;
}

export interface WorkerInfo {
  id: string;
  name: string;
  script: string;
  threadId: number;
  status: WorkerStatus;
  /** false: interner Worker, den die API nicht abbrechen darf. */
  abortable: boolean;
  /** Kann neu gestartet werden und bleibt auch nach dem Ende in der Liste. */
  restartable: boolean;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
}

interface WorkerEntry {
  info: WorkerInfo;
  logs: LogLine[];
  nextSeq: number;
  thread: Worker;
  options: WorkerOptions;
}

export interface WorkerOptions {
  name: string;
  script: string;
  args?: string[];
  abortable?: boolean;
  /** Je Name gibt es dann nur einen Worker; ein neuer ersetzt den alten. */
  restartable?: boolean;
  /** Nachrichten, die der Worker per `postMessage` schickt; `reply` antwortet ihm. */
  onMessage?: (message: unknown, reply: (answer: unknown) => void) => void;
}

const MAX_LOG_LINES = 2000;
const MAX_LINE_LENGTH = 4000;
/** So viele beendete Worker bleiben für die Log-Einsicht erhalten. */
const MAX_FINISHED = 20;

// Auf globalThis, damit `bun --hot` laufende Worker nicht "vergisst".
const STATE_KEY = Symbol.for("grasp:workers");
const workers = ((globalThis as Record<PropertyKey, unknown>)[STATE_KEY] ??=
  new Map()) as Map<string, WorkerEntry>;

const isActive = (info: WorkerInfo) =>
  info.status === "running" || info.status === "aborting";

function appendLog(entry: WorkerEntry, stream: LogLine["stream"], text: string): void {
  entry.logs.push({ seq: entry.nextSeq++, stream, text: text.slice(0, MAX_LINE_LENGTH) });
  if (entry.logs.length > MAX_LOG_LINES) entry.logs.shift();
}

/** Zerlegt einen Ausgabestrom in Logzeilen; der Rückgabewert leert den Rest. */
function collect(entry: WorkerEntry, stream: LogLine["stream"], source: Readable): () => void {
  const decoder = new TextDecoder();
  let rest = "";
  const flush = () => {
    if (rest) appendLog(entry, stream, rest);
    rest = "";
  };
  source.on("data", (chunk: Uint8Array) => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) appendLog(entry, stream, line);
    // Ausgabe ohne Zeilenumbruch nicht unbegrenzt sammeln.
    if (rest.length > MAX_LINE_LENGTH) flush();
  });
  return flush;
}

function pruneFinished(): void {
  const finished = [...workers.values()]
    .filter((w) => !isActive(w.info) && !w.info.restartable)
    .sort((a, b) => (a.info.endedAt ?? 0) - (b.info.endedAt ?? 0));
  for (const w of finished.slice(0, -MAX_FINISHED)) workers.delete(w.info.id);
}

/**
 * Pfad eines Worker-Scripts aus diesem Ordner. Im kompilierten Binary liegt
 * es als eigener Einstiegspunkt (siehe `build` in package.json) relativ zu
 * src/server.
 */
export const workerScript = (file: string) =>
  import.meta.dir.startsWith("/$bunfs") ? `./workers/${file}` : `${import.meta.dir}/${file}`;

/** Script in einem eigenen Bun Worker (Thread) starten. */
export function startWorker(options: WorkerOptions): WorkerInfo {
  if (options.restartable) {
    for (const [id, { info }] of workers) {
      if (!info.restartable || info.name !== options.name) continue;
      stopWorker(id);
      workers.delete(id);
    }
  }
  const thread = new Worker(options.script, {
    argv: options.args,
    stdout: true,
    stderr: true,
  });
  const entry: WorkerEntry = {
    info: {
      id: crypto.randomUUID(),
      name: options.name,
      script: options.script,
      threadId: thread.threadId,
      status: "running",
      abortable: options.abortable ?? true,
      restartable: options.restartable ?? false,
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
    },
    logs: [],
    nextSeq: 1,
    thread,
    options,
  };
  workers.set(entry.info.id, entry);

  const flush = [collect(entry, "stdout", thread.stdout), collect(entry, "stderr", thread.stderr)];
  const { onMessage } = options;
  if (onMessage) {
    thread.on("message", (message) => onMessage(message, (answer) => thread.postMessage(answer)));
  }
  // Nicht gefangene Fehler des Scripts gehören ins Log.
  thread.on("error", (error: unknown) => {
    appendLog(entry, "stderr", error instanceof Error ? (error.stack ?? error.message) : String(error));
  });
  thread.on("exit", (exitCode) => {
    for (const f of flush) f();
    const { info } = entry;
    info.endedAt = Date.now();
    info.exitCode = exitCode;
    info.status = info.status === "aborting" ? "aborted" : exitCode === 0 ? "exited" : "failed";
    pruneFinished();
  });
  return { ...entry.info };
}

/** Alle bekannten Worker (laufende und zuletzt beendete), älteste zuerst. */
export function listWorkers(): WorkerInfo[] {
  return [...workers.values()].map((w) => ({ ...w.info }));
}

/** Logzeilen nach dem Cursor `after`; null, wenn es den Worker nicht gibt. */
export function getWorkerLogs(id: string, after = 0) {
  const entry = workers.get(id);
  if (!entry) return null;
  return { worker: { ...entry.info }, lines: entry.logs.filter((l) => l.seq > after) };
}

/** Thread hart beenden, auch interne Worker. false, wenn er nicht läuft. */
export function stopWorker(id: string): boolean {
  const entry = workers.get(id);
  if (!entry || entry.info.status !== "running") return false;
  entry.info.status = "aborting";
  void entry.thread.terminate();
  return true;
}

/** Abbruch durch den Benutzer: wie `stopWorker`, aber nur wenn erlaubt. */
export function abortWorker(id: string): boolean {
  return workers.get(id)?.info.abortable === true && stopWorker(id);
}

/**
 * Neu starten, egal ob der Worker läuft, hängt oder abgestürzt ist. null,
 * wenn es ihn nicht gibt oder er nicht neu startbar ist.
 */
export function restartWorker(id: string): WorkerInfo | null {
  const entry = workers.get(id);
  return entry?.info.restartable ? startWorker(entry.options) : null;
}
