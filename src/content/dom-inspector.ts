import type { BoundingBox, DomContextSummary } from '../shared/types';

const INTERACTIVE_TAGS = new Set([
  'BUTTON',
  'A',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'LABEL',
  'SUMMARY',
]);

function isPathMarkElement(el: Element): boolean {
  return Boolean(
    el.closest('[data-pathmark-annotator="true"]') ||
      el.closest('[data-pathmark-hud="true"]') ||
      el.closest('[data-pathmark-ripple="true"]'),
  );
}

function escapeCssIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

function pickReadableClasses(el: Element): string[] {
  const classes = Array.from(el.classList).filter((cls) => {
    if (!cls || cls.length > 36) return false;
    // Skip Tailwind arbitrary values or noisy utility prefixes
    if (cls.includes('[') || cls.includes(':') || cls.includes('/')) return false;
    if (/^(p|m|px|py|mx|my|mt|mb|ml|mr|pt|pb|pl|pr|w|h|min-|max-|text-|bg-|border-|rounded|flex|grid|gap-|items-|justify-|space-|shadow|opacity-|z-|top-|left-|right-|bottom-|inset-)/.test(cls)) {
      return false;
    }
    return true;
  });
  return classes.slice(0, 2);
}

function buildCompactSelector(el: Element): string {
  const testId =
    el.getAttribute('data-testid') ||
    el.getAttribute('data-test-id') ||
    el.getAttribute('data-cy');
  if (testId) {
    return `[data-testid="${testId}"]`;
  }

  if (el.id && el.id.length <= 48 && !/^\d/.test(el.id)) {
    return `#${escapeCssIdent(el.id)}`;
  }

  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current !== document.body && current !== document.documentElement && depth < 3) {
    const tag = current.tagName.toLowerCase();
    if (current.id && current.id.length <= 48 && !/^\d/.test(current.id)) {
      parts.unshift(`#${escapeCssIdent(current.id)}`);
      break;
    }
    const aria = current.getAttribute('aria-label');
    if (depth === 0 && aria && aria.trim().length > 0 && aria.trim().length <= 36) {
      parts.unshift(`${tag}[aria-label="${aria.trim().replace(/"/g, '\\"')}"]`);
      break;
    }
    const nameAttr = current.getAttribute('name');
    if (depth === 0 && nameAttr && nameAttr.length <= 36) {
      parts.unshift(`${tag}[name="${nameAttr.replace(/"/g, '\\"')}"]`);
      break;
    }

    const classes = pickReadableClasses(current);
    const segment = classes.length > 0 ? `${tag}.${classes.map(escapeCssIdent).join('.')}` : tag;
    parts.unshift(segment);
    current = current.parentElement;
    depth++;
  }

  return parts.join(' > ') || el.tagName.toLowerCase();
}

function extractReadableText(el: Element): string {
  const candidates: (string | null | undefined)[] = [
    el.getAttribute('aria-label'),
    (el as HTMLInputElement).placeholder,
    (el as HTMLElement).innerText,
    el.textContent,
    el.getAttribute('title'),
    el.getAttribute('alt'),
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (cleaned.length > 0) {
      return cleaned.length > 80 ? `${cleaned.slice(0, 79)}…` : cleaned;
    }
  }
  return '';
}

function scoreElement(el: Element, box: BoundingBox): number {
  if (el === document.body || el === document.documentElement) return -100;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return -50;

  const boxArea = Math.max(1, box.width * box.height);
  const elArea = rect.width * rect.height;
  let score = 0;

  if (INTERACTIVE_TAGS.has(el.tagName)) score += 30;
  if (el.getAttribute('role')) score += 15;
  if (el.id || el.getAttribute('data-testid')) score += 12;

  // Prefer elements whose size is reasonably close to or contained inside the selection box
  if (elArea <= boxArea * 1.5) score += 20;
  if (elArea > boxArea * 6) score -= 25;

  const text = extractReadableText(el);
  if (text.length > 0 && text.length <= 60) score += 10;

  return score;
}

/**
 * Inspects the host DOM underneath the given viewport BoundingBox and returns
 * a high-SNR element summary (selector, tag, text, role) for AI Agents.
 */
export function inspectDomContextForBox(
  box: BoundingBox,
  overlayEl?: HTMLElement | null,
): DomContextSummary | undefined {
  const isModalDialog =
    typeof HTMLDialogElement !== 'undefined' &&
    overlayEl instanceof HTMLDialogElement &&
    overlayEl.open;
  const prevPointerEvents = overlayEl ? overlayEl.style.pointerEvents : '';
  const prevDisplay = overlayEl ? overlayEl.style.display : '';

  try {
    if (isModalDialog) {
      overlayEl.close();
    } else if (overlayEl) {
      overlayEl.style.pointerEvents = 'none';
      overlayEl.style.display = 'none';
    }

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const samplePoints: [number, number][] = [
      [cx, cy],
      [box.x + box.width * 0.25, box.y + box.height * 0.5],
      [box.x + box.width * 0.75, box.y + box.height * 0.5],
      [box.x + box.width * 0.5, box.y + box.height * 0.25],
      [box.x + box.width * 0.5, box.y + box.height * 0.75],
    ];

    const seen = new Set<Element>();
    const candidates: Element[] = [];

    for (const [px, py] of samplePoints) {
      if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
      const stack = document.elementsFromPoint(px, py);
      for (const el of stack) {
        if (seen.has(el) || isPathMarkElement(el)) continue;
        seen.add(el);
        candidates.push(el);
        if (candidates.length >= 24) break;
      }
    }

    if (candidates.length === 0) return undefined;

    candidates.sort((a, b) => scoreElement(b, box) - scoreElement(a, box));
    const best = candidates[0];
    if (!best || best === document.documentElement || best === document.body) {
      return undefined;
    }

    const role = best.getAttribute('role') || best.getAttribute('type') || undefined;
    return {
      selector: buildCompactSelector(best),
      tag: best.tagName.toLowerCase(),
      text: extractReadableText(best),
      ...(role ? { role } : {}),
    };
  } catch {
    return undefined;
  } finally {
    if (isModalDialog) {
      try {
        overlayEl.showModal();
      } catch {
        // Ignore if overlay is already being unmounted
      }
    } else if (overlayEl) {
      overlayEl.style.display = prevDisplay;
      overlayEl.style.pointerEvents = prevPointerEvents;
    }
  }
}
