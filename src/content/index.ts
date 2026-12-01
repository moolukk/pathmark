import { computeActiveElapsedMs, formatElapsedTime } from '../shared/format';
import type {
  ActiveRecordingState,
  BoundingBox,
  ExtensionMessage,
  MessageResponse,
} from '../shared/types';
import { AnnotatorOverlay } from './annotator';
import { composeAnnotatedScreenshot } from './compositor';
import { inspectDomContextForBox } from './dom-inspector';
import { RecordingHud } from './hud';
import { ClickRippleLayer } from './ripple';

declare global {
  interface Window {
    __pathmarkContentLoaded?: boolean;
  }
}

function waitTwoFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function initPathMarkContent(): void {
  if (window !== window.top) return;
  if (window.__pathmarkContentLoaded) return;
  window.__pathmarkContentLoaded = true;

  let currentState: ActiveRecordingState | null = null;
  let myTabId: number | null = null;
  let activeOverlay: AnnotatorOverlay | null = null;
  let enteringOverlay = false;

  const rippleLayer = new ClickRippleLayer();

  const hud = new RecordingHud({
    onAnnotate: () => {
      void enterAnnotationMode();
    },
    onTogglePause: () => {
      if (!currentState) return;
      const type = currentState.status === 'paused' ? 'RESUME_RECORDING' : 'PAUSE_RECORDING';
      void chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
    },
    onStop: () => {
      void chrome.runtime.sendMessage({ type: 'STOP_RECORDING' } satisfies ExtensionMessage);
    },
    onDiscard: () => {
      void chrome.runtime.sendMessage({ type: 'DISCARD_RECORDING' } satisfies ExtensionMessage);
    },
  });

  function isActiveForThisTab(state: ActiveRecordingState | null): boolean {
    if (!state || (state.status !== 'recording' && state.status !== 'paused') || !state.startedAtMs) {
      return false;
    }
    if (state.mode === 'display') {
      return true;
    }
    return myTabId !== null && state.tabId === myTabId;
  }

  function applyState(state: ActiveRecordingState): void {
    currentState = state;
    if (isActiveForThisTab(state)) {
      hud.mount(state);
      rippleLayer.mount();
      rippleLayer.setEnabled(state.status === 'recording' && !activeOverlay);
    } else {
      activeOverlay?.unmount();
      activeOverlay = null;
      hud.unmount();
      rippleLayer.unmount();
    }
  }

  async function createFallbackImage(box: BoundingBox): Promise<string> {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, box.viewportWidth);
    canvas.height = Math.max(1, box.viewportHeight);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return canvas.toDataURL('image/png');
  }

  async function enterAnnotationMode(): Promise<void> {
    if (enteringOverlay || activeOverlay) return;
    if (!isActiveForThisTab(currentState) || !currentState?.startedAtMs) return;

    enteringOverlay = true;
    rippleLayer.setEnabled(false);

    const capturedElapsedMs = computeActiveElapsedMs(currentState);
    const capturedUrl = window.location.href;
    const capturedTitle = document.title;
    const nextNumber = currentState.annotationCount + 1;
    const timestampLabel = formatElapsedTime(capturedElapsedMs);

    try {
      hud.setHiddenForCapture(true);
      await waitTwoFrames();

      let rawDataUrl: string | null = null;
      try {
        const capRes = (await chrome.runtime.sendMessage({
          type: 'CAPTURE_VISIBLE_TAB',
        } satisfies ExtensionMessage)) as MessageResponse<string> | undefined;
        if (capRes?.ok && capRes.data) {
          rawDataUrl = capRes.data;
        }
      } catch {
        rawDataUrl = null;
      }

      if (!isActiveForThisTab(currentState)) {
        hud.setHiddenForCapture(false);
        return;
      }

      const overlay = new AnnotatorOverlay({
        rawDataUrl,
        annotationNumber: nextNumber,
        timestampLabel,
        onSubmit: async ({ boxes, blurBoxes, note, overlayEl }) => {
          const primaryBox = boxes[0] ?? blurBoxes[0];
          const extraBoxes = boxes.length > 1 ? boxes.slice(1) : undefined;
          const domContext = primaryBox
            ? inspectDomContextForBox(primaryBox, overlayEl)
            : undefined;

          const baseImage = rawDataUrl ?? (await createFallbackImage(primaryBox));
          const annotatedDataUrl = await composeAnnotatedScreenshot(
            baseImage,
            boxes,
            nextNumber,
            blurBoxes,
          );

          const saveRes = (await chrome.runtime.sendMessage({
            type: 'SAVE_ANNOTATION',
            payload: {
              elapsedMs: capturedElapsedMs,
              url: capturedUrl,
              pageTitle: capturedTitle,
              note,
              box: primaryBox,
              ...(extraBoxes ? { extraBoxes } : {}),
              ...(blurBoxes.length > 0 ? { blurBoxes } : {}),
              ...(domContext ? { domContext } : {}),
              screenshotDataUrl: annotatedDataUrl,
            },
          } satisfies ExtensionMessage)) as MessageResponse<{ index: number; timestampLabel: string }> | undefined;

          if (!saveRes?.ok) {
            throw new Error(saveRes?.error || '保存标注失败');
          }

          overlay.unmount();
          activeOverlay = null;
          hud.setHiddenForCapture(false);
          hud.updateCount(saveRes.data.index);
          hud.showToast(`已记录 #${saveRes.data.index} · ${saveRes.data.timestampLabel}`);
          rippleLayer.setEnabled(currentState?.status === 'recording');
        },
        onCancel: () => {
          activeOverlay = null;
          hud.setHiddenForCapture(false);
          rippleLayer.setEnabled(currentState?.status === 'recording');
        },
      });

      activeOverlay = overlay;
      overlay.mount();
    } finally {
      enteringOverlay = false;
    }
  }

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (!isActiveForThisTab(currentState)) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyA') {
        e.preventDefault();
        e.stopPropagation();
        if (!activeOverlay) {
          void enterAnnotationMode();
        }
      }
    },
    { capture: true },
  );

  chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
    if (message.type === 'PING_CONTENT') {
      sendResponse({ ok: true, data: true });
      return false;
    }

    if (message.type === 'STATE_UPDATED') {
      applyState(message.state);
      return false;
    }

    if (message.type === 'TOGGLE_ANNOTATION_OVERLAY') {
      if (!activeOverlay && isActiveForThisTab(currentState)) {
        void enterAnnotationMode();
      }
      return false;
    }

    return false;
  });

  void chrome.runtime
    .sendMessage({ type: 'GET_CONTENT_CONTEXT' } satisfies ExtensionMessage)
    .then((res: MessageResponse<{ state: ActiveRecordingState; tabId: number | null }> | undefined) => {
      if (res?.ok && res.data) {
        myTabId = res.data.tabId;
        applyState(res.data.state);
      }
    })
    .catch(() => {});
}

initPathMarkContent();
