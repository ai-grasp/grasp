import type { DataSource } from "typeorm";
import { Agent, ProjectAgent } from "./db/entities";

/**
 * Darf der Agent in diesem Projekt verwendet werden? Projekteigene immer,
 * globale erst nach Aktivierung im Projekt.
 */
export async function isAgentAvailable(ds: DataSource, projectId: number, agentId: number) {
  const agent = await ds.getRepository(Agent).findOneBy({ id: agentId });
  if (!agent) return false;
  if (agent.projectId !== null) return agent.projectId === projectId;
  return ds.getRepository(ProjectAgent).existsBy({ projectId, agentId });
}
