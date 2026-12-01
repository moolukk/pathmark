import { RecordingEngine } from '../recorder/engine';
import type { ExtensionMessage } from '../shared/types';

let engine: RecordingEngine | null = null;
let audioContext: AudioContext | null = null;
let micStream: MediaStream | null = null;

async function startCapture(
  sessionId: string,
  streamId: string,
  startedAtMs: number,
  includeMic = false,
): Promise<void> {
  if (engine) {
    await engine.stop();
    engine = null;
  }

  const tabStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
  });

  const combinedStream = new MediaStream([...tabStream.getVideoTracks()]);

  if (includeMic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      for (const track of micStream.getAudioTracks()) {
        combinedStream.addTrack(track);
      }
    } catch (err) {
      console.warn('[PathMark] Microphone unavailable in offscreen capture, continuing video-only:', err);
      micStream = null;
    }
  }

  engine = new RecordingEngine({
    sessionId,
    stream: combinedStream,
    startedAtMs,
    onExternalStop: () => {
      void chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }).catch(() => {});
    },
  });
}

function cleanupMicStream(): void {
  if (micStream) {
    for (const track of micStream.getTracks()) {
      track.stop();
    }
    micStream = null;
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_START_CAPTURE') {
    startCapture(message.sessionId, message.streamId, message.startedAtMs, Boolean(message.includeMic))
      .then(() => {
        sendResponse({ ok: true, data: null });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: msg });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_PAUSE_CAPTURE') {
    if (!engine) {
      sendResponse({ ok: false, error: 'No active offscreen recording' });
      return false;
    }
    engine.pause();
    sendResponse({ ok: true, data: null });
    return false;
  }

  if (message.type === 'OFFSCREEN_RESUME_CAPTURE') {
    if (!engine) {
      sendResponse({ ok: false, error: 'No active offscreen recording' });
      return false;
    }
    engine.resume();
    sendResponse({ ok: true, data: null });
    return false;
  }

  if (message.type === 'OFFSCREEN_DISCARD_CAPTURE') {
    const active = engine;
    engine = null;
    Promise.resolve(active ? active.stop() : null)
      .then(async () => {
        cleanupMicStream();
        if (audioContext) {
          await audioContext.close().catch(() => {});
          audioContext = null;
        }
        sendResponse({ ok: true, data: null });
      })
      .catch((err: unknown) => {
        cleanupMicStream();
        const msg = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: msg });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_STOP_CAPTURE') {
    if (!engine) {
      sendResponse({ ok: false, error: 'No active offscreen recording' });
      return false;
    }
    const active = engine;
    engine = null;
    active
      .stop()
      .then(async (result) => {
        cleanupMicStream();
        if (audioContext) {
          await audioContext.close().catch(() => {});
          audioContext = null;
        }
        sendResponse({ ok: true, data: result });
      })
      .catch((err: unknown) => {
        cleanupMicStream();
        const msg = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: msg });
      });
    return true;
  }

  if (message.type === 'CAPTURE_STREAM_FRAME') {
    const dataUrl = engine?.captureFrameDataUrl() ?? null;
    if (dataUrl) {
      sendResponse({ ok: true, data: dataUrl });
    } else {
      sendResponse({ ok: false, error: 'Stream frame unavailable' });
    }
    return false;
  }

  return false;
});
