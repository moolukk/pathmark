import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildExportBundle } from '../../src/shared/exporter';
import type { AnnotationRecord, SessionRecord } from '../../src/shared/types';

describe('buildExportBundle', () => {
  it('packages report.md, recording.webm, and screenshots into a structured ZIP', async () => {
    const session: SessionRecord = {
      id: 'exp-1',
      startedAtMs: new Date(2026, 11, 1, 12, 30, 0).getTime(),
      endedAtMs: new Date(2026, 11, 1, 12, 30, 20).getTime(),
      durationMs: 20_000,
      mode: 'display',
      startUrl: 'https://demo.local/flow',
      startTitle: 'Demo Flow',
      mimeType: 'video/webm',
      videoSizeBytes: 12,
      status: 'completed',
    };

    const annotations: AnnotationRecord[] = [
      {
        id: 'a1',
        sessionId: 'exp-1',
        index: 1,
        createdAtMs: session.startedAtMs + 5000,
        elapsedMs: 5000,
        timestampLabel: '00:05',
        url: 'https://demo.local/flow',
        pageTitle: 'Demo Flow',
        note: '表单验证提示不清晰',
        box: {
          x: 100,
          y: 120,
          width: 200,
          height: 44,
          viewportWidth: 1440,
          viewportHeight: 900,
          devicePixelRatio: 2,
        },
        screenshotBlob: new Blob(['PNG_DATA_1'], { type: 'image/png' }),
        screenshotFilename: '01-00m05s.png',
      },
    ];

    const videoBlob = new Blob(['WEBM_BYTES'], { type: 'video/webm' });
    const result = await buildExportBundle(session, annotations, videoBlob);

    expect(result.folderName).toBe('pathmark-20261201-123000');
    expect(result.zipFilename).toBe('pathmark-20261201-123000.zip');

    const loadedZip = await JSZip.loadAsync(await result.zipBlob.arrayBuffer());
    const reportEntry = loadedZip.file(`${result.folderName}/report.md`);
    const videoEntry = loadedZip.file(`${result.folderName}/recording.webm`);
    const shotEntry = loadedZip.file(`${result.folderName}/screenshots/01-00m05s.png`);

    expect(reportEntry).not.toBeNull();
    expect(videoEntry).not.toBeNull();
    expect(shotEntry).not.toBeNull();

    expect(await reportEntry!.async('string')).toContain('表单验证提示不清晰');
    expect(await videoEntry!.async('string')).toBe('WEBM_BYTES');
    expect(await shotEntry!.async('string')).toBe('PNG_DATA_1');
  });
});
