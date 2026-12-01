import { clamp, normalizeBoxFromPoints } from '../shared/format';
import type { BoundingBox } from '../shared/types';

export interface AnnotationOverlaySubmitResult {
  boxes: BoundingBox[];
  blurBoxes: BoundingBox[];
  note: string;
  overlayEl: HTMLElement | null;
}

export interface AnnotationOverlayOptions {
  rawDataUrl: string | null;
  annotationNumber: number;
  timestampLabel: string;
  onSubmit: (result: AnnotationOverlaySubmitResult) => Promise<void> | void;
  onCancel: () => void;
}

type ToolMode = 'red' | 'blur';
type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

interface DrawnShape {
  id: string;
  kind: ToolMode;
  box: BoundingBox;
  note: string;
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

export class AnnotatorOverlay {
  private dialog: HTMLDialogElement | null = null;
  private shapesLayerEl: HTMLDivElement | null = null;
  private draftBoxEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private popoverHeaderEl: HTMLDivElement | null = null;
  private popoverBadgeEl: HTMLSpanElement | null = null;
  private textareaEl: HTMLTextAreaElement | null = null;
  private errorEl: HTMLDivElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;
  private redModeBtn: HTMLButtonElement | null = null;
  private blurModeBtn: HTMLButtonElement | null = null;
  private undoBtn: HTMLButtonElement | null = null;

  private toolMode: ToolMode = 'red';
  private shapes: DrawnShape[] = [];
  private selectedShapeId: string | null = null;
  private blurOnlyNote = '';
  private shapeSeq = 0;

  private drawing = false;
  private activeTransform:
    | {
        shapeId: string;
        type: 'move' | 'resize';
        corner?: ResizeCorner;
        startX: number;
        startY: number;
        moved: boolean;
        originBox: BoundingBox;
      }
    | null = null;
  private draggingPopover = false;
  private popoverManuallyMoved = false;

