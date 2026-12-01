import { clamp, normalizeBoxFromPoints } from '../shared/format';
import type { BoundingBox } from '../shared/types';

export interface AnnotationOverlayOptions {
  rawDataUrl: string | null;
  annotationNumber: number;
  timestampLabel: string;
  onSubmit: (result: { box: BoundingBox; note: string }) => Promise<void> | void;
  onCancel: () => void;
}

export class AnnotatorOverlay {
  private host: HTMLDivElement | null = null;
  private boxEl: HTMLDivElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private textareaEl: HTMLTextAreaElement | null = null;
  private errorEl: HTMLDivElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;

  private activeBox: BoundingBox | null = null;
  private drawing = false;
  private startX = 0;
  private startY = 0;
  private submitting = false;
  private escListener: ((e: KeyboardEvent) => void) | null = null;

  private readonly options: AnnotationOverlayOptions;

  constructor(options: AnnotationOverlayOptions) {
    this.options = options;
  }

  public mount(): void {
    const host = document.createElement('div');
    host.setAttribute('data-pathmark-annotator', 'true');
    host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';

    const shadow = host.attachShadow({ mode: 'open' });
    const hasBackdrop = Boolean(this.options.rawDataUrl);

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .backdrop {
          position: fixed;
          inset: 0;
          cursor: crosshair;
          user-select: none;
          touch-action: none;
          background: ${hasBackdrop ? '#000' : 'rgba(15, 23, 42, 0.14)'};
        }
        .frozen-img {
          position: fixed;
          inset: 0;
          width: 100vw;
          height: 100vh;
          object-fit: fill;
          pointer-events: none;
          display: block;
        }
        .dim-veil {
          position: fixed;
          inset: 0;
          background: rgba(15, 23, 42, 0.12);
          pointer-events: none;
        }
        .hint-bar {
          position: fixed;
          top: 14px;
          left: 50%;
          transform: translateX(-50%);
          pointer-events: none;
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 7px 14px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.9);
          border: 1px solid rgba(255, 255, 255, 0.16);
          color: #f8fafc;
          font-size: 12px;
          font-weight: 500;
          box-shadow: 0 10px 24px rgba(0, 0, 0, 0.35);
          z-index: 3;
        }
        .hint-tag {
          padding: 2px 7px;
          border-radius: 999px;
          background: #ef4444;
          color: #fff;
          font-weight: 700;
          font-size: 11px;
        }
        .selection-box {
          position: fixed;
          display: none;
          pointer-events: none;
          border: 3px solid #ef4444;
          background: rgba(239, 68, 68, 0.08);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85), 0 8px 24px rgba(0, 0, 0, 0.25);
          z-index: 2;
        }
        .box-badge {
          position: absolute;
          top: -26px;
          left: -3px;
          padding: 2px 8px;
          border-radius: 6px;
          background: #ef4444;
          color: #fff;
          font-size: 12px;
          font-weight: 700;
          line-height: 18px;
          white-space: nowrap;
        }
        .popover {
          position: fixed;
          display: none;
          width: 320px;
          max-width: calc(100vw - 24px);
          background: #0f172a;
          color: #f8fafc;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 12px;
          padding: 12px;
          box-shadow: 0 18px 42px rgba(0, 0, 0, 0.48);
          z-index: 4;
          cursor: default;
        }
        .popover-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
          font-size: 12px;
          color: #94a3b8;
        }
        .popover-title {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-weight: 600;
          color: #f8fafc;
        }
        .popover-badge {
          background: #ef4444;
          color: #fff;
          border-radius: 6px;
          padding: 1px 6px;
          font-size: 11px;
          font-weight: 700;
        }
        textarea {
          width: 100%;
          min-height: 76px;
          resize: vertical;
          border-radius: 8px;
          border: 1px solid #334155;
          background: #1e293b;
          color: #f8fafc;
          padding: 9px 10px;
          font-size: 13px;
          line-height: 1.5;
          outline: none;
        }
        textarea:focus {
          border-color: #ef4444;
          box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.25);
        }
        .error-text {
          margin-top: 6px;
          font-size: 12px;
          color: #fca5a5;
          min-height: 16px;
        }
        .popover-footer {
          margin-top: 8px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .shortcut-tip {
          font-size: 11px;
          color: #94a3b8;
        }
        .btn-group {
          display: flex;
          gap: 6px;
        }
        button {
          border: none;
          border-radius: 8px;
          padding: 6px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .btn-cancel {
          background: #1e293b;
          color: #cbd5e1;
          border: 1px solid #334155;
        }
        .btn-submit {
          background: #ef4444;
          color: #fff;
        }
        .btn-submit:disabled {
          opacity: 0.6;
          cursor: wait;
        }
      </style>
      <div class="backdrop">
        ${hasBackdrop ? `<img class="frozen-img" src="${this.options.rawDataUrl}" alt="Frozen frame" />` : ''}
        <div class="dim-veil"></div>
        <div class="hint-bar">
          <span class="hint-tag">#${this.options.annotationNumber} · ${this.options.timestampLabel}</span>
          <span>拖拽画红框 · 松开后输入备注 · Esc 取消</span>
        </div>
        <div class="selection-box">
          <span class="box-badge">#${this.options.annotationNumber}</span>
        </div>
        <div class="popover">
          <div class="popover-header">
            <span class="popover-title">
              <span class="popover-badge">#${this.options.annotationNumber}</span>
              <span>${this.options.timestampLabel}</span>
            </span>
            <span>Enter 确认 · Shift+Enter 换行</span>
          </div>
          <textarea placeholder="描述当前卡点、问题或期望改动…"></textarea>
          <div class="error-text"></div>
          <div class="popover-footer">
            <span class="shortcut-tip">可重新拖拽改框</span>
            <div class="btn-group">
              <button type="button" class="btn-cancel">取消 (Esc)</button>
              <button type="button" class="btn-submit">确认保存</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.host = host;
    const backdrop = shadow.querySelector('.backdrop') as HTMLDivElement;
    this.boxEl = shadow.querySelector('.selection-box') as HTMLDivElement;
    this.badgeEl = shadow.querySelector('.box-badge') as HTMLSpanElement;
    this.popoverEl = shadow.querySelector('.popover') as HTMLDivElement;
    this.textareaEl = shadow.querySelector('textarea') as HTMLTextAreaElement;
    this.errorEl = shadow.querySelector('.error-text') as HTMLDivElement;
    this.submitBtn = shadow.querySelector('.btn-submit') as HTMLButtonElement;
    const cancelBtn = shadow.querySelector('.btn-cancel') as HTMLButtonElement;

    this.bindEvents(backdrop, cancelBtn);
    (document.body || document.documentElement).appendChild(host);
  }

  private bindEvents(backdrop: HTMLDivElement, cancelBtn: HTMLButtonElement): void {
    backdrop.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (this.popoverEl && e.composedPath().includes(this.popoverEl)) {
        return;
      }

      this.drawing = true;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.activeBox = null;

      if (this.popoverEl) {
        this.popoverEl.style.display = 'none';
      }
      if (this.errorEl) {
        this.errorEl.textContent = '';
      }
      this.renderBox({
        x: e.clientX,
        y: e.clientY,
        width: 0,
        height: 0,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      backdrop.setPointerCapture(e.pointerId);
    });

    backdrop.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.drawing) return;
      const box = normalizeBoxFromPoints(
        this.startX,
        this.startY,
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        window.devicePixelRatio || 1,
      );
      this.renderBox(box);
    });

    const finishDrag = (e: PointerEvent) => {
      if (!this.drawing) return;
      this.drawing = false;
      const box = normalizeBoxFromPoints(
        this.startX,
        this.startY,
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        window.devicePixelRatio || 1,
      );

      if (box.width < 8 || box.height < 8) {
        if (this.boxEl) {
          this.boxEl.style.display = 'none';
        }
        return;
      }

      this.activeBox = box;
      this.renderBox(box);
      this.openPopover(box);
    };

    backdrop.addEventListener('pointerup', finishDrag);
    backdrop.addEventListener('pointercancel', finishDrag);

    cancelBtn.addEventListener('click', () => {
      this.cancel();
    });

    this.submitBtn?.addEventListener('click', () => {
      void this.submit();
    });

    this.textareaEl?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        void this.submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      }
    });

    this.escListener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      }
    };
    window.addEventListener('keydown', this.escListener, { capture: true });
  }

  private renderBox(box: BoundingBox): void {
    if (!this.boxEl || !this.badgeEl) return;
    this.boxEl.style.display = 'block';
    this.boxEl.style.left = `${box.x}px`;
    this.boxEl.style.top = `${box.y}px`;
    this.boxEl.style.width = `${box.width}px`;
    this.boxEl.style.height = `${box.height}px`;

    // Keep #N badge inside viewport if box is near top edge
    this.badgeEl.style.top = box.y < 30 ? '4px' : '-26px';
    this.badgeEl.style.left = box.y < 30 ? '4px' : '-3px';
  }

  private openPopover(box: BoundingBox): void {
    if (!this.popoverEl || !this.textareaEl) return;
    this.popoverEl.style.display = 'block';

    const cardWidth = Math.min(320, window.innerWidth - 24);
    const cardHeight = 195;
    const gap = 10;

    const left = clamp(box.x, 12, Math.max(12, window.innerWidth - cardWidth - 12));

    let top = box.y + box.height + gap;
    if (top + cardHeight > window.innerHeight - 12) {
      const above = box.y - cardHeight - gap;
      if (above >= 12) {
        top = above;
      } else {
        top = clamp(window.innerHeight - cardHeight - 16, 12, window.innerHeight - cardHeight - 12);
      }
    }

    this.popoverEl.style.left = `${left}px`;
    this.popoverEl.style.top = `${top}px`;

    window.setTimeout(() => {
      this.textareaEl?.focus();
    }, 0);
  }

  private async submit(): Promise<void> {
    if (this.submitting || !this.activeBox || !this.textareaEl) return;
    const note = this.textareaEl.value.trim();
    if (!note) {
      if (this.errorEl) {
        this.errorEl.textContent = '请输入简短备注，或按 Esc 取消标注';
      }
      this.textareaEl.focus();
      return;
    }

    this.submitting = true;
    if (this.submitBtn) {
      this.submitBtn.disabled = true;
      this.submitBtn.textContent = '保存中…';
    }

    try {
      await this.options.onSubmit({
        box: this.activeBox,
        note,
      });
    } catch (err) {
      this.submitting = false;
      if (this.submitBtn) {
        this.submitBtn.disabled = false;
        this.submitBtn.textContent = '确认保存';
      }
      if (this.errorEl) {
        this.errorEl.textContent = err instanceof Error ? err.message : '保存失败';
      }
    }
  }

  private cancel(): void {
    if (this.submitting) return;
    this.unmount();
    this.options.onCancel();
  }

  public unmount(): void {
    if (this.escListener) {
      window.removeEventListener('keydown', this.escListener, { capture: true });
      this.escListener = null;
    }
    this.host?.remove();
    this.host = null;
    this.boxEl = null;
    this.badgeEl = null;
    this.popoverEl = null;
    this.textareaEl = null;
    this.errorEl = null;
    this.submitBtn = null;
  }
}
