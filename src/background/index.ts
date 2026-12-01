import type { RecordingResult } from '../recorder/engine';
import { addAnnotation, deleteSession, saveSession, updateSession } from '../shared/db';
import {
  dataUrlToBlob,
  formatElapsedTime,
  formatScreenshotFilename,
  isInjectableWebUrl,
} from '../shared/format';
import type {
  ActiveRecordingState,
  AnnotationDraftPayload,
  AnnotationRecord,
  ExtensionMessage,
  MessageResponse,
  SessionRecord,
} from '../shared/types';

const STATE_STORAGE_KEY = 'pathmark_active_state';
const OFFSCREEN_PATH = 'offscreen.html';

const IDLE_STATE: ActiveRecordingState = {
  status: 'idle',
  sessionId: null,
  mode: null,
  tabId: null,
  windowId: null,
  studioTabId: null,
  startedAtMs: null,
  pausedAtMs: null,
  accumulatedPausedMs: 0,
  annotationCount: 0,
  startUrl: null,
};

let stopPromise: Promise<string | null> | null = null;

async function getState(): Promise<ActiveRecordingState> {
  const stored = await chrome.storage.session.get(STATE_STORAGE_KEY);
  const state = stored[STATE_STORAGE_KEY] as ActiveRecordingState | undefined;
  return state ?? { ...IDLE_STATE };
}

async function setState(next: ActiveRecordingState): Promise<void> {
  await chrome.storage.session.set({ [STATE_STORAGE_KEY]: next });
  await updateActionBadge(next);
  await broadcastState(next);
}

async function updateActionBadge(state: ActiveRecordingState): Promise<void> {
  if (state.status === 'recording') {
    await chrome.action.setBadgeText({ text: 'REC' }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ color: '#EF4444' }).catch(() => {});
  } else if (state.status === 'paused') {
    await chrome.action.setBadgeText({ text: 'II' }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ color: '#F59E0B' }).catch(() => {});
  } else if (state.status === 'stopping') {
    await chrome.action.setBadgeText({ text: '...' }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ color: '#64748B' }).catch(() => {});
  } else {
    await chrome.action.setBadgeText({ text: '' }).catch(() => {});
  }
}

async function ensureContentScriptInTab(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING_CONTENT' } satisfies ExtensionMessage);
  } catch {
    await chrome.scripting
      .executeScript({
        target: { tabId },
        files: ['content.js'],
      })
      .catch(() => {});
  }
}

async function broadcastState(state: ActiveRecordingState): Promise<void> {
  const message: ExtensionMessage = { type: 'STATE_UPDATED', state };
  void chrome.runtime.sendMessage(message).catch(() => {});

  const isLiveSession = state.status === 'recording' || state.status === 'paused';
  if (isLiveSession && state.mode === 'tab' && state.tabId !== null) {
    await ensureContentScriptInTab(state.tabId);
    void chrome.tabs.sendMessage(state.tabId, message).catch(() => {});
    return;
  }

  // In display mode or idle/stopping, notify web tabs so HUD mounts/unmounts immediately
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const tab of tabs) {
    if (tab.id && isInjectableWebUrl(tab.url)) {
      if (isLiveSession) {
        await ensureContentScriptInTab(tab.id);
      }
      void chrome.tabs.sendMessage(tab.id, message).catch(() => {});
    }
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });

  if (existingContexts.length > 0) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Record active tab screen walkthrough via MediaRecorder',
  });
}

