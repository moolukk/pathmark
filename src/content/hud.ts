import { clamp, computeActiveElapsedMs, formatElapsedTime } from '../shared/format';
import type { ActiveRecordingState } from '../shared/types';

export interface HudCallbacks {
  onAnnotate: () => void;
  onTogglePause: () => void;
  onStop: () => void;
  onDiscard: () => void;
}

function safeShowPopover(el: HTMLElement): void {
  try {
    if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
      el.showPopover();
    }
  } catch {
    // Fallback to fixed z-index when Popover API is unavailable
  }
}

function safeHidePopover(el: HTMLElement): void {
  try {
    if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
      el.hidePopover();
    }
  } catch {
    // Ignore
  }
}

export class RecordingHud {
  private host: HTMLDivElement | null = null;
  private pill: HTMLDivElement | null = null;
  private dotEl: HTMLSpanElement | null = null;
  private timerEl: HTMLSpanElement | null = null;
  private countEl: HTMLSpanElement | null = null;
  private pauseBtn: HTMLButtonElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private intervalId: number | null = null;
  private toastTimerId: number | null = null;
  private toggleListener: ((e: Event) => void) | null = null;
  private hiddenForCapture = false;
  private state: ActiveRecordingState | null = null;
  private readonly callbacks: HudCallbacks;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;
  }

  public mount(state: ActiveRecordingState): void {
    this.state = state;

    if (this.host) {
      this.syncVisuals();
      return;
    }

    // Clean up any stale HUD left over from a previous extension reload
    for (const stale of document.querySelectorAll('[data-pathmark-hud="true"]')) {
      stale.remove();
    }

    const host = document.createElement('div');
    host.setAttribute('data-pathmark-hud', 'true');
    host.setAttribute('popover', 'manual');
    host.style.cssText =
      'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; border: none; padding: 0; margin: 0; background: transparent; overflow: visible; z-index: 2147483646; pointer-events: none;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif; }
        .pill {
          position: fixed;
          top: 16px;
          right: 16px;
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 7px 10px 7px 13px;
          background: rgba(255, 255, 255, 0.36);
          backdrop-filter: blur(14px) saturate(165%);
          -webkit-backdrop-filter: blur(14px) saturate(165%);
          color: #0f172a;
          border: 1px solid rgba(255, 255, 255, 0.65);
          border-radius: 999px;
          box-shadow:
            0 12px 32px rgba(15, 23, 42, 0.14),
            0 2px 6px rgba(15, 23, 42, 0.06),
            0 0 0 1px rgba(15, 23, 42, 0.08),
            inset 0 1px 0 rgba(255, 255, 255, 0.75);
          font-size: 12px;
          user-select: none;
        }
        .drag {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          cursor: grab;
          padding-right: 4px;
        }
        .drag:active { cursor: grabbing; }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #ef4444;
          box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.5);
          animation: pulse 1.6s infinite;
        }
        .dot.paused {
          background: #d97706;
          animation: none;
          box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.22);
        }
        @keyframes pulse {
          0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
          70% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); }
          100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        .timer {
          font-variant-numeric: tabular-nums;
          font-weight: 700;
          letter-spacing: 0.01em;
          color: #0f172a;
          white-space: nowrap;
        }
        .timer.paused {
          color: #92400e;
        }
        .count {
          padding: 2px 8px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.07);
          color: #334155;
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
        }
        button {
          border: none;
          border-radius: 999px;
          padding: 5px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 0.12s ease, box-shadow 0.15s ease, background 0.15s ease;
        }
        button:active { transform: scale(0.97); }
        button:disabled { opacity: 0.55; cursor: wait; }
        .btn-annotate {
          background:
            linear-gradient(rgba(255, 255, 255, 0.72), rgba(255, 255, 255, 0.72)) padding-box,
            linear-gradient(120deg, #93c5fd 0%, #a5b4fc 35%, #6ee7b7 70%, #fde68a 100%) border-box;
          color: #0f172a;
          border: 1.5px solid transparent;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
        }
        .btn-annotate:hover {
          background:
            linear-gradient(rgba(255, 255, 255, 0.90), rgba(255, 255, 255, 0.90)) padding-box,
            linear-gradient(120deg, #60a5fa 0%, #818cf8 35%, #34d399 70%, #fcd34d 100%) border-box;
          box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
        }
        .btn-pause {
          background: rgba(15, 23, 42, 0.06);
          color: #1e293b;
          border: 1px solid rgba(15, 23, 42, 0.09);
        }
        .btn-pause:hover {
          background: rgba(15, 23, 42, 0.11);
        }
        .btn-pause.paused {
          background: rgba(254, 243, 199, 0.72);
          color: #92400e;
          border-color: rgba(217, 119, 6, 0.35);
        }
        .btn-stop {
          background: rgba(15, 23, 42, 0.84);
          color: #f8fafc;
          border: 1px solid rgba(15, 23, 42, 0.2);
        }
        .btn-stop:hover {
          background: rgba(15, 23, 42, 0.96);
        }
        .btn-discard {
          background: rgba(15, 23, 42, 0.04);
          color: #64748b;
          border: 1px solid rgba(15, 23, 42, 0.08);
          padding: 5px 10px;
        }
        .btn-discard:hover {
          background: rgba(254, 226, 226, 0.78);
          color: #b91c1c;
          border-color: rgba(239, 68, 68, 0.26);
        }
        .toast {
          position: fixed;
          top: 66px;
          right: 16px;
          pointer-events: none;
          padding: 8px 14px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.38);
          backdrop-filter: blur(14px) saturate(165%);
          -webkit-backdrop-filter: blur(14px) saturate(165%);
          border: 1px solid rgba(255, 255, 255, 0.72);
          color: #0f172a;
          font-size: 12px;
          font-weight: 600;
          box-shadow: 0 10px 26px rgba(15, 23, 42, 0.12), 0 0 0 1px rgba(15, 23, 42, 0.07);
          opacity: 0;
          transform: translateY(-6px);
          transition: opacity 0.18s ease, transform 0.18s ease;
        }
        .toast.visible {
          opacity: 1;
          transform: translateY(0);
        }
      </style>
      <div class="pill" part="pill">
        <div class="drag" title="拖动调整悬浮条位置">
          <span class="dot"></span>
          <span class="timer">00:00</span>
          <span class="count">0 处标注</span>
        </div>
        <button class="btn-annotate" type="button">框选标注 (Alt+A)</button>
        <button class="btn-pause" type="button">暂停</button>
        <button class="btn-stop" type="button">结束并导出</button>
        <button class="btn-discard" type="button" title="单纯结束并放弃本次录制（不保存、不打开导出台）">放弃</button>
      </div>
      <div class="toast" aria-live="polite"></div>
    `;

    this.host = host;
    this.pill = shadow.querySelector('.pill');
    this.dotEl = shadow.querySelector('.dot');
    this.timerEl = shadow.querySelector('.timer');
    this.countEl = shadow.querySelector('.count');
    this.pauseBtn = shadow.querySelector('.btn-pause');
    this.toastEl = shadow.querySelector('.toast');

    const annotateBtn = shadow.querySelector('.btn-annotate') as HTMLButtonElement;
    const stopBtn = shadow.querySelector('.btn-stop') as HTMLButtonElement;
    const discardBtn = shadow.querySelector('.btn-discard') as HTMLButtonElement;
    const dragHandle = shadow.querySelector('.drag') as HTMLDivElement;

    annotateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onAnnotate();
    });

    this.pauseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTogglePause();
    });

    stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stopBtn.disabled = true;
      stopBtn.textContent = '保存中…';
      this.callbacks.onStop();
    });

    discardBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      discardBtn.disabled = true;
      stopBtn.disabled = true;
      this.callbacks.onDiscard();
    });

    this.enableDrag(dragHandle);
    document.documentElement.appendChild(host);
    safeShowPopover(host);

    // Keep HUD above newly opened page popovers in the Top Layer
    this.toggleListener = (event: Event) => {
      if (!this.host || this.hiddenForCapture || event.target === this.host) return;
      if ((event as ToggleEvent).newState === 'open') {
        this.promoteToTopLayer();
      }
    };
    document.addEventListener('toggle', this.toggleListener, { capture: true });

    this.syncVisuals();
    this.intervalId = window.setInterval(() => this.updateTimer(), 250);
  }

  public promoteToTopLayer(): void {
    if (!this.host || this.hiddenForCapture) return;
    safeHidePopover(this.host);
    safeShowPopover(this.host);
  }

  private enableDrag(handle: HTMLElement): void {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.pill) return;
      dragging = true;
      const rect = this.pill.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      this.pill.style.right = 'auto';
      this.pill.style.left = `${rect.left}px`;
      this.pill.style.top = `${rect.top}px`;
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e: PointerEvent) => {
      if (!dragging || !this.pill) return;
      const rect = this.pill.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, window.innerHeight - rect.height - 8);
      this.pill.style.left = `${clamp(e.clientX - offsetX, 8, maxX)}px`;
      this.pill.style.top = `${clamp(e.clientY - offsetY, 8, maxY)}px`;
    });

    const endDrag = () => {
      dragging = false;
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  private syncVisuals(): void {
    if (!this.state) return;
    const isPaused = this.state.status === 'paused';

    if (this.dotEl) {
      this.dotEl.classList.toggle('paused', isPaused);
    }
    if (this.timerEl) {
      this.timerEl.classList.toggle('paused', isPaused);
    }
    if (this.pauseBtn) {
      this.pauseBtn.classList.toggle('paused', isPaused);
      this.pauseBtn.textContent = isPaused ? '继续' : '暂停';
    }
    this.updateCount(this.state.annotationCount);
    this.updateTimer();
  }

  private updateTimer(): void {
    if (!this.timerEl || !this.state) return;
    const formatted = formatElapsedTime(computeActiveElapsedMs(this.state));
    this.timerEl.textContent = this.state.status === 'paused' ? `${formatted} 已暂停` : formatted;
  }

  public updateCount(count: number): void {
    if (this.state) {
      this.state = { ...this.state, annotationCount: count };
    }
    if (this.countEl) {
      this.countEl.textContent = `${count} 处标注`;
    }
  }

  public setHiddenForCapture(hidden: boolean): void {
    this.hiddenForCapture = hidden;
    if (!this.host) return;
    if (hidden) {
      safeHidePopover(this.host);
      this.host.style.display = 'none';
    } else {
      this.host.style.display = 'block';
      safeShowPopover(this.host);
    }
  }

  public showToast(message: string): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimerId !== null) {
      window.clearTimeout(this.toastTimerId);
    }
    this.toastTimerId = window.setTimeout(() => {
      this.toastEl?.classList.remove('visible');
      this.toastTimerId = null;
    }, 1800);
  }

  public unmount(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.toastTimerId !== null) {
      window.clearTimeout(this.toastTimerId);
      this.toastTimerId = null;
    }
    if (this.toggleListener) {
      document.removeEventListener('toggle', this.toggleListener, { capture: true });
      this.toggleListener = null;
    }
    if (this.host) {
      safeHidePopover(this.host);
      this.host.remove();
    }
    this.host = null;
    this.pill = null;
    this.dotEl = null;
    this.timerEl = null;
    this.countEl = null;
    this.pauseBtn = null;
    this.toastEl = null;
    this.state = null;
  }
}
