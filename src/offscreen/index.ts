import { RecordingEngine } from '../recorder/engine';
import type { ExtensionMessage } from '../shared/types';

let engine: RecordingEngine | null = null;
let audioContext: AudioContext | null = null;

async function startCapture(
  sessionId: string,
  streamId: string,
  startedAtMs: number,
): Promise<void> {
  if (engine) {
    await engine.stop();
    engine = null;
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
  });

  if (stream.getAudioTracks().length > 0) {
    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(audioContext.destination);
  }

  engine = new RecordingEngine({
    sessionId,
    stream,
    startedAtMs,
    onExternalStop: () => {
      void chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }).catch(() => {});
    },
  });
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_START_CAPTURE') {
    startCapture(message.sessionId, message.streamId, message.startedAtMs)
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
        if (audioContext) {
          await audioContext.close().catch(() => {});
          audioContext = null;
        }
        sendResponse({ ok: true, data: null });
      })
      .catch((err: unknown) => {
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
        if (audioContext) {
          await audioContext.close().catch(() => {});
          audioContext = null;
        }
        sendResponse({ ok: true, data: result });
      })
      .catch((err: unknown) => {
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
