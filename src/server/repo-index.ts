/** Dateiindex je Repo speichern und als Baum lesen. */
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

export interface TreeEntry {
  name: string;
  path: string;
  directory: boolean;
}

/** Die direkten Einträge eines Ordners ("" = Wurzel), Ordner zuerst. */
export async function listDirectory(repositoryId: number, dir = "") {
  const ds = await getDataSource();
  const index = await ds.getRepository(RepoIndex).findOneBy({ repositoryId });
  const prefix = dir ? `${dir}/` : "";
  // Bereich statt LIKE: nutzt den Primärschlüssel und kennt keine
  // Platzhalter. "0" folgt direkt auf "/".
  const range = dir ? " AND path >= ? AND path < ?" : "";
  const rows: { name: string; directory: number }[] = await ds.query(
    `SELECT CASE WHEN slash > 0 THEN substr(rest, 1, slash - 1) ELSE rest END AS name,
            slash > 0 AS directory
       FROM (SELECT rest, instr(rest, '/') AS slash
               FROM (SELECT substr(path, length(?) + 1) AS rest
                       FROM repo_file WHERE repositoryId = ?${range}))
      GROUP BY 1, 2
      ORDER BY 2 DESC, 1 COLLATE NOCASE`,
    [prefix, repositoryId, ...(dir ? [prefix, `${dir}0`] : [])],
  );
  const entries: TreeEntry[] = rows.map((r) => ({
    name: r.name,
    path: prefix + r.name,
    directory: r.directory === 1,
  }));
  return { index, entries };
}
