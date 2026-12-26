/** Regelauswertung eines Repo-Workflows. */
import { evaluate, parseQuery, type CustomGroup, type QueryIssue, type Truth } from "./workflow-query";

export interface WorkflowRule {
  /** Siehe `workflow-query.ts`; leer = jedes Issue. */
  query: string;
  agentId: number;
}

/** Offenes Issue, wie es vom Provider kommt. */
export interface RepoIssue extends QueryIssue {
  number: number;
  url: string;
}

export type Decision = { rule: number; status: "match" | "wait" } | null;

function test(query: string, issue: QueryIssue, groups: CustomGroup[]): Truth {
  try {
    return evaluate(parseQuery(query), issue, groups);
  } catch {
    // Unlesbare Regel: lieber warten als an eine spätere weiterreichen.
    return null;
  }
}

/**
 * Die erste passende Regel gewinnt. Ist eine Regel nicht entscheidbar, wartet
 * das Issue dort, statt an eine spätere zu fallen.
 */
export function decide(rules: WorkflowRule[], issue: QueryIssue, groups: CustomGroup[] = []): Decision {
  for (const [rule, { query }] of rules.entries()) {
    const result = test(query, issue, groups);
    if (result !== false) return { rule, status: result ? "match" : "wait" };
  }
  return null;
}
