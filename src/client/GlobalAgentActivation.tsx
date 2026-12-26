import { Card, CardContent, Chip, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useGlobalAgents, useSetAgentActive } from "./api";

/** Globale Agenten für ein Projekt ein- und ausschalten. */
export function GlobalAgentActivation({ projectId }: { projectId: number }) {
  const { t } = useTranslation();
  const { data: agents, error } = useGlobalAgents(projectId);
  const setActive = useSetAgentActive(projectId);

  return (
    <Card variant="outlined">
      <CardContent>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          {t("agents.globalTitle")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t("agents.globalHint")}
        </Typography>
        {error && <Typography color="error">{error.message}</Typography>}
        {setActive.error && <Typography color="error">{setActive.error.message}</Typography>}
        {agents?.length === 0 && <Typography color="text.secondary">{t("agents.noGlobal")}</Typography>}
        <Stack>
          {agents?.map((agent) => (
            <FormControlLabel
              key={agent.id}
              control={
                <Switch
                  checked={agent.active}
                  disabled={setActive.isPending}
                  onChange={(e) => setActive.mutate({ agentId: agent.id, active: e.target.checked })}
                />
              }
              label={
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <span>{agent.name}</span>
                  <Chip label={agent.key} size="small" variant="outlined" sx={{ fontFamily: "monospace" }} />
                  {agent.role && (
                    <Typography variant="body2" color="text.secondary">
                      {agent.role}
                    </Typography>
                  )}
                </Stack>
              }
            />
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}
