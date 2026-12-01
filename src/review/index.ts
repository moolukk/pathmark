import {
  deleteAnnotation,
  deleteSession,
  getSession,
  getVideoBlob,
  listAnnotations,
  listSessions,
  updateAnnotationNote,
} from '../shared/db';
import { buildExportBundle } from '../shared/exporter';
import {
  formatElapsedTime,
  formatFileStamp,
  formatReadableDateTime,
  getVideoFileExtension,
} from '../shared/format';
import { generateWalkthroughMarkdown } from '../shared/markdown';
import type { AnnotationRecord, SessionRecord } from '../shared/types';
import { ensureWebmDuration } from '../shared/webm';

const sessionSelect = document.getElementById('sessionSelect') as HTMLSelectElement;
const exportZipBtn = document.getElementById('exportZipBtn') as HTMLButtonElement;
const copyMdBtn = document.getElementById('copyMdBtn') as HTMLButtonElement;
const downloadMdBtn = document.getElementById('downloadMdBtn') as HTMLButtonElement;
const downloadVideoBtn = document.getElementById('downloadVideoBtn') as HTMLButtonElement;
const deleteSessionBtn = document.getElementById('deleteSessionBtn') as HTMLButtonElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const workspace = document.getElementById('workspace') as HTMLDivElement;
const videoPlayer = document.getElementById('videoPlayer') as HTMLVideoElement;
const metaRow = document.getElementById('metaRow') as HTMLDivElement;
const markdownPreview = document.getElementById('markdownPreview') as HTMLPreElement;
const annCount = document.getElementById('annCount') as HTMLSpanElement;
const timelineList = document.getElementById('timelineList') as HTMLDivElement;
const lightbox = document.getElementById('lightbox') as HTMLDivElement;
const lightboxImg = document.getElementById('lightboxImg') as HTMLImageElement;

let currentSession: SessionRecord | null = null;
let currentAnnotations: AnnotationRecord[] = [];
let currentVideoBlob: Blob | null = null;
let objectUrls: string[] = [];

function revokeObjectUrls(): void {
  for (const url of objectUrls) {
    URL.revokeObjectURL(url);
  }
  objectUrls = [];
}

function trackObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  objectUrls.push(url);
  return url;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function refreshMarkdown(): void {
  if (!currentSession) return;
  markdownPreview.textContent = generateWalkthroughMarkdown(currentSession, currentAnnotations);
}

function setButtonsEnabled(enabled: boolean): void {
  exportZipBtn.disabled = !enabled;
  copyMdBtn.disabled = !enabled;
  downloadMdBtn.disabled = !enabled;
  downloadVideoBtn.disabled = !enabled || !currentVideoBlob;
  deleteSessionBtn.disabled = !enabled;
}

function renderMetadata(session: SessionRecord, videoBlob: Blob | null): void {
  metaRow.innerHTML = '';
  const items: [string, string][] = [
    ['录制时间', formatReadableDateTime(session.startedAtMs)],
    ['总时长', formatElapsedTime(session.durationMs)],
    ['模式', session.mode === 'tab' ? '当前标签页' : '屏幕/窗口'],
    ['视频大小', videoBlob ? formatBytes(videoBlob.size) : '无视频流'],
    ['起点页面', session.startUrl],
  ];

  for (const [label, value] of items) {
    const span = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    span.append(strong, document.createTextNode(value));
    metaRow.appendChild(span);
  }
}

function seekVideoToMs(elapsedMs: number): void {
  const targetSeconds = Math.max(0, elapsedMs / 1000);
  const performSeek = () => {
    videoPlayer.currentTime = targetSeconds;
    void videoPlayer.play().catch(() => {});
  };
  if (videoPlayer.readyState >= 1) {
    performSeek();
  } else {
    videoPlayer.addEventListener('loadedmetadata', performSeek, { once: true });
  }
}

