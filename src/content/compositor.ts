import type { BoundingBox } from '../shared/types';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load screenshot image'));
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function composeAnnotatedScreenshot(
  rawDataUrl: string,
  box: BoundingBox,
  annotationNumber: number,
): Promise<string> {
  const img = await loadImage(rawDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to get 2D canvas context');
  }

  ctx.drawImage(img, 0, 0);

  const scaleX = box.viewportWidth > 0 ? img.naturalWidth / box.viewportWidth : 1;
  const scaleY = box.viewportHeight > 0 ? img.naturalHeight / box.viewportHeight : 1;
  const scale = (scaleX + scaleY) / 2;

  const rx = box.x * scaleX;
  const ry = box.y * scaleY;
  const rw = Math.max(4, box.width * scaleX);
  const rh = Math.max(4, box.height * scaleY);

  // Subtle red highlight fill inside selected area
  ctx.save();
  ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
  ctx.fillRect(rx, ry, rw, rh);

  // Outer white hairline for contrast on dark/red backgrounds
  const strokeWidth = Math.max(2, Math.round(3 * scale));
  ctx.lineWidth = strokeWidth + Math.max(2, Math.round(2 * scale));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.strokeRect(rx, ry, rw, rh);

  // Crisp primary red rectangle
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = '#EF4444';
  ctx.strokeRect(rx, ry, rw, rh);

  // Numbered pill badge (#1, #2, ...)
  const label = `#${annotationNumber}`;
  const fontSize = Math.max(12, Math.round(13 * scale));
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const textWidth = ctx.measureText(label).width;
  const padX = Math.round(8 * scale);
  const badgeW = textWidth + padX * 2;
  const badgeH = Math.round(22 * scale);

  const badgeX = Math.min(Math.max(4, rx), canvas.width - badgeW - 4);
  const aboveY = ry - badgeH - Math.round(4 * scale);
  const badgeY = aboveY >= 4 ? aboveY : Math.min(ry + Math.round(4 * scale), canvas.height - badgeH - 4);

  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, Math.round(6 * scale));
  ctx.fillStyle = '#EF4444';
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, badgeX + padX, badgeY + badgeH / 2 + 0.5);
  ctx.restore();

  return canvas.toDataURL('image/png');
}
