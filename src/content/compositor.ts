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

function applyIrreversibleMosaicBlur(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  scale: number,
): void {
  const x = Math.max(0, Math.floor(rx));
  const y = Math.max(0, Math.floor(ry));
  const w = Math.min(canvas.width - x, Math.ceil(rw));
  const h = Math.min(canvas.height - y, Math.ceil(rh));
  if (w <= 0 || h <= 0) return;

  // Downscale to coarse mosaic grid then upscale without smoothing for irreversible redaction
  const blockSize = Math.max(10, Math.round(12 * scale));
  const smallW = Math.max(1, Math.round(w / blockSize));
  const smallH = Math.max(1, Math.round(h / blockSize));

  const temp = document.createElement('canvas');
  temp.width = smallW;
  temp.height = smallH;
  const tctx = temp.getContext('2d');
  if (!tctx) return;

  tctx.drawImage(canvas, x, y, w, h, 0, 0, smallW, smallH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(temp, 0, 0, smallW, smallH, x, y, w, h);

  // Subtle frosted veil + hairline border so redacted region looks deliberate and clean
  ctx.fillStyle = 'rgba(241, 245, 249, 0.22)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = Math.max(1, Math.round(1.5 * scale));
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

export async function composeAnnotatedScreenshot(
  rawDataUrl: string,
  boxes: BoundingBox[],
  annotationNumber: number,
  blurBoxes: BoundingBox[] = [],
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

  const refBox = boxes[0] ?? blurBoxes[0];
  const scaleX = refBox && refBox.viewportWidth > 0 ? img.naturalWidth / refBox.viewportWidth : 1;
  const scaleY = refBox && refBox.viewportHeight > 0 ? img.naturalHeight / refBox.viewportHeight : 1;
  const scale = (scaleX + scaleY) / 2;

  // 1. Apply privacy redaction (mosaic blur) boxes first
  for (const blur of blurBoxes) {
    applyIrreversibleMosaicBlur(
      ctx,
      canvas,
      blur.x * scaleX,
      blur.y * scaleY,
      Math.max(4, blur.width * scaleX),
      Math.max(4, blur.height * scaleY),
      scale,
    );
  }

  // 2. Draw crisp red callout rectangles
  const multi = boxes.length > 1;
  boxes.forEach((box, idx) => {
    const rx = box.x * scaleX;
    const ry = box.y * scaleY;
    const rw = Math.max(4, box.width * scaleX);
    const rh = Math.max(4, box.height * scaleY);

    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
    ctx.fillRect(rx, ry, rw, rh);

    const strokeWidth = Math.max(2, Math.round(3 * scale));
    ctx.lineWidth = strokeWidth + Math.max(2, Math.round(2 * scale));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.strokeRect(rx, ry, rw, rh);

    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = '#EF4444';
    ctx.strokeRect(rx, ry, rw, rh);

    const label = multi ? `#${annotationNumber}.${idx + 1}` : `#${annotationNumber}`;
    const fontSize = Math.max(12, Math.round(13 * scale));
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const textWidth = ctx.measureText(label).width;
    const padX = Math.round(8 * scale);
    const badgeW = textWidth + padX * 2;
    const badgeH = Math.round(22 * scale);

    const badgeX = Math.min(Math.max(4, rx), canvas.width - badgeW - 4);
    const aboveY = ry - badgeH - Math.round(4 * scale);
    const badgeY =
      aboveY >= 4 ? aboveY : Math.min(ry + Math.round(4 * scale), canvas.height - badgeH - 4);

    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, Math.round(6 * scale));
    ctx.fillStyle = '#EF4444';
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeX + padX, badgeY + badgeH / 2 + 0.5);
    ctx.restore();
  });

  return canvas.toDataURL('image/png');
}