  private drawStartX = 0;
  private drawStartY = 0;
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
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px 6px 9px;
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
          z-index: 5;
          cursor: default;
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
        .mode-group {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 2px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.07);
        }
        .mode-btn {
          border: none;
          border-radius: 999px;
          padding: 3px 10px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          background: transparent;
          color: #334155;
          transition: background 0.12s ease, color 0.12s ease;
        }
        .mode-btn.active {
          background: rgba(255, 255, 255, 0.86);
          color: #0f172a;
          box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
        }
        .undo-btn {
          border: 1px solid rgba(15, 23, 42, 0.12);
          border-radius: 999px;
          padding: 3px 9px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          background: rgba(255, 255, 255, 0.5);
          color: #334155;
        }
        .undo-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
        .hint-copy {
          font-size: 11px;
          color: #334155;
          padding-left: 2px;
        }
        .shapes-layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
          z-index: 2;
        }
        .selection-box {
          position: fixed;
          pointer-events: auto;
          cursor: move;
          border: 2.5px solid rgba(239, 68, 68, 0.78);
          background: rgba(239, 68, 68, 0.05);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85), 0 6px 18px rgba(15, 23, 42, 0.15);
          transition: border-color 0.12s ease, box-shadow 0.12s ease;
        }
        .selection-box.selected {
          border: 3px solid #ef4444;
          background: rgba(239, 68, 68, 0.08);
          box-shadow:
            0 0 0 2px rgba(255, 255, 255, 0.95),
            0 0 0 4px rgba(239, 68, 68, 0.25),
            0 10px 26px rgba(15, 23, 42, 0.22);
          z-index: 3;
        }
        .selection-box.blur-box {
          border: 2px dashed rgba(71, 85, 105, 0.75);
          background: rgba(241, 245, 249, 0.26);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          box-shadow: 0 4px 14px rgba(15, 23, 42, 0.12);
        }
        .draft-box {
          position: fixed;
          display: none;
          pointer-events: none;
          z-index: 3;
          border: 3px solid #ef4444;
          background: rgba(239, 68, 68, 0.07);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.9);
        }
        .draft-box.blur-box {
          border: 2px dashed rgba(71, 85, 105, 0.75);
          background: rgba(241, 245, 249, 0.26);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
        }
        .box-badge {
          position: absolute;
          top: -26px;
          left: -3px;
          padding: 2px 8px;
          border-radius: 7px;
          background: rgba(239, 68, 68, 0.88);
          color: #fff;
          font-size: 12px;
          font-weight: 700;
          line-height: 18px;
          white-space: nowrap;
          pointer-events: none;
          box-shadow: 0 2px 6px rgba(239, 68, 68, 0.35);
        }
        .selection-box.selected .box-badge {
          background: #ef4444;
        }
        .blur-box .box-badge {
          background: rgba(15, 23, 42, 0.78);
          box-shadow: 0 2px 6px rgba(15, 23, 42, 0.2);
          font-size: 11px;
        }
        .box-remove {
          position: absolute;
          top: -11px;
          right: -11px;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          border: 1.5px solid #ffffff;
          background: rgba(15, 23, 42, 0.85);
          color: #ffffff;
          font-size: 12px;
          line-height: 16px;
          text-align: center;
          padding: 0;
          cursor: pointer;
          opacity: 0;
          transition: opacity 0.12s ease;
        }
        .selection-box:hover .box-remove,
        .selection-box.selected .box-remove {
          opacity: 1;
        }
        .handle {
          position: absolute;
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background: #ffffff;
          border: 2px solid #ef4444;
          box-shadow: 0 1px 4px rgba(15, 23, 42, 0.25);
        }
        .blur-box .handle {
          border-color: #475569;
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
        .action-btn {
          border: none;
          border-radius: 999px;
          padding: 6px 13px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: transform 0.1s ease, background 0.15s ease, box-shadow 0.15s ease;
        }
        .action-btn:active { transform: scale(0.97); }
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
          <div class="mode-group">
            <button type="button" class="mode-btn active" data-mode="red">红框</button>
            <button type="button" class="mode-btn" data-mode="blur">打码</button>
          </div>
          <button type="button" class="undo-btn" disabled>撤销</button>
          <span class="hint-copy">点选任意红框可编辑对应备注 · Esc 取消</span>
        </div>
        <div class="shapes-layer"></div>
        <div class="draft-box"></div>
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
            <span class="shortcut-tip">点击其他红框切换备注</span>
            <div class="btn-group">
              <button type="button" class="action-btn btn-cancel">取消 (Esc)</button>
              <button type="button" class="action-btn btn-submit">确认保存</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.dialog = dialog;
    const backdrop = shadow.querySelector('.backdrop') as HTMLDivElement;
    const hintBar = shadow.querySelector('.hint-bar') as HTMLDivElement;
    this.shapesLayerEl = shadow.querySelector('.shapes-layer') as HTMLDivElement;
    this.draftBoxEl = shadow.querySelector('.draft-box') as HTMLDivElement;
    this.popoverEl = shadow.querySelector('.popover') as HTMLDivElement;
    this.popoverHeaderEl = shadow.querySelector('.popover-header') as HTMLDivElement;
    this.popoverBadgeEl = shadow.querySelector('.popover-badge') as HTMLSpanElement;
    this.textareaEl = shadow.querySelector('textarea') as HTMLTextAreaElement;
    this.errorEl = shadow.querySelector('.error-text') as HTMLDivElement;
    this.submitBtn = shadow.querySelector('.btn-submit') as HTMLButtonElement;
    this.redModeBtn = shadow.querySelector('[data-mode="red"]') as HTMLButtonElement;
    this.blurModeBtn = shadow.querySelector('[data-mode="blur"]') as HTMLButtonElement;
    this.undoBtn = shadow.querySelector('.undo-btn') as HTMLButtonElement;
    const cancelBtn = shadow.querySelector('.btn-cancel') as HTMLButtonElement;

    dialog.addEventListener('focusin', (e) => e.stopPropagation());
    dialog.addEventListener('focusout', (e) => e.stopPropagation());
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.cancel();
    });

    this.bindEvents(backdrop, hintBar, cancelBtn);
    document.documentElement.appendChild(dialog);
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
  }

  private setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    this.redModeBtn?.classList.toggle('active', mode === 'red');
    this.blurModeBtn?.classList.toggle('active', mode === 'blur');
  }

  private getRedShapes(): DrawnShape[] {
    return this.shapes.filter((s) => s.kind === 'red');
  }

  private getLabelForRedShape(shapeId: string): string {
    const reds = this.getRedShapes();
    if (reds.length <= 1) {
      return `#${this.options.annotationNumber}`;
    }
    const idx = reds.findIndex((s) => s.id === shapeId);
    return idx >= 0 ? `#${this.options.annotationNumber}.${idx + 1}` : `#${this.options.annotationNumber}`;
  }

  private saveCurrentTextareaToState(): void {
    if (!this.textareaEl) return;
    if (this.selectedShapeId) {
      const active = this.shapes.find((s) => s.id === this.selectedShapeId);
      if (active) {
        active.note = this.textareaEl.value;
        return;
      }
    }
    this.blurOnlyNote = this.textareaEl.value;
  }

  private selectRedShape(shapeId: string, options?: { focus?: boolean; reposition?: boolean }): void {
    this.saveCurrentTextareaToState();
    const shape = this.shapes.find((s) => s.id === shapeId && s.kind === 'red');
    if (!shape) return;

    this.selectedShapeId = shape.id;
    this.popoverManuallyMoved = false;
    this.renderShapes();

    if (this.popoverBadgeEl) {
      this.popoverBadgeEl.textContent = this.getLabelForRedShape(shape.id);
    }
    if (this.textareaEl) {
      this.textareaEl.value = shape.note;
    }
    if (this.errorEl) {
      this.errorEl.textContent = '';
    }
    if (this.popoverEl) {
      this.popoverEl.style.display = 'block';
      if (options?.reposition !== false) {
        this.positionPopoverNearBox(shape.box);
      }
    }
    if (options?.focus) {
      window.setTimeout(() => {
        this.textareaEl?.focus();
        const len = this.textareaEl?.value.length ?? 0;
        this.textareaEl?.setSelectionRange(len, len);
      }, 0);
    }
  }

  private syncSelectionAfterRemoval(): void {
    const reds = this.getRedShapes();
    if (reds.length > 0) {
      const stillExists = reds.some((s) => s.id === this.selectedShapeId);
      const nextId = stillExists ? this.selectedShapeId! : reds[reds.length - 1].id;
      this.selectedShapeId = nextId;
      const active = reds.find((s) => s.id === nextId)!;
      if (this.popoverBadgeEl) {
        this.popoverBadgeEl.textContent = this.getLabelForRedShape(nextId);
      }
      if (this.textareaEl) {
        this.textareaEl.value = active.note;
      }
      if (this.popoverEl) {
        this.popoverEl.style.display = 'block';
        this.positionPopoverNearBox(active.box);
      }
      this.renderShapes();
      return;
    }

    this.selectedShapeId = null;
    this.renderShapes();
    if (this.shapes.length === 0) {
      if (this.popoverEl) this.popoverEl.style.display = 'none';
    } else {
      const lastBlur = this.shapes[this.shapes.length - 1];
      if (this.popoverBadgeEl) {
        this.popoverBadgeEl.textContent = `#${this.options.annotationNumber}`;
      }
      if (this.textareaEl) {
        this.textareaEl.value = this.blurOnlyNote;
      }
      if (this.popoverEl) {
        this.popoverEl.style.display = 'block';
        this.positionPopoverNearBox(lastBlur.box);
      }
    }
  }

  private renderShapes(): void {
    if (!this.shapesLayerEl) return;
    this.shapesLayerEl.innerHTML = '';

    const redShapes = this.getRedShapes();
    const multiRed = redShapes.length > 1;
    let redIdx = 0;

    for (const shape of this.shapes) {
      const el = document.createElement('div');
      const isSelected = shape.kind === 'red' && shape.id === this.selectedShapeId;
      el.className =
        shape.kind === 'blur'
          ? 'selection-box blur-box'
          : isSelected
            ? 'selection-box selected'
            : 'selection-box';
      el.dataset.shapeId = shape.id;
      el.style.left = `${shape.box.x}px`;
      el.style.top = `${shape.box.y}px`;
      el.style.width = `${shape.box.width}px`;
      el.style.height = `${shape.box.height}px`;

      const badge = document.createElement('span');
      badge.className = 'box-badge';
      if (shape.kind === 'red') {
        redIdx++;
        const baseLabel = multiRed
          ? `#${this.options.annotationNumber}.${redIdx}`
          : `#${this.options.annotationNumber}`;
        badge.textContent = shape.note.trim() ? `${baseLabel} ✓` : baseLabel;
      } else {
        badge.textContent = '打码';
      }
      badge.style.top = shape.box.y < 30 ? '4px' : '-26px';
      badge.style.left = shape.box.y < 30 ? '4px' : '-3px';
      el.appendChild(badge);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'box-remove';
      removeBtn.textContent = '×';
      removeBtn.title = '移除此框';
      removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.saveCurrentTextareaToState();
        this.shapes = this.shapes.filter((s) => s.id !== shape.id);
        this.syncSelectionAfterRemoval();
      });
      el.appendChild(removeBtn);

      for (const corner of ['nw', 'ne', 'sw', 'se'] as ResizeCorner[]) {
        const handle = document.createElement('span');
        handle.className = `handle handle-${corner}`;
        handle.dataset.corner = corner;
        el.appendChild(handle);
      }

      el.addEventListener('pointerdown', (e: PointerEvent) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.classList.contains('box-remove')) return;
        e.stopPropagation();

        if (shape.kind === 'red' && this.selectedShapeId !== shape.id) {
          // Save previous box note and switch active selection immediately without recreating DOM mid-drag
          this.saveCurrentTextareaToState();
          this.selectedShapeId = shape.id;
          this.popoverManuallyMoved = false;
          if (this.popoverBadgeEl) {
            this.popoverBadgeEl.textContent = this.getLabelForRedShape(shape.id);
          }
          if (this.textareaEl) {
            this.textareaEl.value = shape.note;
          }
          if (this.errorEl) {
            this.errorEl.textContent = '';
          }
          if (this.popoverEl) {
            this.popoverEl.style.display = 'block';
            this.positionPopoverNearBox(shape.box);
          }
          for (const node of this.shapesLayerEl?.querySelectorAll('.selection-box') ?? []) {
            node.classList.toggle('selected', (node as HTMLElement).dataset.shapeId === shape.id);
          }
        }

        const corner = target?.dataset?.corner as ResizeCorner | undefined;
        this.activeTransform = {
          shapeId: shape.id,
          type: corner ? 'resize' : 'move',
          corner,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          originBox: { ...shape.box },
        };
        el.setPointerCapture(e.pointerId);
      });

      el.addEventListener('pointermove', (e: PointerEvent) => {
        if (!this.activeTransform || this.activeTransform.shapeId !== shape.id) return;
        e.stopPropagation();

        const dx = e.clientX - this.activeTransform.startX;
        const dy = e.clientY - this.activeTransform.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          this.activeTransform.moved = true;
        }
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const dpr = window.devicePixelRatio || 1;
        const orig = this.activeTransform.originBox;

        if (this.activeTransform.type === 'move') {
          shape.box = {
            ...orig,
            x: clamp(Math.round(orig.x + dx), 0, Math.max(0, vw - orig.width)),
            y: clamp(Math.round(orig.y + dy), 0, Math.max(0, vh - orig.height)),
            viewportWidth: vw,
            viewportHeight: vh,
            devicePixelRatio: dpr,
          };
        } else if (this.activeTransform.corner) {
          const right = orig.x + orig.width;
          const bottom = orig.y + orig.height;
          const minSize = 12;
          let x1 = orig.x;
          let y1 = orig.y;
          let x2 = right;
          let y2 = bottom;

          if (this.activeTransform.corner.includes('w')) {
            x1 = clamp(Math.round(orig.x + dx), 0, right - minSize);
          }
          if (this.activeTransform.corner.includes('e')) {
            x2 = clamp(Math.round(right + dx), orig.x + minSize, vw);
          }
          if (this.activeTransform.corner.includes('n')) {
            y1 = clamp(Math.round(orig.y + dy), 0, bottom - minSize);
          }
          if (this.activeTransform.corner.includes('s')) {
            y2 = clamp(Math.round(bottom + dy), orig.y + minSize, vh);
          }

          shape.box = {
            x: x1,
            y: y1,
            width: x2 - x1,
            height: y2 - y1,
            viewportWidth: vw,
            viewportHeight: vh,
            devicePixelRatio: dpr,
          };
        }

        el.style.left = `${shape.box.x}px`;
        el.style.top = `${shape.box.y}px`;
        el.style.width = `${shape.box.width}px`;
        el.style.height = `${shape.box.height}px`;
        badge.style.top = shape.box.y < 30 ? '4px' : '-26px';
        badge.style.left = shape.box.y < 30 ? '4px' : '-3px';

        if (!this.popoverManuallyMoved && shape.id === this.selectedShapeId) {
          this.positionPopoverNearBox(shape.box);
        }
      });

      const endTransform = (e: PointerEvent) => {
        if (!this.activeTransform || this.activeTransform.shapeId !== shape.id) return;
        e.stopPropagation();
        const wasClick = !this.activeTransform.moved;
        this.activeTransform = null;
        if (shape.kind === 'red' && wasClick) {
          this.selectRedShape(shape.id, { focus: true, reposition: true });
        }
      };
      el.addEventListener('pointerup', endTransform);
      el.addEventListener('pointercancel', endTransform);

      this.shapesLayerEl.appendChild(el);
    }

    if (this.undoBtn) {
      this.undoBtn.disabled = this.shapes.length === 0;
    }
  }

  private bindEvents(
    backdrop: HTMLDivElement,
    hintBar: HTMLDivElement,
    cancelBtn: HTMLButtonElement,
  ): void {
    this.redModeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setToolMode('red');
    });

    this.blurModeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setToolMode('blur');
    });

    this.undoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.shapes.length === 0) return;
      this.saveCurrentTextareaToState();
      this.shapes.pop();
      this.syncSelectionAfterRemoval();
    });

    this.textareaEl?.addEventListener('input', () => {
      this.saveCurrentTextareaToState();
      // Refresh ✓ indicator on the currently selected red box badge
      if (this.selectedShapeId && this.shapesLayerEl) {
        const el = this.shapesLayerEl.querySelector(
          `.selection-box[data-shape-id="${this.selectedShapeId}"] .box-badge`,
        );
        const shape = this.shapes.find((s) => s.id === this.selectedShapeId);
        if (el && shape && shape.kind === 'red') {
          const base = this.getLabelForRedShape(shape.id);
          el.textContent = shape.note.trim() ? `${base} ✓` : base;
        }
      }
    });

    // Dragging the note popover by its header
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

    // Drawing a new red/blur rectangle on empty backdrop
    backdrop.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      const path = e.composedPath();
      if (
        (this.popoverEl && path.includes(this.popoverEl)) ||
        path.includes(hintBar) ||
        (this.shapesLayerEl && path.includes(this.shapesLayerEl))
      ) {
        return;
      }

      this.saveCurrentTextareaToState();
      this.drawing = true;
      this.drawStartX = e.clientX;
      this.drawStartY = e.clientY;
      if (this.errorEl) {
        this.errorEl.textContent = '';
      }
      if (this.draftBoxEl) {
        this.draftBoxEl.className = this.toolMode === 'blur' ? 'draft-box blur-box' : 'draft-box';
        this.draftBoxEl.style.display = 'block';
        this.draftBoxEl.style.left = `${e.clientX}px`;
        this.draftBoxEl.style.top = `${e.clientY}px`;
        this.draftBoxEl.style.width = '0px';
        this.draftBoxEl.style.height = '0px';
      }
      backdrop.setPointerCapture(e.pointerId);
    });

    backdrop.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.drawing || !this.draftBoxEl) return;
      const box = normalizeBoxFromPoints(
        this.drawStartX,
        this.drawStartY,
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        window.devicePixelRatio || 1,
      );
      this.draftBoxEl.style.left = `${box.x}px`;
      this.draftBoxEl.style.top = `${box.y}px`;
      this.draftBoxEl.style.width = `${box.width}px`;
      this.draftBoxEl.style.height = `${box.height}px`;
    });

    const finishDrag = (e: PointerEvent) => {
      if (!this.drawing) return;
      this.drawing = false;
      if (this.draftBoxEl) {
        this.draftBoxEl.style.display = 'none';
      }

      const box = normalizeBoxFromPoints(
        this.drawStartX,
        this.drawStartY,
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        window.devicePixelRatio || 1,
      );

      if (box.width < 8 || box.height < 8) {
        return;
      }

      const newShape: DrawnShape = {
        id: `shape-${++this.shapeSeq}`,
        kind: this.toolMode,
        box,
        note: '',
      };
      this.shapes.push(newShape);

      if (newShape.kind === 'red') {
        this.selectRedShape(newShape.id, { focus: true, reposition: true });
      } else {
        this.renderShapes();
        const popoverWasHidden =
          !this.popoverEl || this.popoverEl.style.display === 'none' || !this.popoverEl.style.display;
        if (popoverWasHidden && this.popoverEl && this.textareaEl) {
          if (this.popoverBadgeEl) {
            this.popoverBadgeEl.textContent = `#${this.options.annotationNumber}`;
          }
          this.textareaEl.value = this.blurOnlyNote;
          this.popoverEl.style.display = 'block';
          this.positionPopoverNearBox(box);
          window.setTimeout(() => this.textareaEl?.focus(), 0);
        }
      }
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

  private buildCombinedNote(): string {
    this.saveCurrentTextareaToState();
    const reds = this.getRedShapes();
    if (reds.length === 0) {
      return this.blurOnlyNote.trim();
    }
    if (reds.length === 1) {
      return reds[0].note.trim();
    }

    const parts: string[] = [];
    reds.forEach((shape, idx) => {
      const trimmed = shape.note.trim();
      if (trimmed) {
        parts.push(`[#${this.options.annotationNumber}.${idx + 1}] ${trimmed}`);
      }
    });
    return parts.join('\n');
  }

  private async submit(): Promise<void> {
    if (this.submitting || this.shapes.length === 0 || !this.textareaEl) return;
    const note = this.buildCombinedNote();
    if (!note) {
      if (this.errorEl) {
        this.errorEl.textContent = '请至少为一个红框输入备注，或按 Esc 取消标注';
      }
      this.textareaEl.focus();
      return;
    }

    const redBoxes = this.getRedShapes().map((s) => s.box);
    const blurBoxes = this.shapes.filter((s) => s.kind === 'blur').map((s) => s.box);

    this.submitting = true;
    if (this.submitBtn) {
      this.submitBtn.disabled = true;
      this.submitBtn.textContent = '保存中…';
    }

    try {
      await this.options.onSubmit({
        boxes: redBoxes,
        blurBoxes,
        note,
        overlayEl: this.dialog,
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
    this.shapesLayerEl = null;
    this.draftBoxEl = null;
    this.popoverEl = null;
    this.popoverHeaderEl = null;
    this.popoverBadgeEl = null;
    this.textareaEl = null;
    this.errorEl = null;
    this.submitBtn = null;
    this.redModeBtn = null;
    this.blurModeBtn = null;
    this.undoBtn = null;
  }
}
