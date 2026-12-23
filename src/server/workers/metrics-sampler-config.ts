/** Von Worker und Server gemeinsam genutzt (ohne Seiteneffekte importierbar). */
import type { MetricsSample } from "../metrics";

/** Messintervall in ms. */
export const SAMPLE_INTERVAL_MS = 2000;

/** Ohne `heapUsedBytes`: der Heap eines Workers ist nicht der des Servers. */
export type RawSample = Omit<MetricsSample, "heapUsedBytes">;
