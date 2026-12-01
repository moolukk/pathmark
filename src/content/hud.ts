import { clamp, formatElapsedTime } from '../shared/format';

export interface HudCallbacks {
  onAnnotate: () => void;
  onStop: () => void;
}

export class RecordingHud {
  private host: HTMLDivElement | null = null;
  private pill: HTMLDivElement | null = null;
  private timerEl: HTMLSpanElement | null = null;
  private countEl: HTMLSpanElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private intervalId: number | null = null;
  private toastTimerId: number | null = null;
  private startedAtMs = 0;
  private annotationCount = 0;
  private readonly callbacks: HudCallbacks;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;
  }

  public mount(startedAtMs: number, annotationCount: number): void {
    this.startedAtMs = startedAtMs;
    this.annotationCount = annotationCount;

    if (this.host) {
      this.updateCount(annotationCount);
      return;
    }

    const host = document.createElement('div');
    host.setAttribute('data-pathmark-hud', 'true');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; top: 0; left: 0; pointer-events: none;';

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
          gap: 10px;
          padding: 7px 10px 7px 12px;
          background: rgba(15, 23, 42, 0.92);
          backdrop-filter: blur(10px);
          color: #f8fafc;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 999px;
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.35);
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
        }
        .count {
          padding: 2px 7px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.1);
          color: #cbd5e1;
          font-size: 11px;
          font-weight: 600;
        }
        button {
          border: none;
          border-radius: 999px;
          padding: 5px 11px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: transform 0.1s ease, filter 0.15s ease;
        }
        button:hover { filter: brightness(1.1); }
        button:active { transform: scale(0.97); }
        .btn-annotate {
          background: #ef4444;
          color: #ffffff;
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
        <button class="btn-stop" type="button">结束并导出</button>
      </div>
      <div class="toast" aria-live="polite"></div>
    `;

    this.host = host;
    this.pill = shadow.querySelector('.pill');
    this.timerEl = shadow.querySelector('.timer');
    this.countEl = shadow.querySelector('.count');
    this.toastEl = shadow.querySelector('.toast');

    const annotateBtn = shadow.querySelector('.btn-annotate') as HTMLButtonElement;
    const stopBtn = shadow.querySelector('.btn-stop') as HTMLButtonElement;
    const dragHandle = shadow.querySelector('.drag') as HTMLDivElement;

    annotateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onAnnotate();
    });

    stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stopBtn.disabled = true;
      stopBtn.textContent = '保存中…';
      this.callbacks.onStop();
    });

    this.enableDrag(dragHandle);
    (document.body || document.documentElement).appendChild(host);

    this.updateTimer();
    this.updateCount(this.annotationCount);
    this.intervalId = window.setInterval(() => this.updateTimer(), 250);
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

  private updateTimer(): void {
    if (!this.timerEl) return;
    this.timerEl.textContent = formatElapsedTime(Date.now() - this.startedAtMs);
  }

  public updateCount(count: number): void {
    this.annotationCount = count;
    if (this.countEl) {
      this.countEl.textContent = `${count} 处标注`;
    }
  }

  public setHiddenForCapture(hidden: boolean): void {
    if (!this.host) return;
    this.host.style.display = hidden ? 'none' : 'block';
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
    this.host?.remove();
    this.host = null;
    this.pill = null;
    this.timerEl = null;
    this.countEl = null;
    this.toastEl = null;
  }
}
