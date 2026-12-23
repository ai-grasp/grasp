import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRestartServer } from "./api";

/** Server-Neustart mit Rückfrage. */
export function RestartServerButton({ startedAt }: { startedAt: number }) {
  const { t } = useTranslation();
  const restart = useRestartServer();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        color="error"
        variant="outlined"
        loading={restart.isPending}
        loadingPosition="start"
        onClick={() => setOpen(true)}
      >
        {restart.isPending ? t("system.restart.running") : t("system.restart.button")}
      </Button>
      {restart.error && (
        <Typography color="error">
          {t("system.restart.failed")} {String(restart.error)}
        </Typography>
      )}
      <Dialog open={open} onClose={() => setOpen(false)}>
        <DialogTitle>{t("system.restart.title")}</DialogTitle>
        <DialogContent>{t("system.restart.body")}</DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("system.restart.cancel")}</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setOpen(false);
              restart.mutate(startedAt);
            }}
          >
            {t("system.restart.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
