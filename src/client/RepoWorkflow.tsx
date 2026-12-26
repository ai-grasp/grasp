import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import DeleteIcon from "@mui/icons-material/Delete";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { decide } from "../server/workflow-rules";
import { matchGroups, parseQuery, usedCustomGroups, usedGroups, type Group } from "../server/workflow-query";
import { QueryEditor } from "./QueryEditor";
import {
  useAgents,
  useGlobalAgents,
  useProjectGroups,
  useRepoIssues,
  useRepoSnapshot,
  useRepoTasks,
  useSaveWorkflow,
  useSyncRepo,
  useWorkflow,
  type Repository,
  type Workflow,
} from "./api";

const PROVIDERS = ["github", "gitlab", "gitea"];
/** Ohne PAT sieht GitHub private Mitgliedschaften nicht. */
const ROLE_GROUPS: Group[] = ["maintainers", "external", "contributors", "firstTimers"];
const EXAMPLES = [
  "label = bug",
  'label IN (question, "help wanted")',
  'title ~ "security" AND NOT author = dependabot',
  'body ~ "stack trace" AND milestone != backlog',
  "assignee IS EMPTY",
];
const GITHUB_EXAMPLES = [
  "author NOT IN bots()",
  "author IN (maintainers(), contributors())",
  "author IN codeowners()",
];
/** So viele Treffer zeigt die Vorschau. */
const PREVIEW_LIMIT = 20;

/** Gruppen einer Abfrage; solange sie nicht lesbar ist, keine. */
function groupsOf(query: string): Group[] {
  try {
    return usedGroups(parseQuery(query));
  } catch {
    return [];
  }
}

const isValid = (query: string, { groups, customGroups }: { groups: boolean; customGroups: string[] }) => {
  try {
    const expr = parseQuery(query);
    const known = customGroups.map((name) => ({ name }));
    return (
      (usedGroups(expr).length === 0 || groups) &&
      usedCustomGroups(expr).every((name) => matchGroups(known, name).length > 0)
    );
  } catch {
    return false;
  }
};

/** Workflow eines Repos: Regeln „Issue → Agent“ und die daraus entstandenen Tasks. */
export function RepoWorkflow({ repo, slug }: { repo: Repository; slug: string }) {
  const { t } = useTranslation();
  const { data, error } = useWorkflow(slug, repo.id);

  if (error) return <p className="error">{error.message}</p>;
  if (!data) return <p className="muted">{t("common.loading")}</p>;
  return <WorkflowEditor repo={repo} slug={slug} saved={data} />;
}

