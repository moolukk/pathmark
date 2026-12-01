import { clamp, computeActiveElapsedMs, formatElapsedTime } from '../shared/format';
import type { ActiveRecordingState } from '../shared/types';

export interface HudCallbacks {
  onAnnotate: () => void;
  onTogglePause: () => void;
  onStop: () => void;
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

    const host = document.createElement('div');
    host.setAttribute('data-pathmark-hud', 'true');
    host.setAttribute('popover', 'manual');
    host.style.cssText =
      'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; border: none; padding: 0; margin: 0; background: transparent; overflow: visible; z-index: 2147483646; pointer-events: none;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .pill {
          position: fixed;
          top: 16px;
          right: 16px;
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 7px 10px 7px 12px;
          background: rgba(15, 23, 42, 0.94);
          backdrop-filter: blur(10px);
          color: #f8fafc;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 999px;
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.38);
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
          box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.7);
          animation: pulse 1.5s infinite;
        }
        .dot.paused {
          background: #f59e0b;
          animation: none;
          box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.25);
        }
        @keyframes pulse {
          0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.65); }
          70% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); }
          100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        .timer {
          font-variant-numeric: tabular-nums;
          font-weight: 700;
          letter-spacing: 0.02em;
          color: #f8fafc;
          white-space: nowrap;
        }
        .timer.paused {
          color: #fcd34d;
        }
        .count {
          padding: 2px 7px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.1);
          color: #cbd5e1;
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
        }
        button {
          border: none;
          border-radius: 999px;
          padding: 5px 11px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 0.1s ease, filter 0.15s ease;
        }
        button:hover { filter: brightness(1.1); }
        button:active { transform: scale(0.97); }
        button:disabled { opacity: 0.55; cursor: wait; }
        .btn-annotate {
          background: #ef4444;
          color: #ffffff;
        }
        .btn-pause {
          background: #1e293b;
          color: #f8fafc;
          border: 1px solid rgba(255, 255, 255, 0.16);
        }
        .btn-pause.paused {
          background: #d97706;
          color: #ffffff;
          border-color: transparent;
        }
        .btn-stop {
          background: #334155;
          color: #f8fafc;
        }
        .toast {
          position: fixed;
          top: 64px;
          right: 16px;
          pointer-events: none;
          padding: 8px 14px;
          border-radius: 10px;
          background: rgba(15, 23, 42, 0.94);
          border: 1px solid rgba(74, 222, 128, 0.35);
          color: #86efac;
          font-size: 12px;
          font-weight: 600;
          box-shadow: 0 10px 24px rgba(0, 0, 0, 0.3);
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
