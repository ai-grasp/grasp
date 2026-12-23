import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAbortWorker,
  useRestartWorker,
  useWorkerLogs, useWorkers, type WorkerInfo } from "./api";

function formatRuntime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m ${s % 60}s`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/** Liste der Worker; Klick öffnet Livelogs, Abbruch und Neustart. */
export function WorkersCard() {
  const { t } = useTranslation();
  const { data: workers, error, dataUpdatedAt } = useWorkers();
  const [selected, setSelected] = useState<WorkerInfo | null>(null);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          {t("system.workers.title")}
        </Typography>
        {error && <Typography color="error">{String(error)}</Typography>}
        {workers?.length === 0 && (
          <Typography color="text.secondary">{t("system.workers.none")}</Typography>
        )}
        {workers && workers.length > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t("system.workers.name")}</TableCell>
                  <TableCell>{t("system.workers.script")}</TableCell>
                  <TableCell align="right">{t("system.workers.runtime")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {workers.map((w) => (
                  <TableRow key={w.id} hover sx={{ cursor: "pointer" }} onClick={() => setSelected(w)}>
                    <TableCell>
                      <Button size="small" sx={{ textTransform: "none" }}>
                        {w.name}
                      </Button>
                    </TableCell>
                    <TableCell sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                      {w.script}
                    </TableCell>
                    <TableCell align="right">
                      {w.status === "running"
                        ? formatRuntime(dataUpdatedAt - w.startedAt)
                        : t(`system.workers.status.${w.status}`)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {selected && (
          <WorkerDialog
            key={selected.id}
            initial={selected}
            onRestarted={setSelected}
            onClose={() => setSelected(null)}
          />
        )}
      </CardContent>
    </Card>
  );
}

function WorkerDialog({
  initial,
  onRestarted,
  onClose,
}: {
  initial: WorkerInfo;
  onRestarted: (worker: WorkerInfo) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { worker = initial, lines, error } = useWorkerLogs(initial.id);
  const abort = useAbortWorker();
  const restart = useRestartWorker();
  const [confirming, setConfirming] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  // Nur mitscrollen, solange man am Ende steht.
  const follow = useRef(true);

  useEffect(() => {
    const el = logRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const running = worker.status === "running";

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <span>{worker.name}</span>
          <Chip
            size="small"
            color={running ? "success" : "default"}
            label={t(`system.workers.status.${worker.status}`)}
          />
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-all" }}>
          {worker.script} · Thread {worker.threadId}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {(error || abort.error || restart.error) && (
          <Typography color="error">{String(restart.error ?? abort.error ?? error)}</Typography>
        )}
        <Box
          ref={logRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
          }}
          sx={{
            height: "55vh",
            overflow: "auto",
            fontFamily: "monospace",
            fontSize: 13,
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}
        >
          {lines.length === 0 && (
            <Typography color="text.secondary">{t("system.workers.noLogs")}</Typography>
          )}
          {lines.map((l) => (
            <Box key={l.seq} sx={{ color: l.stream === "stderr" ? "error.main" : "text.primary" }}>
              {l.text}
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        {running && worker.abortable && (
          <Button
            color="error"
            variant={confirming ? "contained" : "outlined"}
            disabled={abort.isPending}
            onClick={() => (confirming ? abort.mutate(worker.id) : setConfirming(true))}
          >
            {confirming ? t("system.workers.confirmAbort") : t("system.workers.abort")}
          </Button>
        )}
        {worker.restartable && (
          <Button
            variant="outlined"
            disabled={restart.isPending}
            onClick={() => restart.mutate(worker.id, { onSuccess: onRestarted })}
          >
            {t("system.workers.restart")}
          </Button>
        )}
        <Button onClick={onClose}>{t("system.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
