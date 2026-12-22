import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { BetterSqlite3Driver } from "typeorm/driver/better-sqlite3/BetterSqlite3Driver.js";
import type { BetterSqlite3DataSourceOptions } from "typeorm/driver/better-sqlite3/BetterSqlite3DataSourceOptions.js";

/**
 * TypeORMs BetterSqlite3-QueryRunner erwartet eine Connection mit
 * `prepare`, `pragma`, `exec`, `close` und Statements mit
 * `reader`, `all`, `run`, `get`, `finalize`. `bun:sqlite` bietet dieselbe
 * synchrone API — nur `pragma()` weicht ab (better-sqlite3: Call mit
 * String; bun:sqlite: `query()` / `exec()`). Diese Wrapper überbrücken
 * die Differenz.
 */

class BunStatement {
  readonly reader: boolean;
  #stmt: ReturnType<Database["prepare"]>;

  constructor(stmt: ReturnType<Database["prepare"]>) {
    this.#stmt = stmt;
    this.reader = stmt.reader;
  }

  all(...params: unknown[]): unknown[] {
    return this.#stmt.all(...(params as never[]));
  }

  get(...params: unknown[]): unknown {
    return this.#stmt.get(...(params as never[]));
  }

  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint } {
    const r = this.#stmt.run(...(params as never[]));
    return {
      changes: Number(r.changes),
      lastInsertRowid: Number(r.lastInsertRowid),
    };
  }

  finalize(): void {
    if (!this.#stmt.isFinalized) this.#stmt.finalize();
  }
}

class BunConnection {
  #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  prepare(sql: string): BunStatement {
    return new BunStatement(this.#db.prepare(sql));
  }

  /**
   * better-sqlite3-pragma-Semantik: `name = value` wird angewendet
   * (ohne Rückgabe), reines Pragma liefert ALLE Wertzeilen als Array
   * zurück (better-sqlite3: `db.pragma(x)` gibt bei Abfragen ein
   * Array zurück — TypeORMs loadPragmaRecords erwartet das).
   */
  pragma(str: string): unknown {
    if (str.includes("=")) {
      this.#db.exec(`PRAGMA ${str}`);
      return undefined;
    }
    return this.#db.query(`PRAGMA ${str}`).all();
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  close(): void {
    this.#db.close();
  }
}

/**
 * BunSQLiteDriver — TypeORM-Driver auf `bun:sqlite`-Basis.
 *
 * Erbt von `BetterSqlite3Driver` und überschreibt nur
 * `createDatabaseConnection()` bzw. `disconnect()`. Da der
 * Vater-Konstruktor `better-sqlite3` requiren würde (nicht installiert —
 * CLAUDE.md verbietet es), wird die Instanz via {@link createBunSqliteDriver}
 * ohne Vater-Konstruktor erzeugt.
 */
export class BunSQLiteDriver extends BetterSqlite3Driver {
  protected override async createDatabaseConnection(): Promise<BunConnection> {
    const { database, readonly = false, prepareDatabase } = this.options;
    if (database !== ":memory:" && database !== "") {
      await mkdir(dirname(database), { recursive: true });
    }
    const db = new Database(database, readonly ? { readonly: true } : undefined);
    if (typeof prepareDatabase === "function") {
      await prepareDatabase(db);
    }
    db.exec("PRAGMA foreign_keys = ON");
    if ((this.options as BetterSqlite3DataSourceOptions).enableWAL) {
      db.exec("PRAGMA journal_mode = WAL");
    }
    return new BunConnection(db);
  }

  public override async disconnect(): Promise<void> {
    this.queryRunner = undefined;
    (this.databaseConnection as BunConnection).close();
  }
}

/**
 * Erzeugt eine BunSQLiteDriver-Instanz OHNE den Vater-Konstruktor.
 * Alle Felder, die `AbstractSqliteDriver`- und `BetterSqlite3Driver`-
 * Konstruktoren füllen, werden hier gesetzt (1:1 aus
 * `AbstractSqliteDriver.js`-Konstruktor abgeleitet).
 */
export function createBunSqliteDriver(dataSource: any): BunSQLiteDriver {
  const driver = Object.create(BunSQLiteDriver.prototype) as BunSQLiteDriver;
  const d = driver as any;

  // AbstractSqliteDriver-Konstruktor (Feld für Feld):
  d.supportedIsolationLevels = ["READ UNCOMMITTED", "SERIALIZABLE", "SNAPSHOT"];
  d.isReplicated = false;
  d.treeSupport = true;
  d.transactionSupport = "nested";

  d.supportedDataTypes = [
    "int", "integer", "tinyint", "smallint", "mediumint", "bigint",
    "unsigned big int", "int2", "int8", "integer", "character", "varchar",
    "varying character", "nchar", "native character", "nvarchar", "text",
    "clob", "text", "blob", "real", "double", "double precision", "float",
    "real", "numeric", "decimal", "boolean", "date", "time", "datetime",
    "json", "jsonb",
  ];

  d.supportedUpsertTypes = ["on-conflict-do-update"];

  d.withLengthColumnTypes = [
    "character", "varchar", "varying character", "nchar", "native character",
    "nvarchar", "text", "blob", "clob",
  ];

  d.spatialTypes = [];

  d.withPrecisionColumnTypes = [
    "real", "double", "double precision", "float", "real", "numeric",
    "decimal", "date", "time", "datetime",
  ];

  d.withScaleColumnTypes = [
    "real", "double", "double precision", "float", "real", "numeric", "decimal",
  ];

  d.mappedDataTypes = {
    createDate: "datetime",
    createDateDefault: "datetime('now')",
    updateDate: "datetime",
    updateDateDefault: "datetime('now')",
    deleteDate: "datetime",
    deleteDateNullable: true,
    version: "integer",
    treeLevel: "integer",
    migrationId: "integer",
    migrationName: "varchar",
    migrationTimestamp: "bigint",
    cacheId: "int",
    cacheIdentifier: "varchar",
    cacheTime: "bigint",
    cacheDuration: "int",
    cacheQuery: "text",
    cacheResult: "text",
    metadataType: "varchar",
    metadataDatabase: "varchar",
    metadataSchema: "varchar",
    metadataTable: "varchar",
    metadataName: "varchar",
    metadataValue: "text",
  };

  d.cteCapabilities = { enabled: true, requiresRecursiveHint: true };
  d.attachedDatabases = {};
  d.dataSource = dataSource;
  d.options = dataSource.options;
  d.database = (dataSource.options as BetterSqlite3DataSourceOptions).database;

  // BetterSqlite3Driver-Konstruktor (loadDependencies-Ersatz):
  d.sqlite = Database;

  return driver;
}