import { join, resolve } from "node:path";
import { DataSource } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy.js";
import { createBunSqliteDriver } from "./bun-sqlite-driver";
import { Agent, MetricSample, Project, RepoSnapshot, Repository, Task } from "./entities";

/**
 * SQLite-Datei:
 * - DATABASE_PATH gesetzt → diese Datei (Prod/Explicit); relativ → relativ
 *   zum cwd des Prozesses aufgelöst.
 * - NODE_ENV === "development" (oder --hot/--watch) → temporäre, eigene
 *   Datei pro Prozess (dev greift nie in Prod-Daten).
 * - sonst → grasp.db im cwd (Default).
 */
const isDev =
  process.env.NODE_ENV === "development" ||
  process.execArgv.some((flag) => flag === "--hot" || flag === "--watch");

const DB_PATH = resolve(
  process.env.DATABASE_PATH ??
    (isDev
      ? join("/tmp", `grasp-dev-${process.pid}.sqlite`)
      : join(process.cwd(), "grasp.db"))
);

/**
 * Info über die aktuell genutzte Datenbank — für die System-Seite.
 */
export function getDbInfo(): {
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  dev: boolean;
  explicit: boolean;
} {
  let sizeBytes: number | null = null;
  let exists = false;
  try {
    const stat = Bun.file(DB_PATH).size;
    exists = stat > 0;
    sizeBytes = stat;
  } catch {
    // Datei existiert noch nicht (erst bei erstem Schreiben).
  }
  return {
    path: DB_PATH,
    exists,
    sizeBytes,
    dev: isDev,
    explicit: Boolean(process.env.DATABASE_PATH),
  };
}

const options = {
  type: "better-sqlite3" as const,
  database: DB_PATH,
  entities: [Agent, Project, Repository, Task, MetricSample, RepoSnapshot],
  synchronize: true, // Single-Process: Schema aus Entities ableiten
  enableWAL: true,
  logging: process.env.NODE_ENV !== "production" ? (["error", "warn"] as const) : (["error"] as const),
};

// Der DataSource-Konstruktor baut über die DriverFactory einen
// BetterSqlite3Driver und würde dabei `better-sqlite3` requiren (nicht
// installiert — wir nutzen bun:sqlite). Deshalb wird die DataSource via
// Object.create ohne Konstruktor erzeugt; alle Felder, die der Konstruktor
// setzt, werden manuell befüllt.
export const dataSource: DataSource = Object.create(DataSource.prototype) as DataSource;
{
  const d = dataSource as any;
  // InstanceChecker prüft `obj["@instanceof"] === Symbol.for("DataSource")`
  // — der Marker wird im Konstruktor gesetzt, hier manuell nachholen.
  d["@instanceof"] = Symbol.for("DataSource");
  d.isInitialized = false;
  d.isInitializing = false;
  d.logger = {
    logQuery: () => {},
    logQueryError: () => {},
    logQuerySlow: () => {},
    logSchemaBuild: () => {},
    logMigration: () => {},
    log: () => {},
  };
  d.namingStrategy = new DefaultNamingStrategy();
  d.metadataTableName = "typeorm_metadata";
  d.queryResultCache = undefined;
  d.relationLoader = undefined;
  d.relationIdLoader = undefined;
  d.subscribers = [];
  d.migrations = [];
  d.entityMetadatas = [];
  d.entityMetadatasMap = new Map();
  d.options = options;
  d.driver = createBunSqliteDriver(dataSource);
  d.manager = dataSource.createEntityManager();
}

let initPromise: Promise<DataSource> | undefined;

export function getDataSource(): Promise<DataSource> {
  if (!initPromise) {
    initPromise = dataSource.initialize().catch((err) => {
      // Fehlgeschlagene Initiierung nicht cachen — sonst hängt die API
      // für den Prozess-Dauer an 503, obwohl der Fehler transient war.
      initPromise = undefined;
      throw err;
    });
  }
  return initPromise;
}