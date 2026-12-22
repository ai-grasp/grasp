import { Elysia, t } from "elysia";

export default new Elysia({ prefix: "/api" })
  .get("/health", () => ({
    status: "ok",
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  }))