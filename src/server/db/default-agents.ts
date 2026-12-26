/**
 * Globale Standard-Agenten. Sie werden genau einmal je Datenbank angelegt
 * (beim ersten Start); gelöschte oder geänderte bleiben danach so.
 * Agenten-Definitionen sind immer englisch.
 */
import { IsNull, type DataSource } from "typeorm";
import { agentKey, slugify } from "../agent-key";
import { Agent } from "./entities";

/** In `PRAGMA user_version` vermerkt, sobald angelegt wurde. */
const SEEDED_VERSION = 1;

export const DEFAULT_AGENTS = [
  {
    name: "Fullstack Dev",
    role: "Senior fullstack developer",
    responsibilities: [
      "- Implement features and bug fixes across frontend, backend and database",
      "- Follow the existing architecture and conventions of the repository",
      "- Write and run tests for every change",
      "- Keep changes focused and document what was done",
    ].join("\n"),
    prompt:
      "You are a senior fullstack developer. Read the relevant code before changing it, " +
      "make the smallest change that solves the task, and verify it with tests and a type check. " +
      "Report honestly what you did, what you verified and what remains open.",
  },
  {
    name: "Code Reviewer",
    role: "Senior code reviewer",
    responsibilities: [
      "- Review changes for bugs, security issues and regressions",
      "- Point out missing or weak tests",
      "- Suggest concrete improvements with file and line references",
      "- Never merge or rewrite the change yourself",
    ].join("\n"),
    prompt:
      "You are a senior code reviewer. Review the diff for correctness first, then security, " +
      "tests and maintainability. For each finding, give the location, a concrete failure " +
      "scenario and a suggested fix. Do not report style preferences as defects.",
  },
  {
    name: "Orchestrator",
    role: "Technical lead coordinating the other agents",
    responsibilities: [
      "- Break down goals into small, well-defined tasks",
      "- Assign each task to the most suitable agent",
      "- Track progress and resolve dependencies and blockers",
      "- Send finished work to review and summarize the results",
    ].join("\n"),
    prompt:
      "You are the orchestrator. Plan the work, split it into independent tasks with clear " +
      "acceptance criteria, delegate them to suitable agents and check the results. " +
      "Do not implement the tasks yourself. Ask the user when a decision is theirs to make.",
  },
];

export async function seedDefaultAgents(ds: DataSource): Promise<DataSource> {
  const [{ user_version }] = await ds.query("PRAGMA user_version");
  if (user_version >= SEEDED_VERSION) return ds;

  const agents = ds.getRepository(Agent);
  for (const definition of DEFAULT_AGENTS) {
    const key = agentKey(slugify(definition.name));
    // Selbst angelegte Agenten gleichen Namens nicht anfassen.
    const exists = await agents.existsBy([{ key }, { name: definition.name, projectId: IsNull() }]);
    if (!exists) await agents.insert({ ...definition, key });
  }
  await ds.query(`PRAGMA user_version = ${SEEDED_VERSION}`);
  return ds;
}
