export class ClickRippleLayer {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private listener: ((e: PointerEvent) => void) | null = null;
  private enabled = false;

  public mount(): void {
    if (this.host) {
      this.enabled = true;
      return;
    }

    const host = document.createElement('div');
    host.setAttribute('data-pathmark-ripple', 'true');
    host.style.cssText =
      'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147483645; overflow: hidden;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .ripple {
          position: fixed;
          width: 24px;
          height: 24px;
          margin-left: -12px;
          margin-top: -12px;
          border-radius: 50%;
          border: 2.5px solid rgba(239, 68, 68, 0.85);
          background: rgba(239, 68, 68, 0.16);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.65);
          pointer-events: none;
          transform: scale(0.45);
          opacity: 0.95;
          animation: pm-ripple 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes pm-ripple {
          0% {
            transform: scale(0.45);
            opacity: 0.95;
          }
          100% {
            transform: scale(2.4);
            opacity: 0;
          }
        }
      </style>
    `;

    this.host = host;
    this.shadow = shadow;
    this.enabled = true;

    this.listener = (e: PointerEvent) => {
      if (!this.enabled || !this.shadow || e.button !== 0) return;
      // Ignore clicks inside PathMark HUD or Annotator
      const path = e.composedPath();
      for (const node of path) {
        if (
          node instanceof Element &&
          (node.hasAttribute('data-pathmark-hud') || node.hasAttribute('data-pathmark-annotator'))
        ) {
          return;
        }
      }
      this.spawn(e.clientX, e.clientY);
    };

    document.documentElement.appendChild(host);
    window.addEventListener('pointerdown', this.listener, { capture: true, passive: true });
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  private spawn(x: number, y: number): void {
    if (!this.shadow) return;
    const el = document.createElement('span');
    el.className = 'ripple';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    this.shadow.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 450);
  }

  public unmount(): void {
    this.enabled = false;
    if (this.listener) {
      window.removeEventListener('pointerdown', this.listener, { capture: true });
      this.listener = null;
    }
    this.host?.remove();
    this.host = null;
    this.shadow = null;
  }
}
