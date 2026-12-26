/**
 * Alle Testdateien laufen in einem Prozess und teilen sich die DataSource:
 * eine Temp-DB für den ganzen Lauf, gelöscht erst nach allen Tests.
 */
import { afterAll } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dbPath = join(tmpdir(), `grasp-test-${process.pid}.sqlite`);
process.env.DATABASE_PATH = dbPath;

afterAll(() => {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(dbPath + suffix, { force: true });
});
