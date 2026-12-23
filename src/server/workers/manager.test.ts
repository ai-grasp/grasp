import { test, expect, afterAll } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abortWorker, getWorkerLogs, listWorkers, restartWorker, startWorker, stopWorker } from "./manager";

const dir = join(tmpdir(), `grasp-workers-${process.pid}`);
afterAll(() => rm(dir, { recursive: true, force: true }));

async function script(name: string, code: string) {
  const path = join(dir, name);
  await Bun.write(path, code);
  return path;
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(25);
  expect(check()).toBe(true);
}

const lines = (id: string) => getWorkerLogs(id)!.lines.map((l) => `${l.stream}:${l.text}`);
const status = (id: string) => listWorkers().find((w) => w.id === id)!.status;
test("sammelt stdout/stderr und meldet das Ende", async () => {
  const { id } = startWorker({
    name: "ok",
    script: await script("ok.ts", `console.log("eins"); console.error("zwei");`),
  });
  await waitFor(() => status(id) === "exited" && lines(id).length === 2);
  expect(lines(id).sort()).toEqual(["stderr:zwei", "stdout:eins"]);
  expect(getWorkerLogs(id, 2)!.lines).toEqual([]);
});

test("Exit-Code ungleich 0 ist 'failed'", async () => {
  const { id } = startWorker({ name: "fail", script: await script("fail.ts", "process.exit(3)") });
  await waitFor(() => status(id) === "failed");
});

test("Abbruch beendet auch eine Endlosschleife", async () => {
  const code = `console.log("los"); while (true) {}`;
  const { id } = startWorker({ name: "hang", script: await script("hang.ts", code) });
  await waitFor(() => lines(id).length === 1);

  expect(abortWorker(id)).toBe(true);
  expect(abortWorker(id)).toBe(false);
  await waitFor(() => status(id) === "aborted");
});

test("nicht gefangene Fehler landen im Log", async () => {
  const { id } = startWorker({
    name: "boom",
    script: await script("boom.ts", `throw new Error("boom")`),
  });
  await waitFor(() => status(id) === "failed");
  expect(lines(id).join("\n")).toContain("boom");
});

test("interne Worker: Nachrichten kommen an, Abbruch nur intern", async () => {
  const code = `import { parentPort } from "node:worker_threads"; parentPort!.postMessage("hallo"); setInterval(() => {}, 1000);`;
  const messages: unknown[] = [];
  const { id } = startWorker({
    name: "intern",
    script: await script("intern.ts", code),
    abortable: false,
    onMessage: (m) => messages.push(m),
  });
  await waitFor(() => messages.length === 1);
  expect(messages).toEqual(["hallo"]);
  expect(abortWorker(id)).toBe(false);
  expect(status(id)).toBe("running");
  expect(stopWorker(id)).toBe(true);
  await waitFor(() => status(id) === "aborted");
});

test("abgestürzter Worker bleibt und lässt sich neu starten", async () => {
  const path = await script("crash.ts", "process.exit(1)");
  const first = startWorker({ name: "neu", script: path, restartable: true });
  await waitFor(() => status(first.id) === "failed");

  await Bun.write(path, "setInterval(() => {}, 1000);");
  const second = restartWorker(first.id)!;
  expect(second.id).not.toBe(first.id);
  expect(listWorkers().filter((w) => w.name === "neu").map((w) => w.id)).toEqual([second.id]);
  expect(status(second.id)).toBe("running");
  stopWorker(second.id);
});

test("unbekannte ID", () => {
  expect(getWorkerLogs("gibt-es-nicht")).toBeNull();
  expect(abortWorker("gibt-es-nicht")).toBe(false);
});
