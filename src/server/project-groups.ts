/** Regeln rund um eigene Gruppen eines Projekts. */
import type { DataSource } from "typeorm";
import { Repository, Workflow } from "./db/entities";
import { parseQuery, usedCustomGroups } from "./workflow-query";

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

/** Repos des Projekts, deren Workflow die Gruppe nennt. */
export async function reposUsingGroup(ds: DataSource, projectId: number, name: string) {
  const repos = await ds.getRepository(Repository).findBy({ projectId });
  const used: string[] = [];
  for (const repo of repos) {
    const workflow = await ds.getRepository(Workflow).findOneBy({ repositoryId: repo.id });
    const mentions = workflow?.rules.some((rule) => {
      try {
        return usedCustomGroups(parseQuery(rule.query)).some((n) => n.toLowerCase() === name.toLowerCase());
      } catch {
        return false;
      }
    });
    if (mentions) used.push(repo.fullName);
  }
  return used;
}
