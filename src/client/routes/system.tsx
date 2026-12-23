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
  Divider,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useSystemInfo, type MetricsSample, type SystemInfo } from "../api";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useRef, useState } from "react";
import { WorkersCard } from "../WorkersCard";
import { RestartServerButton } from "../RestartServerButton";

/** Tools, die für den Betrieb gebraucht werden (Reihenfolge = Anzeige). */
const TOOL_ROWS: { key: keyof SystemInfo["tools"]; label: string }[] = [
  { key: "git", label: "git" },
  { key: "ssh", label: "ssh" },
  { key: "sshKeygen", label: "ssh-keygen" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function SystemPage() {
  const { t } = useTranslation();
  const { data, isPending, error } = useSystemInfo();
  const [chartOpen, setChartOpen] = useState(false);
  const [memChartOpen, setMemChartOpen] = useState(false);

  return (
    <Box>
      <Stack
        direction="row"
        spacing={2}
        sx={{ mb: 2, alignItems: "center", justifyContent: "space-between" }}
      >
        <Typography variant="h4">{t("system.title")}</Typography>
        {data && <RestartServerButton startedAt={data.runtime.startedAt} />}
      </Stack>

      {isPending && <Typography>{t("common.loading")}</Typography>}
      {error && (
        <Typography color="error">{String(error)}</Typography>
      )}

      {data && (
        <Stack spacing={3}>
          <WorkersCard />

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.tools")}
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    {TOOL_ROWS.map(({ key, label }) => {
                      const tool = data.tools[key];
                      return (
                        <TableRow key={key}>
                          <TableCell>{label}</TableCell>
                          <TableCell>
                            {tool.installed ? (
                              <Chip label={t("system.installed")} color="success" size="small" />
                            ) : (
                              <Chip label={t("system.notFound")} color="error" size="small" />
                            )}
                          </TableCell>
                          <TableCell align="right">
                            <Typography variant="caption" color="text.disabled">
                              {tool.version ?? ""}
                            </Typography>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.projects")}
              </Typography>
              {data.projects ? (
                <>
                  <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
                    <Paper variant="outlined" sx={{ p: 2, textAlign: "center", flex: 1 }}>
                      <Typography variant="h4" color="primary">
                        {data.projects.projectCount}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t("system.projects")}
                      </Typography>
                    </Paper>
                    <Paper variant="outlined" sx={{ p: 2, textAlign: "center", flex: 1 }}>
                      <Typography variant="h4" color="primary">
                        {data.projects.repoCount}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t("system.repositories")}
                      </Typography>
                    </Paper>
                  </Stack>
                  {data.tasks && data.tasks.length > 0 && (
                    <TableContainer>
                      <Table size="small">
                        <TableBody>
                          {data.tasks.map((t) => (
                            <TableRow key={t.status}>
                              <TableCell>{t.status}</TableCell>
                              <TableCell align="right">
                                <Typography variant="caption" color="text.disabled">
                                  Tasks
                                </Typography>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </>
              ) : (
                <Typography color="text.secondary">{t("system.dbNotInitialized")}</Typography>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.database")}
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>{t("system.path")}</TableCell>
                      <TableCell sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                        {data.database.path}
                      </TableCell>
                      <TableCell align="right">
                        {data.database.dev && (
                          <Chip label={t("system.devTemp")} size="small" variant="outlined" />
                        )}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>{t("system.size")}</TableCell>
                      <TableCell>
                        {data.database.sizeBytes !== null
                          ? formatBytes(data.database.sizeBytes)
                          : "—"}
                      </TableCell>
                      <TableCell align="right">
                        <Typography variant="caption" color="text.disabled">
                          {data.database.exists ? t("system.exists") : t("system.empty")}
                        </Typography>
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>{t("system.source")}</TableCell>
                      <TableCell>
                        {data.database.explicit
                          ? t("system.sourceExplicit")
                          : data.database.dev
                            ? t("system.sourceDev")
                            : t("system.sourceDefault")}
                      </TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.env")}
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    {data.env.map((e) => (
                      <TableRow key={e.name}>
                        <TableCell sx={{ fontFamily: "monospace" }}>{e.name}</TableCell>
                        <TableCell sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                          {e.secret ? (
                            <Chip label={t("system.hidden")} size="small" variant="outlined" />
                          ) : e.value !== null ? (
                            e.value
                          ) : (
                            <Typography color="text.disabled">—</Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.runtime")}
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Bun</TableCell>
                      <TableCell>v{data.runtime.bunVersion}</TableCell>
                      <TableCell align="right">
                        <Typography variant="caption" color="text.disabled">
                          {data.runtime.platform} · {data.runtime.arch}
                        </Typography>
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>{t("system.nodeCompat")}</TableCell>
                      <TableCell>{data.runtime.nodeVersion}</TableCell>
                      <TableCell align="right">
                        <Typography variant="caption" color="text.disabled">
                          PID {data.runtime.pid}
                        </Typography>
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>{t("system.uptime")}</TableCell>
                      <TableCell>{formatUptime(data.runtime.uptimeSeconds)}</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.resourcesProcess")}
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>{t("system.ram")}</TableCell>
                      <TableCell>{formatBytes(data.resources.process.rssBytes)}</TableCell>
                      <TableCell align="right">
                        <Typography variant="caption" color="text.disabled">
                          {t("system.heap")} {formatBytes(data.resources.process.heapUsedBytes)} /{" "}
                          {formatBytes(data.resources.process.heapTotalBytes)}
                        </Typography>
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>{t("system.cpu")}</TableCell>
                      <TableCell>
                        {data.resources.process.cpuPercent !== null
                          ? `${data.resources.process.cpuPercent.toFixed(1)} %`
                          : "—"}
                      </TableCell>
                      <TableCell align="right">
                        <Typography variant="caption" color="text.disabled">
                          {data.resources.process.threads !== null
                            ? t("system.threads", { count: data.resources.process.threads })
                            : ""}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                {t("system.resourcesSystem")}
              </Typography>
              {data.resources.system ? (
                <TableContainer>
                  <Table size="small">
                    <TableBody>
                      <TableRow>
                        <TableCell>{t("system.cpu")}</TableCell>
                        <TableCell>
                          {data.resources.system.cpuPercent !== null
                            ? `${data.resources.system.cpuPercent.toFixed(1)} %`
                            : "—"}
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="caption" color="text.disabled">
                            {data.resources.system.cpuCount !== null
                              ? t("system.cores", { count: data.resources.system.cpuCount })
                              : ""}
                          </Typography>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>{t("system.memory")}</TableCell>
                        <TableCell>
                          {formatBytes(data.resources.system.memoryUsedBytes)} /{" "}
                          {formatBytes(data.resources.system.memoryTotalBytes)}
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="caption" color="text.disabled">
                            {data.resources.system.loadAvg
                              ? `${t("system.load")} ${data.resources.system.loadAvg.map((l) => l.toFixed(2)).join(" / ")}`
                              : ""}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              ) : (
                <Typography color="text.secondary">{t("system.workerNotReady")}</Typography>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center", justifyContent: "space-between" }}>
                <Typography variant="h6">{t("system.history")}</Typography>
                <Button variant="outlined" size="small" onClick={() => setChartOpen(true)}>
                  {t("system.enlarge")}
                </Button>
              </Stack>
              {data.history.length > 1 ? (
                <CpuChart samples={data.history} />
              ) : (
                <Typography color="text.secondary">{t("system.noHistory")}</Typography>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center", justifyContent: "space-between" }}>
                <Typography variant="h6">{t("system.memHistory")}</Typography>
                <Button variant="outlined" size="small" onClick={() => setMemChartOpen(true)}>
                  {t("system.enlarge")}
                </Button>
              </Stack>
              {data.history.length > 1 ? (
                <MemChart samples={data.history} />
              ) : (
                <Typography color="text.secondary">{t("system.noHistory")}</Typography>
              )}
            </CardContent>
          </Card>

          <ChartModal
            open={chartOpen}
            samples={data.history}
            onClose={() => setChartOpen(false)}
          />

          <MemChartModal
            open={memChartOpen}
            samples={data.history}
            onClose={() => setMemChartOpen(false)}
          />
        </Stack>
      )}
    </Box>
  );
}

/** Zeitraum-Optionen für die Modal-Achse. */
const RANGES = [
  { key: "15m", ms: 15 * 60 * 1000 },
  { key: "1h", ms: 60 * 60 * 1000 },
  { key: "6h", ms: 6 * 60 * 60 * 1000 },
  { key: "24h", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "90d", ms: 90 * 24 * 60 * 60 * 1000 },
] as const;

/**
 * Modal mit dem großen Verlauf-Chart: volle Breite/Höhe, Zeitraum-
 * Auswahl (filtert die Samples auf das letzte Fenster).
 */
function ChartModal({
  open,
  samples,
  onClose,
}: {
  open: boolean;
  samples: MetricsSample[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rangeMs, setRangeMs] = useState<number>(RANGES[1].ms); // Default: 1 h

  const now = samples[samples.length - 1]?.t ?? Date.now();
  const from = now - rangeMs;
  const filtered = samples.filter((s) => s.t >= from);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={false}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: "95vw", maxHeight: "90vh", width: "1200px" } } }}
    >
      <DialogTitle>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="h6">{t("system.chartTitle")}</Typography>
          <ToggleButtonGroup
            value={rangeMs}
            exclusive
            size="small"
            onChange={(_, value) => value !== null && setRangeMs(value)}
          >
            {RANGES.map((r) => (
              <ToggleButton key={r.key} value={r.ms}>
                {t(`system.ranges.${r.key}`)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        <BigChart samples={filtered} windowFrom={from} windowTo={now} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("system.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Modal mit dem großen Speicher-Graphen: gleicher Zeitraum-Umschalter
 * wie beim CPU-Chart, dazu absolut/relativ zur Kapazität.
 */
function MemChartModal({
  open,
  samples,
  onClose,
}: {
  open: boolean;
  samples: MetricsSample[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rangeMs, setRangeMs] = useState<number>(RANGES[1].ms); // Default: 1 h
  const [mode, setMode] = useState<MemMode>("percent");

  const now = samples[samples.length - 1]?.t ?? Date.now();
  const from = now - rangeMs;
  const filtered = samples.filter((s) => s.t >= from);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={false}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: "95vw", maxHeight: "90vh", width: "1200px" } } }}
    >
      <DialogTitle>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <Typography variant="h6">{t("system.memChartTitle")}</Typography>
          <ToggleButtonGroup
            value={mode}
            exclusive
            size="small"
            onChange={(_, value) => value !== null && setMode(value)}
          >
            <ToggleButton value="bytes">{t("system.memAbsolute")}</ToggleButton>
            <ToggleButton value="percent">{t("system.memRelative")}</ToggleButton>
          </ToggleButtonGroup>
          <ToggleButtonGroup
            value={rangeMs}
            exclusive
            size="small"
            onChange={(_, value) => value !== null && setRangeMs(value)}
          >
            {RANGES.map((r) => (
              <ToggleButton key={r.key} value={r.ms}>
                {t(`system.ranges.${r.key}`)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        <MemBigChart samples={filtered} windowFrom={from} windowTo={now} mode={mode} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("system.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
/* ------------------------------------------------------------------ */
/* Verlaufs-Graphen: gestapelt, mit Hover-Tooltip                      */
/* ------------------------------------------------------------------ */

/**
 * Ein Datenbereich im Graphen. Die Reihenfolge im Array ist die
 * Stapelreihenfolge — zuerst gezeichnet liegt unten.
 */
interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  /** Füllfarbe; abweichend von `color` für die System-Spur. */
  fillColor: string;
  /**
   * `true`: Spur wird auf den Stapel aufgeschlagen (Fläche).
   * `false`: Spur wird über den Stapel gelegt (Linie) — für Werte, die
   * bereits in einer anderen Spur enthalten sind (Prozess ist Subset des
   * Systems), sonst würde doppelt gezählt.
   */
  stacked: boolean;
  values: (number | null)[];
  /** Anzeigeformat für Tooltip und Legende. */
  format: (v: number | null) => string;
}

/**
 * Verlaufs-Graph mit gestapelten Flächen und überlegten Linien.
 *
 * `stacked: true` schlägt die Spur auf den Stapel auf (Fläche).
 * `stacked: false` legt die Spur über den Stapel (Linie). Das betrifft
 * die Prozess-Spuren: ihr Wert ist bereits in der System-Spur enthalten
 * (Subset), ein Aufschlagen würde ihn doppelt zählen.
 */
function Chart({
  samples,
  series,
  width,
  height,
  padLeft,
  padBottom,
  fontScale,
  fixedYMax,
  windowFrom,
  windowTo,
  ariaLabel,
  caption,
}: {
  samples: MetricsSample[];
  series: SeriesSpec[];
  width: number;
  height: number;
  padLeft: number;
  padBottom: number;
  /** Schriftgröße für Achsen-Labels (klein vs. groß). */
  fontScale: number;
  /** Feste Obergrenze der Y-Achse; sonst Maximum der Stapel + 10 %. */
  fixedYMax?: number;
  windowFrom?: number;
  windowTo?: number;
  ariaLabel: string;
  caption: boolean;
}) {
  const { t, i18n } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; index: number } | null>(null);

  if (samples.length === 0) {
    return <Typography color="text.secondary">{t("system.noDataInRange")}</Typography>;
  }

  // Aufsummierter Verlauf der aufgeschlagenen Spuren — daraus ergibt
  // sich die Achse. Überlegte Linien zählen nicht mit.
  const layered = series.filter((s) => s.stacked);
  const stacked = samples.map(
    (_, i) => layered.reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
  );
  const peak = Math.max(...stacked, 0);
  const yMax = fixedYMax ?? peak * 1.1;

  const tMin = windowFrom ?? samples[0]?.t ?? Date.now();
  const tMax = Math.max(windowTo ?? samples[samples.length - 1]?.t ?? tMin, tMin + 1);

  const x = (time: number) =>
    padLeft + ((time - tMin) / Math.max(tMax - tMin, 1)) * (width - padLeft - 10);
  const y = (v: number) => height - padBottom - (v / yMax) * (height - padBottom - 10);

  /** Pfad einer Flächenschicht: Oberkante des Stapels bis inkl. Schicht. */
  const area = (layer: number) => {
    const lower = samples.map((_, i) =>
      (stacked[i] ?? 0) -
      layered.slice(layer).reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
    );
    const top = samples.map((s, i) => `${x(s.t).toFixed(1)},${y(stacked[i] ?? 0).toFixed(1)}`);
    const bottom = samples
      .map((s, i) => `${x(s.t).toFixed(1)},${y(lower[i] ?? 0).toFixed(1)}`)
      .reverse();
    return [...top, ...bottom].join(" ");
  };

  const line = (values: (number | null)[]) =>
    samples.map((s, i) => `${x(s.t).toFixed(1)},${y(values[i] ?? 0).toFixed(1)}`).join(" ");

  const fmtTime = (time: number) =>
    new Date(time).toLocaleTimeString(i18n.resolvedLanguage, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  const fmtDateTime = (time: number) =>
    new Date(time).toLocaleString(i18n.resolvedLanguage, {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  const fmtTick = tMax - tMin <= 6 * 60 * 60 * 1000 ? fmtTime : fmtDateTime;

  const tickCount = 5;
  const ticks = Array.from({ length: tickCount }, (_, i) => {
    const time = tMin + ((tMax - tMin) * i) / (tickCount - 1);
    return { t: time, x: x(time) };
  });

  // Tooltip: nächstliegender Sample-Zeitpunkt zum Mauszeiger.
  const onMove = (event: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    // viewBox → Bildschirm: Maßstab je Achse, da width/height 100 % ist.
    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    let best = 0;
    let bestDist = Infinity;
    samples.forEach((s, i) => {
      const d = Math.abs(x(s.t) - svgX);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setHover({ x: x(samples[best]?.t ?? tMin), index: best });
  };

  const hovered = hover ? samples[hover.index] : undefined;
  const tooltipLeft = hover ? (hover.x / width) * 100 : 0;

  return (
    <Box>
      <Box sx={{ position: "relative" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: "100%", height: "auto", display: "block" }}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        >
          {[0, yMax / 4, yMax / 2, (3 * yMax) / 4, yMax].map((v) => (
            <g key={v}>
              <line
                x1={padLeft}
                y1={y(v)}
                x2={width - 10}
                y2={y(v)}
                stroke="currentColor"
                strokeOpacity={0.15}
                strokeWidth="0.5"
              />
              <text
                x={padLeft - 6}
                y={y(v) + 4 * fontScale}
                textAnchor="end"
                fontSize={11 * fontScale}
                fill="currentColor"
                opacity={0.6}
              >
                {v.toFixed(0)}
              </text>
            </g>
          ))}
          {/* Gestapelte Flächen zuerst, überlegte Linien oben. */}
          {layered.map((s, i) => (
            <polygon key={`a-${s.key}`} points={area(i)} fill={s.fillColor} />
          ))}
          {series
            .filter((s) => !s.stacked)
            .map((s) => (
              <polyline
                key={`l-${s.key}`}
                points={line(s.values)}
                fill="none"
                stroke={s.color}
                strokeWidth={2 * fontScale}
              />
            ))}
          {hover && (
            <line
              x1={hover.x}
              y1={10}
              x2={hover.x}
              y2={height - padBottom}
              stroke="currentColor"
              strokeOpacity={0.35}
              strokeWidth={1 * fontScale}
              pointerEvents="none"
            />
          )}
          {ticks.map((tick, i) => (
            <text
              key={i}
              x={tick.x}
              y={height - 8 * fontScale}
              textAnchor={i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle"}
              fontSize={11 * fontScale}
              fill="currentColor"
              opacity={0.6}
            >
              {fmtTick(tick.t)}
            </text>
          ))}
        </svg>

        {hover && hovered && (
          <Paper
            elevation={8}
            sx={{
              position: "absolute",
              top: 8,
              left: `${tooltipLeft}%`,
              transform:
                tooltipLeft > 60 ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
              px: 1.25,
              py: 1,
              minWidth: 180,
              pointerEvents: "none",
            }}
          >
            <Typography variant="caption" sx={{ display: "block", mb: 0.5, fontWeight: 600 }}>
              {fmtDateTime(hovered.t)}
            </Typography>
            {series.map((s) => (
              <Stack
                key={s.key}
                direction="row"
                spacing={0.75}
                sx={{ alignItems: "center", justifyContent: "space-between" }}
              >
                <Typography variant="caption" color="text.secondary">
                  <Box component="span" sx={{ color: s.color }}>
                    ■
                  </Box>{" "}
                  {s.label}
                </Typography>
                <Typography variant="caption" sx={{ ml: 1.5, fontWeight: 600 }}>
                  {s.format(s.values[hover.index] ?? null)}
                </Typography>
              </Stack>
            ))}
          </Paper>
        )}
      </Box>

      <Stack direction="row" spacing={2} sx={{ mt: 0.5, flexWrap: "wrap" }}>
        {series.map((s) => (
          <Typography key={s.key} variant={caption ? "caption" : "body2"} color="text.secondary">
            <Box component="span" sx={{ color: s.color }}>
              ■
            </Box>{" "}
            {s.label} {s.format(s.values[s.values.length - 1] ?? null)}
          </Typography>
        ))}
        <Typography variant={caption ? "caption" : "body2"} color="text.secondary">
          {samples.length} {t("system.samples")} · {fmtTime(samples[0]?.t ?? tMin)} –{" "}
          {fmtTime(samples[samples.length - 1]?.t ?? tMax)}
        </Typography>
      </Stack>
    </Box>
  );
}

/* ------------------------------ CPU ------------------------------ */

/**
 * Serien des CPU-Graphen. Die System-Spur liegt als transparente
 * Fläche darunter (Referenz), die Prozess-Spur deckend darüber.
 */
function cpuSeries(samples: MetricsSample[], t: TFunction): SeriesSpec[] {
  const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)} %`);
  return [
    {
      key: "system",
      label: t("system.legendSystem"),
      color: "#6ea8fe",
      fillColor: "rgba(110, 168, 254, 0.25)",
      stacked: true,
      values: samples.map((s) => s.cpuPercent ?? 0),
      format: pct,
    },
    {
      key: "process",
      label: t("system.legendProcess"),
      color: "#4ade80",
      fillColor: "rgba(74, 222, 128, 0.75)",
      stacked: false,
      values: samples.map((s) => s.processCpuPercent ?? 0),
      format: pct,
    },
  ];
}

/* ---------------------------- Speicher ---------------------------- */

/**
 * Modus-Umschalter für den Speicher-Graphen: relativ zur
 * Gesamtspeicherkapazität (%) oder absolut in Bytes.
 */
type MemMode = "percent" | "bytes";

/** Y-Werte je Sample im gewählten Modus. */
function memSeries(samples: MetricsSample[], mode: MemMode) {
  const totalBytes = samples.at(-1)?.memTotalBytes ?? 0;
  const scale = (bytes: number) =>
    mode === "percent" && totalBytes > 0 ? (bytes / totalBytes) * 100 : bytes;
  return {
    rss: samples.map((s) => scale(s.processRssBytes)),
    heap: samples.map((s) => scale(s.heapUsedBytes)),
    system: samples.map((s) => scale(s.memUsedBytes)),
    totalBytes,
  };
}

/** Achsenwerte formatieren: im %-Modus mit %, sonst in GB mit 2 Stellen. */
function memLabel(value: number, mode: MemMode): string {
  // Unter 1 % sonst auf "0 %" runden — der Wert ist nie null, sondern
  // einfach klein (Process-RSS liegt schnell unter 0,5 % der Kapazität).
  if (mode === "percent") {
    return value > 0 && value < 1 ? "< 1 %" : `${value.toFixed(0)} %`;
  }
  return `${(value / 1e9).toFixed(2)} GB`;
}

/** Serien des Speicher-Graphen im gewählten Modus. */
function memChartSeries(samples: MetricsSample[], mode: MemMode, t: TFunction): SeriesSpec[] {
  const m = memSeries(samples, mode);
  const fmt = (v: number | null) => (v === null ? "—" : memLabel(v, mode));
  return [
    {
      key: "system",
      label: t("system.memSystem"),
      color: "#f0a868",
      fillColor: "rgba(240, 168, 104, 0.25)",
      stacked: true,
      values: m.system,
      format: fmt,
    },
    {
      key: "rss",
      label: t("system.memProcess"),
      color: "#6ea8fe",
      fillColor: "rgba(110, 168, 254, 0.75)",
      stacked: false,
      values: m.rss,
      format: fmt,
    },
    {
      key: "heap",
      label: t("system.memHeap"),
      color: "#4ade80",
      fillColor: "rgba(74, 222, 128, 0.75)",
      stacked: false,
      values: m.heap,
      format: fmt,
    },
  ];
}
/* ------------------------------------------------------------------ */
/* Aufrufstellen: Karten (klein) und Modals (groß)                     */
/* ------------------------------------------------------------------ */

/** CPU-Graph in der Karte. */
function CpuChart({ samples }: { samples: MetricsSample[] }) {
  const { t } = useTranslation();
  return (
    <Chart
      samples={samples}
      series={cpuSeries(samples, t)}
      width={600}
      height={120}
      padLeft={34}
      padBottom={18}
      fontScale={0.85}
      fixedYMax={100}
      ariaLabel={t("system.chartTitle")}
      caption
    />
  );
}

/** Speicher-Graph in der Karte: immer relativ zur Kapazität. */
function MemChart({ samples }: { samples: MetricsSample[] }) {
  const { t } = useTranslation();
  return (
    <Chart
      samples={samples}
      series={memChartSeries(samples, "percent", t)}
      width={600}
      height={120}
      padLeft={40}
      padBottom={18}
      fontScale={0.85}
      fixedYMax={100}
      ariaLabel={t("system.memChartTitle")}
      caption
    />
  );
}

/** CPU-Graph im Modal: X-Achse fest aufs gewählte Zeitfenster. */
function BigChart({
  samples,
  windowFrom,
  windowTo,
}: {
  samples: MetricsSample[];
  windowFrom: number;
  windowTo: number;
}) {
  const { t } = useTranslation();
  return (
    <Chart
      samples={samples}
      series={cpuSeries(samples, t)}
      width={1200}
      height={500}
      padLeft={44}
      padBottom={30}
      fontScale={1}
      fixedYMax={100}
      windowFrom={windowFrom}
      windowTo={windowTo}
      ariaLabel={t("system.chartTitle")}
      caption={false}
    />
  );
}

/**
 * Speicher-Graph im Modal: Y-Achse absolute Bytes oder % der
 * Gesamtkapazität.
 */
function MemBigChart({
  samples,
  windowFrom,
  windowTo,
  mode,
}: {
  samples: MetricsSample[];
  windowFrom: number;
  windowTo: number;
  mode: MemMode;
}) {
  const { t } = useTranslation();
  return (
    <Chart
      samples={samples}
      series={memChartSeries(samples, mode, t)}
      width={1200}
      height={500}
      padLeft={74}
      padBottom={30}
      fontScale={1}
      fixedYMax={mode === "percent" ? 100 : undefined}
      windowFrom={windowFrom}
      windowTo={windowTo}
      ariaLabel={t("system.memChartTitle")}
      caption={false}
    />
  );
}
