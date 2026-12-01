import type { ActiveRecordingState, BoundingBox } from './types';

/**
 * Computes active recorded elapsed milliseconds excluding paused durations.
 */
export function computeActiveElapsedMs(
  state: Pick<ActiveRecordingState, 'status' | 'startedAtMs' | 'pausedAtMs' | 'accumulatedPausedMs'>,
  nowMs: number = Date.now(),
): number {
  if (!state.startedAtMs) return 0;
  const effectiveNow =
    state.status === 'paused' && state.pausedAtMs !== null ? state.pausedAtMs : nowMs;
  return Math.max(0, effectiveNow - state.startedAtMs - (state.accumulatedPausedMs || 0));
}

/**
 * Formats elapsed milliseconds as mm:ss (or hh:mm:ss when >= 1 hour).
 */
export function formatElapsedTime(elapsedMs: number): string {
  const safeMs = Math.max(0, Math.floor(elapsedMs));
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    const hh = String(hours).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Formats a timestamp for filenames like 01-00m12s.png.
 */
export function formatScreenshotFilename(index: number, elapsedMs: number): string {
  const idx = String(index).padStart(2, '0');
  const safeMs = Math.max(0, Math.floor(elapsedMs));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${idx}-${String(minutes).padStart(2, '0')}m${String(seconds).padStart(2, '0')}s.png`;
}

/**
 * Formats a UTC/local Date into compact YYYYMMDD-HHmmss string for export bundles.
 */
export function formatFileStamp(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    d.getFullYear(),
    pad(d.getMonth() + 1),
    pad(d.getDate()),
    '-',
    pad(d.getHours()),
    pad(d.getMinutes()),
    pad(d.getSeconds()),
  ].join('');
}

/**
 * Formats a timestamp into readable YYYY-MM-DD HH:mm:ss.
 */
export function formatReadableDateTime(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Normalizes two drag points into a non-negative BoundingBox in CSS viewport coordinates.
 */
export function normalizeBoxFromPoints(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio: number,
): BoundingBox {
  const clampedStartX = clamp(startX, 0, viewportWidth);
  const clampedStartY = clamp(startY, 0, viewportHeight);
  const clampedEndX = clamp(endX, 0, viewportWidth);
  const clampedEndY = clamp(endY, 0, viewportHeight);

  const x = Math.round(Math.min(clampedStartX, clampedEndX));
  const y = Math.round(Math.min(clampedStartY, clampedEndY));
  const width = Math.round(Math.abs(clampedEndX - clampedStartX));
  const height = Math.round(Math.abs(clampedEndY - clampedStartY));

  return {
    x,
    y,
    width,
    height,
    viewportWidth,
    viewportHeight,
    devicePixelRatio,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Converts a base64 Data URL into a Blob without relying on fetch('data:...').
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function isInjectableWebUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

export function getVideoFileExtension(mimeType: string | undefined): 'mp4' | 'webm' {
  if (mimeType && mimeType.toLowerCase().includes('mp4')) {
    return 'mp4';
  }
  return 'webm';
}
