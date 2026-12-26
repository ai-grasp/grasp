import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateAgent, type Agent } from "./api";

/** Bestehenden Agenten bearbeiten; die Kennung steht nur zur Ansicht da. */
export function EditAgentDialog({
  agent,
  projectId,
  onClose,
}: {
  agent: Agent;
  projectId?: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateAgent(projectId);
  const [name, setName] = useState(agent.name);
  const [role, setRole] = useState(agent.role);
  const [responsibilities, setResponsibilities] = useState(agent.responsibilities);
  const [prompt, setPrompt] = useState(agent.prompt);

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate(
            {
              id: agent.id,
              name: name.trim(),
              role: role.trim(),
              responsibilities: responsibilities.trim(),
              prompt: prompt.trim(),
            },
            { onSuccess: onClose },
          );
        }}
      >
        <DialogTitle>
          {t("agents.editTitle")}
          <Typography variant="body2" color="text.secondary" sx={{ fontFamily: "monospace" }}>
            {agent.key}
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2 }}>
          {update.error && <Typography color="error">{update.error.message}</Typography>}
          <Typography variant="body2" color="text.secondary">
            {t("agents.englishHint")}
          </Typography>
          <TextField label={t("agents.name")} value={name} onChange={(e) => setName(e.target.value)} required size="small" />
          <TextField label={t("agents.role")} value={role} onChange={(e) => setRole(e.target.value)} required size="small" />
          <TextField
            label={t("agents.responsibilities")}
            value={responsibilities}
            onChange={(e) => setResponsibilities(e.target.value)}
            required
            multiline
            minRows={4}
            size="small"
          />
          <TextField
            label={t("agents.prompt")}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            multiline
            minRows={4}
            size="small"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="contained" disabled={update.isPending}>
            {t("common.save")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
