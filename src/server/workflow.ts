/** Offene Issues eines Repos laut Workflow als Tasks an Agenten geben. */
import { isAgentAvailable } from "./agent-availability";
import { getDataSource } from "./db";
import { Agent, ProjectGroup, Repository, Task, Workflow } from "./db/entities";
import { decide, type RepoIssue } from "./workflow-rules";

async function route(repoId: number, issues: RepoIssue[]): Promise<number> {
  const ds = await getDataSource();
  const workflow = await ds.getRepository(Workflow).findOneBy({ repositoryId: repoId });
  if (!workflow?.enabled) return 0;
  const repo = await ds.getRepository(Repository).findOneBy({ id: repoId });
  if (!repo) return 0;
  const tasks = ds.getRepository(Task);
  const known = new Set(
    (await tasks.find({ where: { repositoryId: repoId }, select: { id: true, issueNumber: true } })).map(
      (task) => task.issueNumber,
    ),
  );

  const groups = await ds.getRepository(ProjectGroup).findBy({ projectId: repo.projectId });

  let created = 0;
  for (const issue of issues) {
    if (known.has(issue.number)) continue;
    const decision = decide(workflow.rules, issue, groups);
    if (decision?.status !== "match") continue;
    const rule = workflow.rules[decision.rule]!;
    // Nicht an eine spätere Regel weiterreichen: das Issue wartet, bis der
    // Agent wieder verfügbar oder die Regel geändert ist.
    if (!(await isAgentAvailable(ds, repo.projectId, rule.agentId))) continue;
    if (!(await ds.getRepository(Agent).existsBy({ id: rule.agentId, enabled: true }))) continue;
    await tasks.save(
      tasks.create({
        projectId: repo.projectId,
        repositoryId: repoId,
        agentId: rule.agentId,
        issueNumber: issue.number,
        title: issue.title,
        instructions: `Issue #${issue.number} by ${issue.author}\n${issue.url}\n\n${issue.body}`,
        status: "queued",
      }),
    );
    known.add(issue.number);
    created++;
  }
  return created;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Liefert die Zahl neuer Tasks. Läufe nacheinander, damit Worker und
 * manueller Sync ein Issue nicht doppelt anlegen.
 */
export function routeIssues(repoId: number, issues: RepoIssue[]): Promise<number> {
  const run = queue.then(() => route(repoId, issues));
  queue = run.catch(() => {});
  return run;
}