function renderTimeline(): void {
  annCount.textContent = String(currentAnnotations.length);
  timelineList.innerHTML = '';

  if (currentAnnotations.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'color: #64748b; font-size: 13px; padding: 12px 0;';
    empty.textContent = '本次走查没有添加框选标注。';
    timelineList.appendChild(empty);
    return;
  }

  currentAnnotations.forEach((ann, idx) => {
    const displayOrder = idx + 1;
    const card = document.createElement('div');
    card.className = 'ann-card';

    const top = document.createElement('div');
    top.className = 'ann-top';

    const left = document.createElement('div');
    left.className = 'ann-left';

    const idxBadge = document.createElement('span');
    idxBadge.className = 'ann-index';
    idxBadge.textContent = `#${displayOrder}`;

    const timeBtn = document.createElement('button');
    timeBtn.type = 'button';
    timeBtn.className = 'time-btn';
    timeBtn.textContent = `▶ ${ann.timestampLabel}`;
    timeBtn.title = '跳转到该时刻视频画面';
    timeBtn.addEventListener('click', () => {
      seekVideoToMs(ann.elapsedMs);
    });

    left.append(idxBadge, timeBtn);

    const actions = document.createElement('div');
    actions.className = 'ann-actions';

    const copyShotBtn = document.createElement('button');
    copyShotBtn.type = 'button';
    copyShotBtn.className = 'ann-action copy-shot-btn';
    copyShotBtn.textContent = '复制截图';
    copyShotBtn.title = '复制高清红框 PNG 到剪贴板（Cmd+V 直接粘贴）';
    copyShotBtn.addEventListener('click', async () => {
      try {
        const pngBlob =
          ann.screenshotBlob.type === 'image/png'
            ? ann.screenshotBlob
            : new Blob([await ann.screenshotBlob.arrayBuffer()], { type: 'image/png' });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        copyShotBtn.textContent = '已复制';
        window.setTimeout(() => {
          copyShotBtn.textContent = '复制截图';
        }, 1500);
      } catch {
        triggerDownload(ann.screenshotBlob, ann.screenshotFilename);
        copyShotBtn.textContent = '已下载';
        window.setTimeout(() => {
          copyShotBtn.textContent = '复制截图';
        }, 1500);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ann-del';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      await deleteAnnotation(ann.id);
      currentAnnotations = currentAnnotations.filter((item) => item.id !== ann.id);
      annCount.textContent = String(currentAnnotations.length);
      renderTimeline();
      refreshMarkdown();
    });

    actions.append(copyShotBtn, delBtn);
    top.append(left, actions);

    const urlDiv = document.createElement('div');
    urlDiv.className = 'ann-url';
    urlDiv.textContent = ann.url;

    const img = document.createElement('img');
    img.className = 'ann-shot';
    const shotUrl = trackObjectUrl(ann.screenshotBlob);
    img.src = shotUrl;
    img.alt = `#${displayOrder} ${ann.timestampLabel}`;
    img.addEventListener('click', () => {
      lightboxImg.src = shotUrl;
      lightbox.classList.add('open');
    });

    const noteInput = document.createElement('textarea');
    noteInput.className = 'ann-note';
    noteInput.value = ann.note;
    noteInput.addEventListener('input', () => {
      ann.note = noteInput.value.trim();
      refreshMarkdown();
    });
    noteInput.addEventListener('change', async () => {
      const updated = noteInput.value.trim();
      ann.note = updated;
      await updateAnnotationNote(ann.id, updated);
      refreshMarkdown();
    });

    const coords = document.createElement('div');
    coords.className = 'ann-coords';
    const extraCount = ann.extraBoxes?.length ?? 0;
    const blurCount = ann.blurBoxes?.length ?? 0;
    const extraInfo = [
      extraCount > 0 ? `共 ${extraCount + 1} 框` : '',
      blurCount > 0 ? `${blurCount} 处打码` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    coords.textContent = `红框: x=${ann.box.x}, y=${ann.box.y}, ${ann.box.width}×${ann.box.height} (视口 ${ann.box.viewportWidth}×${ann.box.viewportHeight})${extraInfo ? ` · ${extraInfo}` : ''}`;

    card.append(top, urlDiv, img, noteInput, coords);
    if (ann.domContext) {
      const domDiv = document.createElement('div');
      domDiv.className = 'ann-dom';
      domDiv.textContent = `元素: <${ann.domContext.tag}> ${ann.domContext.selector}${ann.domContext.text ? ` · "${ann.domContext.text}"` : ''}`;
      card.appendChild(domDiv);
    }
    timelineList.appendChild(card);
  });
}

async function loadSession(sessionId: string): Promise<void> {
  revokeObjectUrls();
  videoPlayer.removeAttribute('src');
  videoPlayer.load();

  const session = await getSession(sessionId);
  if (!session) {
    workspace.hidden = true;
    emptyState.hidden = false;
    setButtonsEnabled(false);
    return;
  }

  const annotations = await listAnnotations(sessionId);
  const rawVideoBlob = await getVideoBlob(sessionId, session.mimeType);
  const fixedVideoBlob = rawVideoBlob
    ? await ensureWebmDuration(rawVideoBlob, session.durationMs)
    : null;

  currentSession = session;
  currentAnnotations = annotations;
  currentVideoBlob = fixedVideoBlob;

  emptyState.hidden = true;
  workspace.hidden = false;

  if (fixedVideoBlob && fixedVideoBlob.size > 0) {
    videoPlayer.src = trackObjectUrl(fixedVideoBlob);
  }

  renderMetadata(session, fixedVideoBlob);
  renderTimeline();
  refreshMarkdown();
  setButtonsEnabled(true);
}

async function init(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const requestedId = params.get('sessionId');
  const sessions = await listSessions();

  sessionSelect.innerHTML = '';
  if (sessions.length === 0) {
    workspace.hidden = true;
    emptyState.hidden = false;
    setButtonsEnabled(false);
    return;
  }

  for (const s of sessions) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${formatReadableDateTime(s.startedAtMs)} · ${formatElapsedTime(s.durationMs)} · ${s.startUrl.replace(/^https?:\/\//, '').slice(0, 36)}`;
    sessionSelect.appendChild(opt);
  }

  const initialId =
    requestedId && sessions.some((s) => s.id === requestedId) ? requestedId : sessions[0].id;
  sessionSelect.value = initialId;
  await loadSession(initialId);
}

sessionSelect.addEventListener('change', () => {
  const id = sessionSelect.value;
  if (id) {
    const url = new URL(window.location.href);
    url.searchParams.set('sessionId', id);
    window.history.replaceState(null, '', url.toString());
    void loadSession(id);
  }
});

exportZipBtn.addEventListener('click', async () => {
  if (!currentSession) return;
  exportZipBtn.disabled = true;
  exportZipBtn.textContent = '正在打包 ZIP…';
  try {
    const bundle = await buildExportBundle(currentSession, currentAnnotations, currentVideoBlob);
    triggerDownload(bundle.zipBlob, bundle.zipFilename);
  } finally {
    exportZipBtn.disabled = false;
    exportZipBtn.textContent = '导出 ZIP 包（视频 + MD + 截图）';
  }
});

copyMdBtn.addEventListener('click', async () => {
  if (!currentSession) return;
  const md = generateWalkthroughMarkdown(currentSession, currentAnnotations);
  await navigator.clipboard.writeText(md);
  copyMdBtn.textContent = '已复制 Markdown';
  window.setTimeout(() => {
    copyMdBtn.textContent = '复制 Markdown';
  }, 1600);
});

downloadMdBtn.addEventListener('click', () => {
  if (!currentSession) return;
  const md = generateWalkthroughMarkdown(currentSession, currentAnnotations);
  const stamp = formatFileStamp(currentSession.startedAtMs);
  triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `pathmark-${stamp}-report.md`);
});

downloadVideoBtn.addEventListener('click', () => {
  if (!currentSession || !currentVideoBlob) return;
  const stamp = formatFileStamp(currentSession.startedAtMs);
  const ext = getVideoFileExtension(currentSession.mimeType);
  triggerDownload(currentVideoBlob, `pathmark-${stamp}.${ext}`);
});

deleteSessionBtn.addEventListener('click', async () => {
  if (!currentSession) return;
  await deleteSession(currentSession.id);
  currentSession = null;
  currentAnnotations = [];
  currentVideoBlob = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('sessionId');
  window.history.replaceState(null, '', url.toString());
  await init();
});

lightbox.addEventListener('click', () => {
  lightbox.classList.remove('open');
  lightboxImg.removeAttribute('src');
});

void init();