async function closeOffscreenDocument(): Promise<void> {
  try {
    const existingContexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    if (existingContexts.length > 0) {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore if already closed
  }
}

async function sendToOffscreenWithRetry<T>(
  message: ExtensionMessage,
  retries = 12,
): Promise<MessageResponse<T>> {
  for (let i = 0; i < retries; i++) {
    try {
      const response = (await chrome.runtime.sendMessage(message)) as MessageResponse<T> | undefined;
      if (response) {
        return response;
      }
    } catch {
      // Offscreen document may still be loading its module listener
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  return { ok: false, error: 'Offscreen recorder did not respond in time' };
}

async function startTabRecording(params: {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  includeMic?: boolean;
}): Promise<ActiveRecordingState> {
  const current = await getState();
  if (current.status !== 'idle') {
    throw new Error('当前已有正在进行的录制任务');
  }

  if (!isInjectableWebUrl(params.url)) {
    throw new Error('仅支持在 http:// 或 https:// 网页中开启标签页标注录制');
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId: params.tabId,
  });

  const sessionId = crypto.randomUUID();
  const startedAtMs = Date.now();

  const session: SessionRecord = {
    id: sessionId,
    startedAtMs,
    endedAtMs: null,
    durationMs: 0,
    mode: 'tab',
    startUrl: params.url,
    startTitle: params.title,
    mimeType: 'video/mp4',
    videoSizeBytes: 0,
    status: 'recording',
  };
  await saveSession(session);

  await ensureOffscreenDocument();
  const startRes = await sendToOffscreenWithRetry<null>({
    type: 'OFFSCREEN_START_CAPTURE',
    sessionId,
    streamId,
    startedAtMs,
    includeMic: Boolean(params.includeMic),
  });

  if (!startRes.ok) {
    await closeOffscreenDocument();
    await updateSession(sessionId, { status: 'completed', endedAtMs: Date.now() }).catch(() => {});
    throw new Error(startRes.error || '无法启动标签页采集');
  }

  const nextState: ActiveRecordingState = {
    status: 'recording',
    sessionId,
    mode: 'tab',
    tabId: params.tabId,
    windowId: params.windowId,
    studioTabId: null,
    startedAtMs,
    pausedAtMs: null,
    accumulatedPausedMs: 0,
    annotationCount: 0,
    startUrl: params.url,
  };
  await setState(nextState);
  return nextState;
}

async function startDisplayRecordingFromStudio(
  params: {
    sessionId: string;
    startedAtMs: number;
    url: string;
    title: string;
  },
  senderTabId?: number,
): Promise<ActiveRecordingState> {
  const current = await getState();
  if (current.status !== 'idle') {
    throw new Error('当前已有正在进行的录制任务');
  }

  const session: SessionRecord = {
    id: params.sessionId,
    startedAtMs: params.startedAtMs,
    endedAtMs: null,
    durationMs: 0,
    mode: 'display',
    startUrl: params.url,
    startTitle: params.title,
    mimeType: 'video/webm',
    videoSizeBytes: 0,
    status: 'recording',
  };
  await saveSession(session);

  const nextState: ActiveRecordingState = {
    status: 'recording',
    sessionId: params.sessionId,
    mode: 'display',
    tabId: null,
    windowId: null,
    studioTabId: senderTabId ?? null,
    startedAtMs: params.startedAtMs,
    pausedAtMs: null,
    accumulatedPausedMs: 0,
    annotationCount: 0,
    startUrl: params.url,
  };
  await setState(nextState);
  return nextState;
}

async function pauseActiveRecording(): Promise<ActiveRecordingState> {
  const state = await getState();
  if (state.status !== 'recording' || !state.sessionId) {
    return state;
  }

  if (state.mode === 'tab') {
    const res = await sendToOffscreenWithRetry<null>({ type: 'OFFSCREEN_PAUSE_CAPTURE' });
    if (!res.ok) {
      throw new Error(res.error || '无法暂停标签页录制');
    }
  } else if (state.studioTabId !== null) {
    const res = (await chrome.tabs.sendMessage(state.studioTabId, {
      type: 'STUDIO_PAUSE_CAPTURE',
    } satisfies ExtensionMessage)) as MessageResponse<null> | undefined;
    if (!res?.ok) {
      throw new Error(res?.error || '无法暂停屏幕录制');
    }
  } else {
    const res = (await chrome.runtime.sendMessage({
      type: 'STUDIO_PAUSE_CAPTURE',
    } satisfies ExtensionMessage)) as MessageResponse<null> | undefined;
    if (!res?.ok) {
      throw new Error(res?.error || '无法暂停屏幕录制');
    }
  }

  const nextState: ActiveRecordingState = {
    ...state,
    status: 'paused',
    pausedAtMs: Date.now(),
  };
  await setState(nextState);
  return nextState;
}

async function resumeActiveRecording(): Promise<ActiveRecordingState> {
  const state = await getState();
  if (state.status !== 'paused' || !state.sessionId) {
    return state;
  }

  if (state.mode === 'tab') {
    const res = await sendToOffscreenWithRetry<null>({ type: 'OFFSCREEN_RESUME_CAPTURE' });
    if (!res.ok) {
      throw new Error(res.error || '无法继续标签页录制');
    }
  } else if (state.studioTabId !== null) {
    const res = (await chrome.tabs.sendMessage(state.studioTabId, {
      type: 'STUDIO_RESUME_CAPTURE',
    } satisfies ExtensionMessage)) as MessageResponse<null> | undefined;
    if (!res?.ok) {
      throw new Error(res?.error || '无法继续屏幕录制');
    }
  } else {
    const res = (await chrome.runtime.sendMessage({
      type: 'STUDIO_RESUME_CAPTURE',
    } satisfies ExtensionMessage)) as MessageResponse<null> | undefined;
    if (!res?.ok) {
      throw new Error(res?.error || '无法继续屏幕录制');
    }
  }

  const pausedDelta = state.pausedAtMs !== null ? Math.max(0, Date.now() - state.pausedAtMs) : 0;
  const nextState: ActiveRecordingState = {
    ...state,
    status: 'recording',
    pausedAtMs: null,
    accumulatedPausedMs: (state.accumulatedPausedMs || 0) + pausedDelta,
  };
  await setState(nextState);
  return nextState;
}

async function finalizeSession(result: RecordingResult): Promise<string> {
  const state = await getState();
  const activeStudioTabId = state.studioTabId;

  await updateSession(result.sessionId, {
    endedAtMs: Date.now(),
    durationMs: result.durationMs,
    mimeType: result.mimeType,
    videoSizeBytes: result.videoSizeBytes,
    status: 'completed',
  });

  await setState({ ...IDLE_STATE });
  await closeOffscreenDocument();

  if (activeStudioTabId !== null) {
    await chrome.tabs.remove(activeStudioTabId).catch(() => {});
  }

  const reviewUrl = chrome.runtime.getURL(`review.html?sessionId=${encodeURIComponent(result.sessionId)}`);
  await chrome.tabs.create({ url: reviewUrl, active: true });
  return result.sessionId;
}

async function discardActiveRecording(): Promise<void> {
  const state = await getState();
  if (state.status === 'idle' || !state.sessionId) {
    await setState({ ...IDLE_STATE });
    await closeOffscreenDocument();
    return;
  }

  const sessionIdToDelete = state.sessionId;
  const activeStudioTabId = state.studioTabId;

  await setState({ ...state, status: 'stopping' });

  if (state.mode === 'tab') {
    await sendToOffscreenWithRetry<null>({ type: 'OFFSCREEN_DISCARD_CAPTURE' }, 5).catch(() => {});
  } else if (activeStudioTabId !== null) {
    await chrome.tabs
      .sendMessage(activeStudioTabId, { type: 'STUDIO_DISCARD_CAPTURE' } satisfies ExtensionMessage)
      .catch(() => {});
  } else {
    await chrome.runtime
      .sendMessage({ type: 'STUDIO_DISCARD_CAPTURE' } satisfies ExtensionMessage)
      .catch(() => {});
  }

  await deleteSession(sessionIdToDelete).catch(() => {});
  await setState({ ...IDLE_STATE });
  await closeOffscreenDocument();

  if (activeStudioTabId !== null) {
    await chrome.tabs.remove(activeStudioTabId).catch(() => {});
  }
}

async function stopActiveRecording(): Promise<string | null> {
  if (stopPromise) {
    return stopPromise;
  }

  stopPromise = (async () => {
    try {
      const state = await getState();
      if (state.status === 'idle' || !state.sessionId) {
        return null;
      }

      await setState({ ...state, status: 'stopping' });

      if (state.mode === 'tab') {
        const res = await sendToOffscreenWithRetry<RecordingResult>({
          type: 'OFFSCREEN_STOP_CAPTURE',
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        return await finalizeSession(res.data);
      }

      // Display mode: ask studio tab to finish & trigger RECORDING_FINISHED
      if (state.studioTabId !== null) {
        await chrome.tabs.sendMessage(state.studioTabId, {
          type: 'STUDIO_STOP_CAPTURE',
        } satisfies ExtensionMessage).catch(() => {});
      } else {
        await chrome.runtime.sendMessage({
          type: 'STUDIO_STOP_CAPTURE',
        } satisfies ExtensionMessage).catch(() => {});
      }
      return state.sessionId;
    } finally {
      stopPromise = null;
    }
  })();

  return stopPromise;
}

async function captureVisibleTabCleanly(windowId?: number): Promise<string> {
  try {
    const targetWindowId = windowId ?? chrome.windows.WINDOW_ID_CURRENT;
    const dataUrl = await chrome.tabs.captureVisibleTab(targetWindowId, { format: 'png' });
    if (dataUrl) {
      return dataUrl;
    }
  } catch {
    // Fallback below
  }

  const fallback = (await chrome.runtime.sendMessage({
    type: 'CAPTURE_STREAM_FRAME',
  } satisfies ExtensionMessage)) as MessageResponse<string> | undefined;

  if (fallback?.ok && fallback.data) {
    return fallback.data;
  }

  throw new Error('无法捕获当前页面截图');
}

async function saveAnnotationRecord(
  payload: AnnotationDraftPayload,
  senderTab?: chrome.tabs.Tab,
): Promise<AnnotationRecord> {
  const state = await getState();
  if ((state.status !== 'recording' && state.status !== 'paused') || !state.sessionId) {
    throw new Error('当前没有正在进行的录制会话');
  }

  const nextIndex = state.annotationCount + 1;
  const elapsedMs = Math.max(0, Math.round(payload.elapsedMs));
  const timestampLabel = formatElapsedTime(elapsedMs);
  const screenshotFilename = formatScreenshotFilename(nextIndex, elapsedMs);
  const screenshotBlob = dataUrlToBlob(payload.screenshotDataUrl);

  const record: AnnotationRecord = {
    id: crypto.randomUUID(),
    sessionId: state.sessionId,
    index: nextIndex,
    createdAtMs: Date.now(),
    elapsedMs,
    timestampLabel,
    url: payload.url || senderTab?.url || '',
    pageTitle: payload.pageTitle || senderTab?.title || '',
    note: payload.note.trim(),
    box: payload.box,
    ...(payload.extraBoxes && payload.extraBoxes.length > 0 ? { extraBoxes: payload.extraBoxes } : {}),
    ...(payload.blurBoxes && payload.blurBoxes.length > 0 ? { blurBoxes: payload.blurBoxes } : {}),
    ...(payload.domContext ? { domContext: payload.domContext } : {}),
    screenshotBlob,
    screenshotFilename,
  };

  await addAnnotation(record);

  await setState({
    ...state,
    annotationCount: nextIndex,
  });

  return record;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void getState().then((state) => {
    const isLive = state.status === 'recording' || state.status === 'paused';
    if (isLive && state.mode === 'tab' && state.tabId === tabId) {
      void stopActiveRecording().catch(() => {
        void setState({ ...IDLE_STATE });
        void closeOffscreenDocument();
      });
    }
    if (state.studioTabId !== null && tabId === state.studioTabId) {
      if (isLive && state.mode === 'display') {
        void setState({ ...IDLE_STATE });
      }
    }
  });
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== 'toggle-annotation') return;
  void getState().then(async (state) => {
    if (state.status !== 'recording' && state.status !== 'paused') return;
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id) return;
    if (state.mode === 'tab' && state.tabId !== activeTab.id) return;
    await ensureContentScriptInTab(activeTab.id);
    await chrome.tabs
      .sendMessage(activeTab.id, { type: 'TOGGLE_ANNOTATION_OVERLAY' } satisfies ExtensionMessage)
      .catch(() => {});
  });
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  const handle = async (): Promise<unknown> => {
    switch (message.type) {
      case 'GET_RECORDING_STATE':
        return await getState();

      case 'GET_CONTENT_CONTEXT':
        return {
          state: await getState(),
          tabId: sender.tab?.id ?? null,
        };

      case 'START_TAB_RECORDING':
        return await startTabRecording(message);

      case 'OPEN_DISPLAY_STUDIO': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const params = new URLSearchParams();
        if (activeTab?.id) params.set('returnTabId', String(activeTab.id));
        if (activeTab?.url) params.set('returnUrl', activeTab.url);
        if (activeTab?.title) params.set('returnTitle', activeTab.title);
        if (message.grantMic) params.set('grantMic', '1');
        const studioUrl = chrome.runtime.getURL(`studio.html?${params.toString()}`);
        const tab = await chrome.tabs.create({ url: studioUrl, active: true });
        return { studioTabId: tab.id ?? null };
      }

      case 'START_DISPLAY_RECORDING_FROM_STUDIO':
        return await startDisplayRecordingFromStudio(message, sender.tab?.id);

      case 'PAUSE_RECORDING':
        return await pauseActiveRecording();

      case 'RESUME_RECORDING':
        return await resumeActiveRecording();

      case 'STOP_RECORDING':
        return await stopActiveRecording();

      case 'DISCARD_RECORDING':
        await discardActiveRecording();
        return null;

      case 'RECORDING_FINISHED':
        return await finalizeSession({
          sessionId: message.sessionId,
          durationMs: message.durationMs,
          mimeType: message.mimeType,
          videoSizeBytes: message.videoSizeBytes,
        });

      case 'CAPTURE_VISIBLE_TAB':
        return await captureVisibleTabCleanly(sender.tab?.windowId);

      case 'SAVE_ANNOTATION': {
        const record = await saveAnnotationRecord(message.payload, sender.tab);
        return {
          id: record.id,
          index: record.index,
          timestampLabel: record.timestampLabel,
        };
      }

      default:
        return null;
    }
  };

  // Ignore messages intended exclusively for offscreen/studio/content listeners
  if (
    message.type === 'OFFSCREEN_START_CAPTURE' ||
    message.type === 'OFFSCREEN_PAUSE_CAPTURE' ||
    message.type === 'OFFSCREEN_RESUME_CAPTURE' ||
    message.type === 'OFFSCREEN_STOP_CAPTURE' ||
    message.type === 'OFFSCREEN_DISCARD_CAPTURE' ||
    message.type === 'STUDIO_PAUSE_CAPTURE' ||
    message.type === 'STUDIO_RESUME_CAPTURE' ||
    message.type === 'STUDIO_STOP_CAPTURE' ||
    message.type === 'STUDIO_DISCARD_CAPTURE' ||
    message.type === 'CAPTURE_STREAM_FRAME' ||
    message.type === 'PING_CONTENT' ||
    message.type === 'TOGGLE_ANNOTATION_OVERLAY' ||
    message.type === 'STATE_UPDATED'
  ) {
    return false;
  }

  handle()
    .then((data) => sendResponse({ ok: true, data } satisfies MessageResponse))
    .catch((err: unknown) => {
      const error = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, error } satisfies MessageResponse);
    });

  return true;
});
