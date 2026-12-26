/** Dateiindex je Repo speichern und durchsuchen. */
import { getDataSource } from "./db";
import { RepoFile, RepoIndex, Repository } from "./db/entities";
import type { FileList } from "./repo-git";

/** Ergebnis eines Indexlaufs; `files` ist null, wenn sich nichts geändert hat. */
export type IndexResult = { files: FileList | null } | { error: string };

export async function saveIndex(repositoryId: number, result: IndexResult, now = Date.now()) {
  const ds = await getDataSource();
  if (!(await ds.getRepository(Repository).existsBy({ id: repositoryId }))) return;
  const indexes = ds.getRepository(RepoIndex);
  const old = await indexes.findOneBy({ repositoryId });
  if ("error" in result) {
    // Der bisherige Index bleibt durchsuchbar.
    await indexes.save({ ...old, repositoryId, error: result.error });
    return;
  }
  const { files } = result;
  if (!files) {
    await indexes.save({ ...old, repositoryId, error: null });
    return;
  }
  await ds.getRepository(RepoFile).delete({ repositoryId });
  // Ein Statement für alle Pfade, auch bei sehr großen Repos.
  await ds.query(
    `INSERT INTO repo_file (repositoryId, path) SELECT ?, value FROM json_each(?)`,
    [repositoryId, JSON.stringify(files.paths)],
  );
  await indexes.save({
    repositoryId,
    commit: files.commit,
    branch: files.branch,
    fileCount: files.paths.length,
    indexedAt: now,
    error: null,
  });
}

/** Pfade, die alle Suchwörter enthalten (ohne Groß-/Kleinschreibung), kurze zuerst. */
export async function searchFiles(repositoryId: number, query: string, limit = 50) {
  const ds = await getDataSource();
  const index = await ds.getRepository(RepoIndex).findOneBy({ repositoryId });
  const terms = query.trim().split(/\s+/).filter(Boolean);
  let matches: string[] = [];
  let total = 0;
  if (terms.length) {
    const where = `repositoryId = ?${" AND path LIKE ? ESCAPE '\\'".repeat(terms.length)}`;
    const params = [repositoryId, ...terms.map((t) => `%${t.replace(/[\\%_]/g, "\\$&")}%`)];
    const rows: { path: string }[] = await ds.query(
      `SELECT path FROM repo_file WHERE ${where} ORDER BY length(path), path LIMIT ${Number(limit)}`,
      params,
    );
    matches = rows.map((r) => r.path);
    total = (await ds.query(`SELECT COUNT(*) AS n FROM repo_file WHERE ${where}`, params))[0].n;
  }
  return { index, matches, total };
}
