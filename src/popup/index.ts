import { listSessions } from '../shared/db';
import { computeActiveElapsedMs, formatElapsedTime, isInjectableWebUrl } from '../shared/format';
import type { ActiveRecordingState, ExtensionMessage, MessageResponse } from '../shared/types';

const idlePanel = document.getElementById('idlePanel') as HTMLDivElement;
const recordingPanel = document.getElementById('recordingPanel') as HTMLDivElement;
const startTabBtn = document.getElementById('startTabBtn') as HTMLButtonElement;
const startDisplayBtn = document.getElementById('startDisplayBtn') as HTMLButtonElement;
const includeMicToggle = document.getElementById('includeMicToggle') as HTMLInputElement;
const triggerAnnotateBtn = document.getElementById('triggerAnnotateBtn') as HTMLButtonElement;
const togglePauseBtn = document.getElementById('togglePauseBtn') as HTMLButtonElement;
const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement;
const discardBtn = document.getElementById('discardBtn') as HTMLButtonElement;
const openReviewBtn = document.getElementById('openReviewBtn') as HTMLButtonElement;
const errorBox = document.getElementById('errorBox') as HTMLDivElement;
const recTimer = document.getElementById('recTimer') as HTMLSpanElement;
const recCount = document.getElementById('recCount') as HTMLSpanElement;
const recUrl = document.getElementById('recUrl') as HTMLDivElement;
const historyList = document.getElementById('historyList') as HTMLDivElement;

let timerHandle: number | null = null;
let currentState: ActiveRecordingState | null = null;

function showError(msg: string): void {
  errorBox.textContent = msg;
  errorBox.style.display = 'block';
}

function clearError(): void {
  errorBox.textContent = '';
  errorBox.style.display = 'none';
}

function renderState(state: ActiveRecordingState): void {
  currentState = state;
  if (timerHandle !== null) {
    window.clearInterval(timerHandle);
    timerHandle = null;
  }

  if ((state.status === 'recording' || state.status === 'paused') && state.startedAtMs) {
    idlePanel.hidden = true;
    recordingPanel.hidden = false;
    recCount.textContent = `${state.annotationCount} 处标注`;
    recUrl.textContent = state.startUrl || '';
    const isPaused = state.status === 'paused';
    togglePauseBtn.textContent = isPaused ? '继续录制' : '暂停录制';
    togglePauseBtn.style.background = isPaused ? 'rgba(254, 243, 199, 0.72)' : 'rgba(255, 255, 255, 0.58)';
    togglePauseBtn.style.color = isPaused ? '#92400e' : '#1e293b';
    togglePauseBtn.style.borderColor = isPaused ? 'rgba(217, 119, 6, 0.35)' : 'rgba(15, 23, 42, 0.1)';

    const updateClock = () => {
      const formatted = formatElapsedTime(computeActiveElapsedMs(state));
      recTimer.textContent = isPaused ? `${formatted} (已暂停)` : formatted;
    };
    updateClock();
    if (!isPaused) {
      timerHandle = window.setInterval(updateClock, 300);
    }
  } else {
    idlePanel.hidden = false;
    recordingPanel.hidden = true;
  }
}

async function renderHistory(): Promise<void> {
  const sessions = await listSessions();
  const completed = sessions.filter((s) => s.status === 'completed').slice(0, 4);
  if (completed.length === 0) {
    historyList.innerHTML = '<div class="empty">暂无历史录制</div>';
    return;
  }

  historyList.innerHTML = '';
  for (const session of completed) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';

    const urlSpan = document.createElement('span');
    urlSpan.className = 'history-url';
    urlSpan.textContent = session.startUrl.replace(/^https?:\/\//, '');

    const timeSpan = document.createElement('span');
    timeSpan.className = 'history-time';
    timeSpan.textContent = formatElapsedTime(session.durationMs);

    btn.append(urlSpan, timeSpan);
    btn.addEventListener('click', () => {
      const url = chrome.runtime.getURL(`review.html?sessionId=${encodeURIComponent(session.id)}`);
      void chrome.tabs.create({ url, active: true });
      window.close();
    });
    historyList.appendChild(btn);
  }
}

const MIC_PREF_KEY = 'pathmark_include_mic';

void chrome.storage.local.get(MIC_PREF_KEY).then((data) => {
  includeMicToggle.checked = Boolean(data[MIC_PREF_KEY]);
});

includeMicToggle.addEventListener('change', () => {
  void chrome.storage.local.set({ [MIC_PREF_KEY]: includeMicToggle.checked });
});

async function isMicPermissionGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return status.state === 'granted';
  } catch {
    return false;
  }
}

startTabBtn.addEventListener('click', async () => {
  clearError();
  startTabBtn.disabled = true;
  startTabBtn.textContent = '正在启动录制…';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.windowId) {
      throw new Error('未找到当前活动标签页');
    }
    if (!isInjectableWebUrl(tab.url)) {
      throw new Error('当前页面为浏览器内置页，请切换到 http:// 或 https:// 网页后再开始录制（或使用下方“录制屏幕/窗口”）。');
    }

    const wantMic = includeMicToggle.checked;
    if (wantMic && !(await isMicPermissionGranted())) {
      await chrome.runtime.sendMessage({
        type: 'OPEN_DISPLAY_STUDIO',
        grantMic: true,
      } satisfies ExtensionMessage);
      window.close();
      return;
    }

    const res = (await chrome.runtime.sendMessage({
      type: 'START_TAB_RECORDING',
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url || '',
      title: tab.title || '',
      includeMic: wantMic,
    } satisfies ExtensionMessage)) as MessageResponse<ActiveRecordingState>;

    if (!res?.ok) {
      throw new Error(res?.error || '启动录制失败');
    }

    window.close();
  } catch (err) {
    startTabBtn.disabled = false;
    startTabBtn.textContent = '开始录制当前标签页';
    showError(err instanceof Error ? err.message : String(err));
  }
});

startDisplayBtn.addEventListener('click', async () => {
  clearError();
  await chrome.runtime.sendMessage({ type: 'OPEN_DISPLAY_STUDIO' } satisfies ExtensionMessage);
  window.close();
});

triggerAnnotateBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    await chrome.tabs
      .sendMessage(tab.id, { type: 'TOGGLE_ANNOTATION_OVERLAY' } satisfies ExtensionMessage)
      .catch(() => {});
  }
  window.close();
});

togglePauseBtn.addEventListener('click', async () => {
  if (!currentState) return;
  const type = currentState.status === 'paused' ? 'RESUME_RECORDING' : 'PAUSE_RECORDING';
  await chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
});

stopBtn.addEventListener('click', async () => {
  stopBtn.disabled = true;
  stopBtn.textContent = '正在生成导出台…';
  await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' } satisfies ExtensionMessage);
  window.close();
});

discardBtn.addEventListener('click', async () => {
  discardBtn.disabled = true;
  stopBtn.disabled = true;
  discardBtn.textContent = '正在放弃…';
  await chrome.runtime.sendMessage({ type: 'DISCARD_RECORDING' } satisfies ExtensionMessage);
  window.close();
});

openReviewBtn.addEventListener('click', () => {
  const url = chrome.runtime.getURL('review.html');
  void chrome.tabs.create({ url, active: true });
  window.close();
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === 'STATE_UPDATED') {
    renderState(message.state);
  }
});

void chrome.runtime
  .sendMessage({ type: 'GET_RECORDING_STATE' } satisfies ExtensionMessage)
  .then((res: MessageResponse<ActiveRecordingState> | undefined) => {
    if (res?.ok && res.data) {
      renderState(res.data);
    }
  });

void renderHistory();
