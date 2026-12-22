import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Box, Button, Stack, Typography } from "@mui/material";
import graspIcon from "../grasp-icon.svg";

/**
 * 404-Seite für Pfade, die im TanStack-Router-Tree nicht existieren
 * (serverseitig 404; im Client greift sie bei unknown-Parametern).
 * Der große G-Kern des Icons wird als „was nicht gefasst wurde" genutzt.
 */
export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Stack sx={{ alignItems: "center", textAlign: "center", py: 8, gap: 2 }}>
      <Box
        component="img"
        src={graspIcon}
        alt=""
        sx={{ width: 96, height: 96, mb: 1, opacity: 0.9 }}
      />
      <Typography variant="h1" sx={{ fontWeight: 800, lineHeight: 1, letterSpacing: "-0.04em" }}>
        404
      </Typography>
      <Typography variant="h5" sx={{ fontWeight: 600 }}>
        {t("notFound.heading")}
      </Typography>
      <Typography color="text.secondary" sx={{ maxWidth: 420 }}>
        {t("notFound.body")}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Button component={Link} to="/projects" variant="contained">
          {t("notFound.home")}
        </Button>
        <Button component={Link} to="/projects">
          {t("notFound.projects")}
        </Button>
      </Stack>
    </Stack>
  );
}