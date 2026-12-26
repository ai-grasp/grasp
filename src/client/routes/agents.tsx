import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { AgentsSection } from "../AgentsSection";

/** Globale Agenten: in allen Projekten verfügbar. */
export function AgentsPage() {
  const { t } = useTranslation();
  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          {t("agents.title")}
        </Typography>
        <Typography color="text.secondary">{t("agents.subtitle")}</Typography>
      </Box>
      <AgentsSection />
    </Stack>
  );
}
