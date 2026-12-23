import { Elysia, t } from "elysia";
import { abortWorker, getWorkerLogs, listWorkers, restartWorker } from "../workers/manager";

/** Worker auflisten, Logs lesen, Abbruch erzwingen, neu starten. */
export default new Elysia({ prefix: "/api/workers" })
  .get("/", () => listWorkers().filter(
    (w) => w.restartable || w.status === "running" || w.status === "aborting",
  ))
  .get(
    "/:workerId/logs",
    ({ params, query, status }) =>
      getWorkerLogs(params.workerId, query.after) ??
      status(404, { error: "Worker not found" }),
    { query: t.Object({ after: t.Optional(t.Numeric({ minimum: 0 })) }) },
  )
  .post("/:workerId/abort", ({ params, status }) =>
    abortWorker(params.workerId)
      ? { aborted: true }
      : status(409, { error: "Worker cannot be aborted" }),
  )
  .post(
    "/:workerId/restart",
    ({ params, status }) =>
      restartWorker(params.workerId) ?? status(409, { error: "Worker cannot be restarted" }),
  );
