import { clamp, normalizeBoxFromPoints } from '../shared/format';
import type { BoundingBox } from '../shared/types';

export interface AnnotationOverlayOptions {
  rawDataUrl: string | null;
  annotationNumber: number;
  timestampLabel: string;
  onSubmit: (result: { box: BoundingBox; note: string }) => Promise<void> | void;
  onCancel: () => void;
}

const BACKDROP_STYLE_ATTR = 'data-pathmark-top-layer-style';

function ensureDialogBackdropStyle(): void {
  if (document.querySelector(`style[${BACKDROP_STYLE_ATTR}="true"]`)) {
    return;
  }
  const style = document.createElement('style');
  style.setAttribute(BACKDROP_STYLE_ATTR, 'true');
  style.textContent = `
    dialog[data-pathmark-annotator="true"]::backdrop {
      background: transparent !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

export class AnnotatorOverlay {
  private dialog: HTMLDialogElement | null = null;
  private boxEl: HTMLDivElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private popoverHeaderEl: HTMLDivElement | null = null;
  private textareaEl: HTMLTextAreaElement | null = null;
  private errorEl: HTMLDivElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;

  private activeBox: BoundingBox | null = null;
  private drawing = false;
  private movingBox = false;
  private resizingCorner: ResizeCorner | null = null;
  private draggingPopover = false;
  private popoverManuallyMoved = false;

  private startX = 0;
  private startY = 0;
  private originBox: BoundingBox | null = null;
  private popoverDragOffsetX = 0;
  private popoverDragOffsetY = 0;

  private submitting = false;
  private escListener: ((e: KeyboardEvent) => void) | null = null;

  private readonly options: AnnotationOverlayOptions;

  constructor(options: AnnotationOverlayOptions) {
    this.options = options;
  }

  public mount(): void {
    ensureDialogBackdropStyle();

    const dialog = document.createElement('dialog');
    dialog.setAttribute('data-pathmark-annotator', 'true');
    dialog.style.cssText =
      'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; border: none; padding: 0; margin: 0; background: transparent; overflow: visible; z-index: 2147483647; pointer-events: auto;';

    const shadowHost = document.createElement('div');
    shadowHost.setAttribute('data-pathmark-annotator-shadow', 'true');
    shadowHost.style.cssText = 'position: fixed; inset: 0; width: 100vw; height: 100vh;';
    dialog.appendChild(shadowHost);

    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const hasBackdrop = Boolean(this.options.rawDataUrl);

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif; }
        .backdrop {
          position: fixed;
          inset: 0;
          cursor: crosshair;
          user-select: none;
          touch-action: none;
          background: ${hasBackdrop ? '#000' : 'rgba(15, 23, 42, 0.06)'};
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
          background: rgba(15, 23, 42, 0.05);
          pointer-events: none;
        }
        .hint-bar {
          position: fixed;
          top: 16px;
          left: 50%;
          transform: translateX(-50%);
          pointer-events: none;
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 7px 14px 7px 10px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.38);
          backdrop-filter: blur(14px) saturate(165%);
          -webkit-backdrop-filter: blur(14px) saturate(165%);
          border: 1px solid rgba(255, 255, 255, 0.65);
          color: #0f172a;
          text-shadow: 0 1px 0 rgba(255, 255, 255, 0.45);
          font-size: 12px;
          font-weight: 500;
          box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.08);
          z-index: 3;
        }
        .hint-tag {
          padding: 3px 9px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.84);
          color: #f8fafc;
          text-shadow: none;
          font-weight: 700;
          font-size: 11px;
        }
        .selection-box {
          position: fixed;
          display: none;
          pointer-events: none;
          border: 3px solid #ef4444;
          background: rgba(239, 68, 68, 0.07);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.9), 0 8px 24px rgba(15, 23, 42, 0.2);
          z-index: 2;
        }
        .selection-box.interactive {
          pointer-events: auto;
          cursor: move;
        }
        .box-badge {
          position: absolute;
          top: -26px;
          left: -3px;
          padding: 2px 8px;
          border-radius: 7px;
          background: #ef4444;
          color: #fff;
          font-size: 12px;
          font-weight: 700;
          line-height: 18px;
          white-space: nowrap;
          pointer-events: none;
          box-shadow: 0 2px 6px rgba(239, 68, 68, 0.35);
        }
        .handle {
          position: absolute;
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background: #ffffff;
          border: 2px solid #ef4444;
          box-shadow: 0 1px 4px rgba(15, 23, 42, 0.25);
          display: none;
        }
        .selection-box.interactive .handle {
          display: block;
        }
        .handle-nw { top: -6px; left: -6px; cursor: nwse-resize; }
        .handle-ne { top: -6px; right: -6px; cursor: nesw-resize; }
        .handle-sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
        .handle-se { bottom: -6px; right: -6px; cursor: nwse-resize; }
        .popover {
          position: fixed;
          display: none;
          width: 332px;
          max-width: calc(100vw - 24px);
          background: rgba(255, 255, 255, 0.36);
          backdrop-filter: blur(14px) saturate(165%);
          -webkit-backdrop-filter: blur(14px) saturate(165%);
          color: #0f172a;
          border: 1px solid rgba(255, 255, 255, 0.65);
          border-radius: 16px;
          padding: 14px;
          box-shadow:
            0 18px 40px rgba(15, 23, 42, 0.16),
            0 2px 8px rgba(15, 23, 42, 0.06),
            0 0 0 1px rgba(15, 23, 42, 0.08),
            inset 0 1px 0 rgba(255, 255, 255, 0.72);
          z-index: 4;
          cursor: default;
        }
        .popover-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 9px;
          font-size: 11px;
          color: #334155;
          text-shadow: 0 1px 0 rgba(255, 255, 255, 0.45);
          cursor: grab;
          user-select: none;
        }
        .popover-header:active {
          cursor: grabbing;
        }
        .popover-title {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-weight: 700;
          font-size: 12px;
          color: #0f172a;
        }
        .popover-badge {
          background: rgba(15, 23, 42, 0.84);
          color: #f8fafc;
          text-shadow: none;
          border-radius: 7px;
          padding: 1px 7px;
          font-size: 11px;
          font-weight: 700;
        }
        textarea {
          width: 100%;
          min-height: 78px;
          resize: vertical;
          border-radius: 10px;
          border: 1px solid rgba(15, 23, 42, 0.15);
          background: rgba(255, 255, 255, 0.34);
          color: #0f172a;
          padding: 10px 11px;
          font-size: 13px;
          line-height: 1.5;
          outline: none;
          transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
        }
        textarea::placeholder {
          color: #475569;
        }
        textarea:focus {
          border-color: rgba(59, 130, 246, 0.65);
          box-shadow: 0 0 0 3px rgba(96, 165, 250, 0.22);
          background: rgba(255, 255, 255, 0.56);
        }
        .error-text {
          margin-top: 6px;
          font-size: 12px;
          color: #dc2626;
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
          color: #334155;
          text-shadow: 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .btn-group {
          display: flex;
          gap: 6px;
        }
        button {
          border: none;
          border-radius: 999px;
          padding: 6px 13px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: transform 0.1s ease, background 0.15s ease, box-shadow 0.15s ease;
        }
        button:active { transform: scale(0.97); }
        .btn-cancel {
          background: rgba(255, 255, 255, 0.48);
          color: #1e293b;
          border: 1px solid rgba(15, 23, 42, 0.12);
        }
        .btn-cancel:hover {
          background: rgba(255, 255, 255, 0.78);
        }
        .btn-submit {
          background:
            linear-gradient(rgba(15, 23, 42, 0.88), rgba(15, 23, 42, 0.88)) padding-box,
            linear-gradient(120deg, #93c5fd 0%, #a5b4fc 35%, #6ee7b7 70%, #fde68a 100%) border-box;
          color: #ffffff;
          border: 1.5px solid transparent;
          box-shadow: 0 3px 10px rgba(15, 23, 42, 0.16);
        }
        .btn-submit:hover {
          background:
            linear-gradient(rgba(15, 23, 42, 0.96), rgba(15, 23, 42, 0.96)) padding-box,
            linear-gradient(120deg, #60a5fa 0%, #818cf8 35%, #34d399 70%, #fcd34d 100%) border-box;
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
          <span>拖拽画红框 · 可拖动红框/弹窗微调 · Esc 取消</span>
        </div>
        <div class="selection-box">
          <span class="box-badge">#${this.options.annotationNumber}</span>
          <span class="handle handle-nw" data-corner="nw"></span>
          <span class="handle handle-ne" data-corner="ne"></span>
          <span class="handle handle-sw" data-corner="sw"></span>
          <span class="handle handle-se" data-corner="se"></span>
        </div>
        <div class="popover">
          <div class="popover-header" title="按住拖动备注弹窗">
            <span class="popover-title">
              <span class="popover-badge">#${this.options.annotationNumber}</span>
              <span>${this.options.timestampLabel}</span>
            </span>
            <span>Enter 确认 · Shift+Enter 换行</span>
          </div>
          <textarea placeholder="描述当前卡点、问题或期望改动…"></textarea>
          <div class="error-text"></div>
          <div class="popover-footer">
            <span class="shortcut-tip">可拖动红框或弹窗</span>
            <div class="btn-group">
              <button type="button" class="btn-cancel">取消 (Esc)</button>
              <button type="button" class="btn-submit">确认保存</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.dialog = dialog;
    const backdrop = shadow.querySelector('.backdrop') as HTMLDivElement;
    this.boxEl = shadow.querySelector('.selection-box') as HTMLDivElement;
    this.badgeEl = shadow.querySelector('.box-badge') as HTMLSpanElement;
    this.popoverEl = shadow.querySelector('.popover') as HTMLDivElement;
    this.popoverHeaderEl = shadow.querySelector('.popover-header') as HTMLDivElement;
    this.textareaEl = shadow.querySelector('textarea') as HTMLTextAreaElement;
    this.errorEl = shadow.querySelector('.error-text') as HTMLDivElement;
    this.submitBtn = shadow.querySelector('.btn-submit') as HTMLButtonElement;
    const cancelBtn = shadow.querySelector('.btn-cancel') as HTMLButtonElement;

    dialog.addEventListener('focusin', (e) => e.stopPropagation());
    dialog.addEventListener('focusout', (e) => e.stopPropagation());
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.cancel();
    });

    this.bindEvents(backdrop, cancelBtn);
    document.documentElement.appendChild(dialog);
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
  }

  private bindEvents(backdrop: HTMLDivElement, cancelBtn: HTMLButtonElement): void {
    // 1. Dragging / resizing the red selection box
    this.boxEl?.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || !this.activeBox || !this.boxEl) return;
      e.stopPropagation();

      const target = e.target as HTMLElement | null;
      const corner = target?.dataset?.corner as ResizeCorner | undefined;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.originBox = { ...this.activeBox };

      if (corner) {
        this.resizingCorner = corner;
      } else {
        this.movingBox = true;
      }
      this.boxEl.setPointerCapture(e.pointerId);
    });

    this.boxEl?.addEventListener('pointermove', (e: PointerEvent) => {
      if ((!this.movingBox && !this.resizingCorner) || !this.originBox) return;
      e.stopPropagation();

      const dx = e.clientX - this.startX;
      const dy = e.clientY - this.startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dpr = window.devicePixelRatio || 1;

      if (this.movingBox) {
        const nextX = clamp(Math.round(this.originBox.x + dx), 0, Math.max(0, vw - this.originBox.width));
        const nextY = clamp(Math.round(this.originBox.y + dy), 0, Math.max(0, vh - this.originBox.height));
        this.activeBox = {
          ...this.originBox,
          x: nextX,
          y: nextY,
          viewportWidth: vw,
          viewportHeight: vh,
          devicePixelRatio: dpr,
        };
      } else if (this.resizingCorner) {
        const orig = this.originBox;
        const right = orig.x + orig.width;
        const bottom = orig.y + orig.height;
        const minSize = 12;

        let x1 = orig.x;
        let y1 = orig.y;
        let x2 = right;
        let y2 = bottom;

        if (this.resizingCorner.includes('w')) {
          x1 = clamp(Math.round(orig.x + dx), 0, right - minSize);
        }
        if (this.resizingCorner.includes('e')) {
          x2 = clamp(Math.round(right + dx), orig.x + minSize, vw);
        }
        if (this.resizingCorner.includes('n')) {
          y1 = clamp(Math.round(orig.y + dy), 0, bottom - minSize);
        }
        if (this.resizingCorner.includes('s')) {
          y2 = clamp(Math.round(bottom + dy), orig.y + minSize, vh);
        }

        this.activeBox = {
          x: x1,
          y: y1,
          width: x2 - x1,
          height: y2 - y1,
          viewportWidth: vw,
          viewportHeight: vh,
          devicePixelRatio: dpr,
        };
      }

      if (this.activeBox) {
        this.renderBox(this.activeBox, true);
        if (!this.popoverManuallyMoved) {
          this.positionPopoverNearBox(this.activeBox);
        }
      }
    });

    const endBoxTransform = (e: PointerEvent) => {
      if (!this.movingBox && !this.resizingCorner) return;
      e.stopPropagation();
      this.movingBox = false;
      this.resizingCorner = null;
      this.originBox = null;
    };
    this.boxEl?.addEventListener('pointerup', endBoxTransform);
    this.boxEl?.addEventListener('pointercancel', endBoxTransform);

    // 2. Dragging the note popover by its header
    this.popoverHeaderEl?.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || !this.popoverEl || !this.popoverHeaderEl) return;
      e.stopPropagation();
      this.draggingPopover = true;
      this.popoverManuallyMoved = true;
      const rect = this.popoverEl.getBoundingClientRect();
      this.popoverDragOffsetX = e.clientX - rect.left;
      this.popoverDragOffsetY = e.clientY - rect.top;
      this.popoverHeaderEl.setPointerCapture(e.pointerId);
    });

    this.popoverHeaderEl?.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.draggingPopover || !this.popoverEl) return;
      e.stopPropagation();
      const rect = this.popoverEl.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, window.innerHeight - rect.height - 8);
      this.popoverEl.style.left = `${clamp(e.clientX - this.popoverDragOffsetX, 8, maxX)}px`;
      this.popoverEl.style.top = `${clamp(e.clientY - this.popoverDragOffsetY, 8, maxY)}px`;
    });

    const endPopoverDrag = () => {
      this.draggingPopover = false;
    };
    this.popoverHeaderEl?.addEventListener('pointerup', endPopoverDrag);
    this.popoverHeaderEl?.addEventListener('pointercancel', endPopoverDrag);

    // 3. Drawing a new red rectangle on the backdrop
    backdrop.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      const path = e.composedPath();
      if (
        (this.popoverEl && path.includes(this.popoverEl)) ||
        (this.boxEl && path.includes(this.boxEl))
      ) {
        return;
      }

      this.drawing = true;
      this.popoverManuallyMoved = false;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.activeBox = null;

      if (this.popoverEl) {
        this.popoverEl.style.display = 'none';
      }
      if (this.errorEl) {
        this.errorEl.textContent = '';
      }
      this.renderBox(
        {
          x: e.clientX,
          y: e.clientY,
          width: 0,
          height: 0,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio || 1,
        },
        false,
      );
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
      this.renderBox(box, false);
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
          this.boxEl.classList.remove('interactive');
        }
        return;
      }

      this.activeBox = box;
      this.renderBox(box, true);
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

  private renderBox(box: BoundingBox, interactive: boolean): void {
    if (!this.boxEl || !this.badgeEl) return;
    this.boxEl.style.display = 'block';
    this.boxEl.classList.toggle('interactive', interactive);
    this.boxEl.style.left = `${box.x}px`;
    this.boxEl.style.top = `${box.y}px`;
    this.boxEl.style.width = `${box.width}px`;
    this.boxEl.style.height = `${box.height}px`;

    this.badgeEl.style.top = box.y < 30 ? '4px' : '-26px';
    this.badgeEl.style.left = box.y < 30 ? '4px' : '-3px';
  }

  private positionPopoverNearBox(box: BoundingBox): void {
    if (!this.popoverEl) return;
    const cardWidth = Math.min(332, window.innerWidth - 24);
    const cardHeight = 198;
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
  }

  private openPopover(box: BoundingBox): void {
    if (!this.popoverEl || !this.textareaEl) return;
    this.popoverEl.style.display = 'block';
    this.positionPopoverNearBox(box);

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
    if (this.dialog) {
      if (this.dialog.open) {
        this.dialog.close();
      }
      this.dialog.remove();
    }
    this.dialog = null;
    this.boxEl = null;
    this.badgeEl = null;
    this.popoverEl = null;
    this.popoverHeaderEl = null;
    this.textareaEl = null;
    this.errorEl = null;
    this.submitBtn = null;
  }
}
