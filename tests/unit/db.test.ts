import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  addAnnotation,
  appendVideoChunk,
  deleteAnnotation,
  deleteSession,
  getSession,
  getVideoBlob,
  listAnnotations,
  listSessions,
  saveSession,
  updateAnnotationNote,
  updateSession,
} from '../../src/shared/db';
import type { AnnotationRecord, SessionRecord } from '../../src/shared/types';

describe('IndexedDB persistence layer', () => {
  it('saves, reads, updates, and deletes sessions with chunks and annotations', async () => {
    const session: SessionRecord = {
      id: 'db-test-1',
      startedAtMs: 1000,
      endedAtMs: null,
      durationMs: 0,
      mode: 'tab',
      startUrl: 'https://example.com',
      startTitle: 'Example',
      mimeType: 'video/webm',
      videoSizeBytes: 0,
      status: 'recording',
    };

    await saveSession(session);
    await appendVideoChunk(session.id, 1, new Blob(['chunk-2'], { type: 'video/webm' }));
    await appendVideoChunk(session.id, 0, new Blob(['chunk-1'], { type: 'video/webm' }));

    const ann: AnnotationRecord = {
      id: 'ann-1',
      sessionId: session.id,
      index: 1,
      createdAtMs: 2500,
      elapsedMs: 1500,
      timestampLabel: '00:01',
      url: 'https://example.com/a',
      pageTitle: 'Page A',
      note: '初始备注',
      box: {
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        viewportWidth: 1280,
        viewportHeight: 720,
        devicePixelRatio: 1,
      },
      screenshotBlob: new Blob(['fake-png'], { type: 'image/png' }),
      screenshotFilename: '01-00m01s.png',
    };
    await addAnnotation(ann);

    const fetched = await getSession(session.id);
    expect(fetched?.status).toBe('recording');

    await updateSession(session.id, { status: 'completed', durationMs: 5000 });
    const sessions = await listSessions();
    expect(sessions.find((s) => s.id === session.id)?.durationMs).toBe(5000);

    const video = await getVideoBlob(session.id, 'video/webm');
    expect(await video?.text()).toBe('chunk-1chunk-2');

    await updateAnnotationNote(ann.id, '更新后的备注');
    const annotations = await listAnnotations(session.id);
    expect(annotations).toHaveLength(1);
    expect(annotations[0].note).toBe('更新后的备注');

    await deleteAnnotation(ann.id);
    expect(await listAnnotations(session.id)).toHaveLength(0);

    await deleteSession(session.id);
    expect(await getSession(session.id)).toBeNull();
    expect(await getVideoBlob(session.id, 'video/webm')).toBeNull();
  });
});
