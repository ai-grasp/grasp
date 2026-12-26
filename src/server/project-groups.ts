/** Regeln rund um eigene Gruppen eines Projekts. */
import type { DataSource } from "typeorm";
import { Repository, Workflow } from "./db/entities";
import { matchGroups, parseQuery, usedCustomGroups } from "./workflow-query";

/** Nutzernamen ohne "@", ohne Leere und Doppelte. */
export function cleanMembers(members: string[]): string[] {
  const unique = new Map(
    members
      .map((m) => m.trim().replace(/^@/, ""))
      .filter(Boolean)
      .map((m) => [m.toLowerCase(), m]),
  );
  return [...unique.values()];
}

/**
 * Repos, in deren Workflow ein Name oder Muster nach der Änderung auf keine
 * Gruppe mehr passen würde.
 */
export async function reposLosingGroups(
  ds: DataSource,
  projectId: number,
  before: { name: string }[],
  after: { name: string }[],
) {
  const repos = await ds.getRepository(Repository).findBy({ projectId });
  const used: string[] = [];
  for (const repo of repos) {
    const workflow = await ds.getRepository(Workflow).findOneBy({ repositoryId: repo.id });
    const mentions = workflow?.rules.some((rule) => {
      try {
        return usedCustomGroups(parseQuery(rule.query)).some(
          (ref) => matchGroups(before, ref).length > 0 && matchGroups(after, ref).length === 0,
        );
      } catch {
        return false;
      }
    });
    if (mentions) used.push(repo.fullName);
  }
  return used;
}
