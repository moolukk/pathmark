import { describe, expect, it } from 'vitest';
import {
  computeActiveElapsedMs,
  dataUrlToBlob,
  formatElapsedTime,
  formatFileStamp,
  formatReadableDateTime,
  formatScreenshotFilename,
  getVideoFileExtension,
  isInjectableWebUrl,
  normalizeBoxFromPoints,
} from '../../src/shared/format';

describe('format helpers', () => {
  it('formats elapsed milliseconds as mm:ss and hh:mm:ss', () => {
    expect(formatElapsedTime(0)).toBe('00:00');
    expect(formatElapsedTime(-100)).toBe('00:00');
    expect(formatElapsedTime(12_900)).toBe('00:12');
    expect(formatElapsedTime(65_000)).toBe('01:05');
    expect(formatElapsedTime(3_661_000)).toBe('01:01:01');
  });

  it('formats screenshot filenames cleanly', () => {
    expect(formatScreenshotFilename(1, 12_400)).toBe('01-00m12s.png');
    expect(formatScreenshotFilename(12, 125_000)).toBe('12-02m05s.png');
  });

  it('normalizes reverse-dragged and out-of-bounds boxes', () => {
    const box = normalizeBoxFromPoints(500, 400, -20, 120, 1280, 720, 2);
    expect(box).toEqual({
      x: 0,
      y: 120,
      width: 500,
      height: 280,
      viewportWidth: 1280,
      viewportHeight: 720,
      devicePixelRatio: 2,
    });
  });

  it('converts base64 data URLs to Blobs', async () => {
    const base64 = btoa('hello-pathmark');
    const blob = dataUrlToBlob(`data:text/plain;base64,${base64}`);
    expect(blob.type).toBe('text/plain');
    expect(await blob.text()).toBe('hello-pathmark');
  });

  it('formats file stamp and readable datetime consistently', () => {
    const ts = new Date(2026, 11, 1, 9, 5, 7).getTime();
    expect(formatFileStamp(ts)).toBe('20261201-090507');
    expect(formatReadableDateTime(ts)).toBe('2026-12-01 09:05:07');
  });

  it('computes active elapsed time excluding paused intervals', () => {
    expect(
      computeActiveElapsedMs(
        { status: 'recording', startedAtMs: 1000, pausedAtMs: null, accumulatedPausedMs: 0 },
        6000,
      ),
    ).toBe(5000);

    // Paused at 6000ms; even at 20000ms elapsed remains frozen at 5000ms
    expect(
      computeActiveElapsedMs(
        { status: 'paused', startedAtMs: 1000, pausedAtMs: 6000, accumulatedPausedMs: 0 },
        20_000,
      ),
    ).toBe(5000);

    // Resumed after 14000ms pause; at 23000ms active elapsed is 5000 + 3000 = 8000ms
    expect(
      computeActiveElapsedMs(
        { status: 'recording', startedAtMs: 1000, pausedAtMs: null, accumulatedPausedMs: 14_000 },
        23_000,
      ),
    ).toBe(8000);
  });

  it('maps mime types to mp4 or webm extensions', () => {
    expect(getVideoFileExtension('video/mp4;codecs=avc1.42E01E')).toBe('mp4');
    expect(getVideoFileExtension('video/mp4')).toBe('mp4');
    expect(getVideoFileExtension('video/webm;codecs=vp9')).toBe('webm');
    expect(getVideoFileExtension(undefined)).toBe('webm');
  });

  it('identifies injectable http/https URLs only', () => {
    expect(isInjectableWebUrl('https://example.com/app')).toBe(true);
    expect(isInjectableWebUrl('http://localhost:3000')).toBe(true);
    expect(isInjectableWebUrl('chrome://extensions')).toBe(false);
    expect(isInjectableWebUrl('about:blank')).toBe(false);
    expect(isInjectableWebUrl(undefined)).toBe(false);
  });
});
