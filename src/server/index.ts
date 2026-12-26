/**
 * Grasp — Elysia backend.
 *
 * Development (`bun --hot src/server/index.ts`):
 *   The frontend (src/client/index.html) is imported as an HTML bundle and
 *   served via Bun.serve's `routes` (passed through Elysia's `serve` config).
 *   Bun's fullstack dev server bundles it on demand and hot-reloads changed
 *   React/TSX/CSS files via HMR — no separate build step.
 *
 * Production (`bun run build`):
 *   The same HTML import is bundled by `bun build --compile --aot`: Bun
 *   replaces the HTML import with a manifest of pre-built assets that are
 *   embedded into the standalone executable and served by Bun.serve with
 *   correct MIME types and cache headers.
 *
 * Note on CORS: @elysiajs/cors registers OPTIONS routes for preflight,
 * which collide with Bun.serve's native `routes` handling (Elysia skips
 * static-route extraction when request hooks exist, and the colliding
 * OPTIONS "/" route shadows the HTML route). Since the frontend is served
 * same-origin, CORS headers are added manually — no request hooks needed.
 */
import { Elysia } from "elysia";
import agents from "./routes/agents.ts";
import health from "./routes/health.ts";
import repos from "./routes/repos.ts";
import system from "./routes/system.ts";
import workers from "./routes/workers.ts";
import { listWorkers, startWorker } from "./workers/manager.ts";
import { startMetricsWorker } from "./metrics.ts";
import { startRepoSync } from "./repo-sync.ts";

// System-Metriken-Worker: erfasst CPU/RAM permanent in einem eigenen
// Thread (2s-Intervall).
startMetricsWorker();
// Statistiken und Labels der Repos regelmäßig abgleichen.
startRepoSync();

const isDevelopment = process.env.NODE_ENV !== "production";
// Default 3000 (dev + prod); der eigene Test-Dev-Server läuft per PORT-Env
// auf einem anderen Port (z.B. PORT=3400 bun --hot src/server/index.ts).
const port = Number(process.env.PORT ?? 3000);

// Beispiel-Worker zum Ausprobieren: nur in Dev mit GRASP_DEMO_WORKER=1.
if (
  isDevelopment &&
  process.env.GRASP_DEMO_WORKER === "1" &&
  !listWorkers().some((w) => w.name === "demo" && w.status === "running")
) {
  startWorker({ name: "demo", script: `${import.meta.dir}/workers/demo.ts` });
}

// The HTML import: in dev it's the source HTML (bundled on demand + HMR);
// in a compiled executable Bun replaces it with the pre-built manifest.
const indexHtml = (await import("../client/index.html")).default;

// SPA-Pfade für Deep-Links (gespiegelt zum TanStack-Router-Tree). Sie
// bekommen das HTML-Bundle; alles andere, was nicht hier oder unter /api
// liegt, ergibt einen echten 404.
// 1 Segment = Projekt-Slug; Slugs werden clientseitig validiert.
const SPA_PATHS = [
  "/about",
  "/agents",
  "/projects",
  "/projects/:slug",
  "/system",
  // "/" leitet clientseitig auf /projects.
  "/",
] as const;

// Pfade, die kein Router kennt: Der Splat liefert die clientseitige
// 404-Seite (mit Header). Unter /api liegt kein Client, deshalb antwortet
// der API-Splat mit JSON-404 (Elysias onError wird bei Bun-Splats nicht
// aufgerufen). Bun.serve matcht den spezifischeren Pfad vor dem Splat,
// echte /api-Routen laufen also unverändert über Elysia.
const apiNotFound = () =>
  new Response(JSON.stringify({ error: "Not Found" }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });
const notFoundRoutes: Record<string, typeof indexHtml | typeof apiNotFound> = {
  "/*": indexHtml,
  "/api/*": apiNotFound,
};

const app = new Elysia({
  // Bun.serve `routes`: the HTMLBundle is served with on-demand bundling
  // and HMR in dev, and from the embedded manifest in production.
  // (Must go through the `serve` config — Elysia's own router would
  // JSON-serialize the bundle.)
  serve: {
    routes: {
      "/": indexHtml,
      ...Object.fromEntries(SPA_PATHS.map((p) => [p, indexHtml])),
        ...notFoundRoutes,
    },
    ...(isDevelopment ? { development: { hmr: true, console: true } } : {}),
  },
})
  .use(health)
  .use(repos)
  .use(agents)
  .use(system)
  .use(workers)
  .onError(({ code, error, request }) => {
    if (code === "NOT_FOUND") return new Response("Not Found", { status: 404 });
    console.error(error);
    return new Response("Internal Server Error", { status: 500 });
  });

app.listen(port);

console.log(
  `🚀 Grasp (${isDevelopment ? "dev" : "prod"}) → http://localhost:${port}`,
);