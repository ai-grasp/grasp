import { Box, Button, Card, CardContent, Chip, Stack, TextField, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { agentKey, SLUG_PATTERN, slugify } from "../server/agent-key";
import { GlobalAgentActivation } from "./GlobalAgentActivation";
import { EditAgentDialog } from "./EditAgentDialog";
import { useAgents, useCreateAgent, useDeleteAgent, type Agent } from "./api";

/**
 * Agenten eines Geltungsbereichs: Liste und Anlegen. Ohne `project` die
 * globalen, sonst die des Projekts.
 */
export function AgentsSection({ project }: { project?: { id: number; slug: string } }) {
  const { t } = useTranslation();
  const { data: agents, isPending, error } = useAgents(project?.id);
  const create = useCreateAgent(project?.id);
  const remove = useDeleteAgent(project?.id);
  const [name, setName] = useState("");
  // null: Slug folgt dem Namen, bis er selbst bearbeitet wird.
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [responsibilities, setResponsibilities] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [editing, setEditing] = useState<Agent | null>(null);
  const slug = slugDraft ?? slugify(name);
  // Label oben halten, damit der Beispielvorschlag immer sichtbar ist.
  const shrink = { inputLabel: { shrink: true } };

  return (
    <Stack spacing={2}>
      {project && <GlobalAgentActivation projectId={project.id} />}
      {isPending && <Typography color="text.secondary">{t("common.loading")}</Typography>}
      {error && <Typography color="error">{error.message}</Typography>}
      {remove.error && <Typography color="error">{remove.error.message}</Typography>}
      {agents?.length === 0 && <Typography color="text.secondary">{t("agents.empty")}</Typography>}

      {agents?.map((agent) => (
        <Card key={agent.id} variant="outlined">
          <CardContent>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {agent.name}
              </Typography>
              <Chip label={agent.key} size="small" variant="outlined" sx={{ fontFamily: "monospace" }} />
              <Box sx={{ flex: 1 }} />
              <Button size="small" onClick={() => setEditing(agent)}>
                {t("agents.edit")}
              </Button>
              <Button
                size="small"
                color="error"
                variant={confirmDelete === agent.id ? "contained" : "text"}
                disabled={remove.isPending}
                onClick={() =>
                  confirmDelete === agent.id ? remove.mutate(agent.id) : setConfirmDelete(agent.id)
                }
              >
                {confirmDelete === agent.id ? t("agents.confirmDelete") : t("agents.delete")}
              </Button>
            </Stack>
            {agent.role && <Typography sx={{ mt: 0.5 }}>{agent.role}</Typography>}
            {agent.responsibilities && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, whiteSpace: "pre-wrap" }}>
                {agent.responsibilities}
              </Typography>
            )}
          </CardContent>
        </Card>
      ))}

      {editing && (
        <EditAgentDialog agent={editing} projectId={project?.id} onClose={() => setEditing(null)} />
      )}

      <Card variant="outlined">
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
            {t(project ? "agents.createProject" : "agents.createGlobal")}
          </Typography>
          {create.error && (
            <Typography color="error" sx={{ mb: 1 }}>
              {create.error.message}
            </Typography>
          )}
          <Box
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(
                { name: name.trim(), slug, role: role.trim(), responsibilities: responsibilities.trim() },
                {
                  onSuccess: () => {
                    setName("");
                    setSlugDraft(null);
                    setRole("");
                    setResponsibilities("");
                  },
                },
              );
            }}
            sx={{ display: "grid", gap: 2 }}
          >
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label={t("agents.name")}
                placeholder={t("agents.namePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                size="small"
                slotProps={shrink}
                sx={{ flex: 1 }}
              />
              <TextField
                label={t("agents.slug")}
                placeholder={t("agents.slugPlaceholder")}
                value={slug}
                onChange={(e) => setSlugDraft(e.target.value)}
                required
                size="small"
                helperText={t("agents.key", { key: agentKey(slug || "…", project?.slug) })}
                slotProps={{ ...shrink, htmlInput: { pattern: SLUG_PATTERN } }}
                sx={{ flex: 1 }}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {t("agents.englishHint")}
            </Typography>
            <TextField
              label={t("agents.role")}
              placeholder={t("agents.rolePlaceholder")}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              required
              size="small"
              slotProps={shrink}
            />
            <TextField
              label={t("agents.responsibilities")}
              placeholder={t("agents.responsibilitiesPlaceholder")}
              value={responsibilities}
              onChange={(e) => setResponsibilities(e.target.value)}
              required
              multiline
              minRows={4}
              size="small"
              slotProps={shrink}
            />
            <Box>
              <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={create.isPending}>
                {t("agents.submit")}
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>
    </Stack>
  );
}
