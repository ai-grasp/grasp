/**
 * Server-Neustart durch `execve`: der Prozess ersetzt sich selbst. PID,
 * Terminal (Strg+C), Env und Startargumente bleiben, Threads und Timer
 * verschwinden. Unter Windows gibt es `execve` nicht.
 */
import { flushAll } from "./metrics";

export const canRestart = typeof process.execve === "function" && process.platform !== "win32";

/** Antwortet erst der Aufrufer, neu gestartet wird kurz danach. */
export function scheduleRestart(): void {
  setTimeout(async () => {
    // Auch das laufende 15-Minuten-Fenster sichern.
    await flushAll();
    // Im Binary ist argv[1] der eingebettete Einstiegspunkt.
    const compiled = import.meta.dir.startsWith("/$bunfs");
    console.log("🔁 Grasp startet neu …");
    process.execve!(
      process.execPath,
      [process.execPath, ...process.execArgv, ...process.argv.slice(compiled ? 2 : 1)],
      process.env as Record<string, string>,
    );
  }, 200);
}
