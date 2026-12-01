import { RecordingEngine } from '../recorder/engine';
import type { ExtensionMessage, MessageResponse } from '../shared/types';

const startBtn = document.getElementById('startBtn') as HTMLButtonElement;
const pauseBtn = document.getElementById('pauseBtn') as HTMLButtonElement;
const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement;
const discardBtn = document.getElementById('discardBtn') as HTMLButtonElement;
const includeAudio = document.getElementById('includeAudio') as HTMLInputElement;
const statusText = document.getElementById('statusText') as HTMLDivElement;

const params = new URLSearchParams(window.location.search);
const returnTabIdRaw = params.get('returnTabId');
const returnTabId = returnTabIdRaw ? Number(returnTabIdRaw) : null;
const returnUrl = params.get('returnUrl') || 'about:blank';
const returnTitle = params.get('returnTitle') || '';

let engine: RecordingEngine | null = null;
let finalizing = false;
let isPaused = false;

function syncPauseUi(paused: boolean): void {
  isPaused = paused;
  pauseBtn.textContent = paused ? '继续录制' : '暂停录制';
  if (paused) {
    setStatus('录制已暂停，点击“继续录制”或通过页面悬浮条恢复。', 'normal');
  } else {
    setStatus('正在录制中… 你可以切回目标页面使用 Alt+A 随时标注。', 'recording');
  }
}

function setStatus(msg: string, variant: 'normal' | 'error' | 'recording' = 'normal'): void {
  statusText.textContent = msg;
  statusText.className = variant === 'normal' ? 'status' : `status ${variant}`;
}

async function finishRecording(): Promise<void> {
  if (!engine || finalizing) return;
  finalizing = true;
  stopBtn.disabled = true;
  setStatus('正在保存视频与结构化数据…');

  try {
    const result = await engine.stop();
    engine = null;
    await chrome.runtime.sendMessage({
      type: 'RECORDING_FINISHED',
      sessionId: result.sessionId,
      durationMs: result.durationMs,
      mimeType: result.mimeType,
      videoSizeBytes: result.videoSizeBytes,
    } satisfies ExtensionMessage);
  } catch (err) {
    finalizing = false;
    stopBtn.disabled = false;
    setStatus(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  setStatus('请在浏览器选择器中选定屏幕、窗口或标签页…');

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 30, max: 60 },
      },
      audio: includeAudio.checked,
    });

    const sessionId = crypto.randomUUID();
    const startedAtMs = Date.now();

    engine = new RecordingEngine({
      sessionId,
      stream,
      startedAtMs,
      onExternalStop: () => {
        void finishRecording();
      },
    });

    const res = (await chrome.runtime.sendMessage({
      type: 'START_DISPLAY_RECORDING_FROM_STUDIO',
      sessionId,
      startedAtMs,
      url: returnUrl,
      title: returnTitle,
    } satisfies ExtensionMessage)) as MessageResponse<unknown>;

    if (!res?.ok) {
      throw new Error(res?.error || '无法注册录制会话');
    }

    startBtn.hidden = true;
    pauseBtn.hidden = false;
    stopBtn.hidden = false;
    discardBtn.hidden = false;
    syncPauseUi(false);

    if (returnTabId && Number.isFinite(returnTabId)) {
      await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
    }
  } catch (err) {
    startBtn.disabled = false;
    const message = err instanceof Error ? err.message : String(err);
    setStatus(`未开始录制：${message}`, 'error');
  }
});

pauseBtn.addEventListener('click', () => {
  if (!engine || finalizing) return;
  const type = isPaused ? 'RESUME_RECORDING' : 'PAUSE_RECORDING';
  void chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
});

stopBtn.addEventListener('click', () => {
  void finishRecording();
});

discardBtn.addEventListener('click', () => {
  if (!engine || finalizing) return;
  void chrome.runtime.sendMessage({ type: 'DISCARD_RECORDING' } satisfies ExtensionMessage);
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message.type === 'STUDIO_DISCARD_CAPTURE') {
    finalizing = true;
    const active = engine;
    engine = null;
    Promise.resolve(active ? active.stop() : null)
      .then(() => sendResponse({ ok: true, data: null }))
      .catch(() => sendResponse({ ok: true, data: null }));
    return true;
  }

  if (message.type === 'STUDIO_PAUSE_CAPTURE') {
    if (!engine) {
      sendResponse({ ok: false, error: 'No active studio recording' });
      return false;
    }
    engine.pause();
    syncPauseUi(true);
    sendResponse({ ok: true, data: null });
    return false;
  }

  if (message.type === 'STUDIO_RESUME_CAPTURE') {
    if (!engine) {
      sendResponse({ ok: false, error: 'No active studio recording' });
      return false;
    }
    engine.resume();
    syncPauseUi(false);
    sendResponse({ ok: true, data: null });
    return false;
  }

  if (message.type === 'STUDIO_STOP_CAPTURE') {
    void finishRecording().then(() => sendResponse({ ok: true, data: null }));
    return true;
  }

  if (message.type === 'CAPTURE_STREAM_FRAME') {
    const frame = engine?.captureFrameDataUrl() ?? null;
    if (frame) {
      sendResponse({ ok: true, data: frame });
    } else {
      sendResponse({ ok: false, error: 'Stream frame unavailable' });
    }
    return false;
  }

  return false;
});