function WorkflowEditor({ repo, slug, saved }: { repo: Repository; slug: string; saved: Workflow }) {
  const { t } = useTranslation();
  const save = useSaveWorkflow(slug, repo.id);
  const sync = useSyncRepo(slug, repo.id);
  const { data: snapshot } = useRepoSnapshot(slug, repo.id, true);
  const { data: tasks } = useRepoTasks(slug, repo.id);
  const { data: own = [] } = useAgents(repo.projectId);
  const { data: global = [] } = useGlobalAgents(repo.projectId);
  const agents = [...own, ...global.filter((a) => a.active)];
  const [draft, setDraft] = useState<Workflow>(saved);
  const issues = useRepoIssues(slug, repo.id);
  const github = repo.provider === "github";
  const { data: customGroups = [] } = useProjectGroups(slug);
  const context = {
    labels: [...(snapshot?.labels?.map((l) => l.name) ?? []), ...(issues.data?.flatMap((i) => i.labels) ?? [])],
    authors: issues.data?.map((i) => i.author) ?? [],
    assignees: issues.data?.flatMap((i) => i.assignees) ?? [],
    milestones: issues.data?.flatMap((i) => i.milestone ?? []) ?? [],
    groups: github,
    customGroups: customGroups.map((g) => g.name),
  };

  const setRules = (rules: Workflow["rules"]) => setDraft((d) => ({ ...d, rules }));
  const setRule = (index: number, changes: Partial<Workflow["rules"][number]>) =>
    setRules(draft.rules.map((rule, i) => (i === index ? { ...rule, ...changes } : rule)));
  const move = (index: number, by: number) => {
    const rules = [...draft.rules];
    [rules[index], rules[index + by]] = [rules[index + by]!, rules[index]!];
    setRules(rules);
  };
  const complete = draft.rules.every(
    (rule) => agents.some((a) => a.id === rule.agentId) && isValid(rule.query, context),
  );
  const forwarded = new Set(tasks?.map((task) => task.issueNumber));
  // Ungültige Regeln würden alles aufhalten: dann keine Vorschau.
  const preview = draft.rules.every((rule) => isValid(rule.query, context))
    ? issues.data?.flatMap((issue) => {
        const decision = forwarded.has(issue.number) ? null : decide(draft.rules, issue, customGroups);
        return decision ? [{ issue, ...decision }] : [];
      })
    : undefined;
  const needsToken =
    github && !repo.tokenUser && draft.rules.some((r) => groupsOf(r.query).some((g) => ROLE_GROUPS.includes(g)));
  const issueTasks = tasks?.filter((task) => task.issueNumber !== null) ?? [];

  const ownersUnknown =
    draft.rules.some((r) => groupsOf(r.query).includes("codeowners")) &&
    issues.data?.some((i) => i.codeowner == null);

  return (
    <Stack spacing={2} sx={{ mt: 2 }}>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>
        {t("workflow.title")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t("workflow.hint")}
      </Typography>
      {!PROVIDERS.includes(repo.provider) && (
        <Typography color="warning">{t("workflow.unsupported")}</Typography>
      )}
      <FormControlLabel
        control={
          <Switch
            checked={draft.enabled}
            onChange={(e) => setDraft((d) => ({ ...d, enabled: e.target.checked }))}
          />
        }
        label={t("workflow.enabled")}
      />

      {draft.rules.map((rule, index) => (
        // Alle Felder folgen ihrem Wert, daher reicht der Index als Key.
        <Card key={index} variant="outlined">
          <CardContent>
            <Stack spacing={2}>
              <Stack direction="row" sx={{ alignItems: "center" }}>
                <Typography sx={{ fontWeight: 700 }}>{t("workflow.rule", { number: index + 1 })}</Typography>
                <Box sx={{ flex: 1 }} />
                <IconButton size="small" aria-label={t("workflow.up")} disabled={index === 0} onClick={() => move(index, -1)}>
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  aria-label={t("workflow.down")}
                  disabled={index === draft.rules.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  aria-label={t("workflow.remove")}
                  onClick={() => setRules(draft.rules.filter((_, i) => i !== index))}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Stack>
              <QueryEditor
                label={t("workflow.query")}
                value={rule.query}
                context={context}
                onChange={(query) =>
                  setDraft((d) => ({
                    ...d,
                    rules: d.rules.map((r, i) => (i === index ? { ...r, query } : r)),
                  }))
                }
              />
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }} useFlexGap>
                {rule.query.trim() === "" &&
                  [...EXAMPLES, ...(github ? GITHUB_EXAMPLES : [])].map((example) => (
                    <Chip
                      key={example}
                      size="small"
                      variant="outlined"
                      label={example}
                      sx={{ fontFamily: "monospace" }}
                      onClick={() => setRule(index, { query: example })}
                    />
                  ))}
              </Stack>
              <TextField
                select
                size="small"
                label={t("workflow.agent")}
                value={agents.some((a) => a.id === rule.agentId) ? rule.agentId : ""}
                onChange={(e) => setRule(index, { agentId: Number(e.target.value) })}
              >
                {agents.map((agent) => (
                  <MenuItem key={agent.id} value={agent.id}>
                    {agent.name} ({agent.key})
                  </MenuItem>
                ))}
              </TextField>
              {rule.query.trim() === "" && (
                <Typography variant="body2" color="warning">
                  {t("workflow.catchAll")}
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      ))}

      <Typography variant="body2" color="text.secondary">
        {t(github ? "workflow.syntaxGroups" : "workflow.syntax")}
      </Typography>
      {needsToken && <Typography color="warning">{t("workflow.needsToken")}</Typography>}
      {ownersUnknown && <Typography color="warning">{t("workflow.codeownersUnknown")}</Typography>}
      {agents.length === 0 && <Typography color="text.secondary">{t("workflow.noAgents")}</Typography>}
      {save.error && <Typography color="error">{save.error.message}</Typography>}
      {sync.error && <Typography color="error">{sync.error.message}</Typography>}

      <Stack direction="row" spacing={1}>
        <Button
          startIcon={<AddIcon />}
          disabled={agents.length === 0}
          onClick={() => setRules([...draft.rules, { query: "", agentId: agents[0]!.id }])}
        >
          {t("workflow.addRule")}
        </Button>
        <Button
          variant="contained"
          disabled={!complete || save.isPending || sync.isPending}
          onClick={() =>
            // Nach dem Speichern sofort abgleichen, damit passende Issues ankommen.
            save.mutate(draft, { onSuccess: (workflow) => workflow.enabled && sync.mutate() })
          }
        >
          {save.isPending || sync.isPending ? t("common.saving") : t("common.save")}
        </Button>
      </Stack>

      <Typography sx={{ fontWeight: 700 }}>{t("workflow.preview")}</Typography>
      {issues.isPending && <Typography color="text.secondary">{t("common.loading")}</Typography>}
      {issues.error && <Typography color="error">{t("workflow.previewUnavailable")}</Typography>}
      {issues.data && !preview && <Typography color="text.secondary">{t("workflow.previewInvalid")}</Typography>}
      {preview?.length === 0 && <Typography color="text.secondary">{t("workflow.previewEmpty")}</Typography>}
      {preview && preview.length > 0 && (
        <Box>
          <Typography variant="body2" color="text.secondary">
            {t("workflow.previewCount", { shown: Math.min(preview.length, PREVIEW_LIMIT), total: preview.length })}
          </Typography>
          {preview.slice(0, PREVIEW_LIMIT).map(({ issue, rule, status }) => (
            <Typography key={issue.number} variant="body2">
              #{issue.number} {issue.title} ({issue.author}) →{" "}
              {status === "wait"
                ? t("workflow.waits", { number: rule + 1 })
                : `${t("workflow.rule", { number: rule + 1 })}: ${agents.find((a) => a.id === draft.rules[rule]!.agentId)?.name ?? "—"}`}
            </Typography>
          ))}
        </Box>
      )}

      <Typography sx={{ fontWeight: 700 }}>{t("workflow.tasks")}</Typography>
      {issueTasks.length === 0 && <Typography color="text.secondary">{t("workflow.noTasks")}</Typography>}
      {issueTasks.map((task) => (
        <Typography key={task.id} variant="body2">
          #{task.issueNumber} {task.title} → {agents.find((a) => a.id === task.agentId)?.name ?? "—"} ({task.status})
        </Typography>
      ))}
    </Stack>
  );
}
