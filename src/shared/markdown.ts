import {
  formatElapsedTime,
  formatReadableDateTime,
  getVideoFileExtension,
} from './format';
import type { AnnotationRecord, SessionRecord } from './types';

function oneLineSummary(note: string, maxLen = 60): string {
  const single = note.replace(/\s+/g, ' ').trim();
  if (!single) return '（无备注）';
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 1)}…`;
}

function formatBlockquote(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '> （未填写备注）';
  return trimmed
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

export function generateWalkthroughMarkdown(
  session: SessionRecord,
  annotations: AnnotationRecord[],
): string {
  const sorted = [...annotations].sort((a, b) => a.elapsedMs - b.elapsedMs || a.index - b.index);
  const durationLabel = formatElapsedTime(session.durationMs);
  const recordedAt = formatReadableDateTime(session.startedAtMs);
  const modeLabel = session.mode === 'tab' ? '当前标签页录制 (tabCapture)' : '窗口/屏幕录制 (getDisplayMedia)';

  const videoFilename = `recording.${getVideoFileExtension(session.mimeType)}`;

  const lines: string[] = [
    '# 产品走查记录 (PathMark Walkthrough Report)',
    '',
    `- **会话 ID**: \`${session.id}\``,
    `- **录制时间**: ${recordedAt}`,
    `- **录制模式**: ${modeLabel}`,
    `- **总时长**: \`${durationLabel}\``,
    `- **起点页面**: ${session.startUrl}`,
    `- **录屏文件**: [${videoFilename}](./${videoFilename})`,
    `- **标注数量**: ${sorted.length}`,
    '',
    '## 用户路径时间轴 (Timeline)',
    '',
  ];

  if (sorted.length === 0) {
    lines.push('_本次录制未添加空间框选标注。_', '');
  } else {
    sorted.forEach((ann, idx) => {
      const order = idx + 1;
      const summary = oneLineSummary(ann.note);
      lines.push(`${order}. \`[${ann.timestampLabel}]\` **${ann.url}** — #${order} ${summary}`);
    });
    lines.push('', '---', '', '## 详细卡点与标注 (Annotations)', '');

    sorted.forEach((ann, idx) => {
      const order = idx + 1;
      const seconds = (ann.elapsedMs / 1000).toFixed(1);
      const { x, y, width, height, viewportWidth, viewportHeight } = ann.box;
      const xPct = viewportWidth > 0 ? ((x / viewportWidth) * 100).toFixed(1) : '0.0';
      const yPct = viewportHeight > 0 ? ((y / viewportHeight) * 100).toFixed(1) : '0.0';
      const wPct = viewportWidth > 0 ? ((width / viewportWidth) * 100).toFixed(1) : '0.0';
      const hPct = viewportHeight > 0 ? ((height / viewportHeight) * 100).toFixed(1) : '0.0';

      const extraCount = ann.extraBoxes?.length ?? 0;
      const blurCount = ann.blurBoxes?.length ?? 0;
      const shapeExtras: string[] = [];
      if (extraCount > 0) shapeExtras.push(`同帧共 ${extraCount + 1} 个红框`);
      if (blurCount > 0) shapeExtras.push(`含 ${blurCount} 处打码`);
      const extraSuffix = shapeExtras.length > 0 ? `；${shapeExtras.join('，')}` : '';

      const itemLines: string[] = [
        `### #${order} · [${ann.timestampLabel}] ${oneLineSummary(ann.note, 48)}`,
        '',
        `- **时间戳**: \`${ann.timestampLabel}\` (${seconds}s)`,
        `- **页面 URL**: ${ann.url}`,
        `- **页面标题**: ${ann.pageTitle || '（无标题）'}`,
        `- **红框坐标**: \`x=${x}, y=${y}, w=${width}, h=${height}\` (视口 \`${viewportWidth}x${viewportHeight}\`，相对比例 \`${xPct}%, ${yPct}%, ${wPct}%×${hPct}%\`${extraSuffix})`,
      ];

      if (ann.domContext) {
        const textPart = ann.domContext.text ? ` · 文案 "${ann.domContext.text}"` : '';
        const rolePart = ann.domContext.role ? ` [role/type=${ann.domContext.role}]` : '';
        itemLines.push(
          `- **目标元素**: \`<${ann.domContext.tag}>\` \`${ann.domContext.selector}\`${rolePart}${textPart}`,
        );
      }

      itemLines.push(
        '- **关键帧截图**:',
        '',
        `![#${order} [${ann.timestampLabel}]](./screenshots/${ann.screenshotFilename})`,
        '',
        '**问题/观察备注**:',
        formatBlockquote(ann.note),
        '',
        '---',
        '',
      );

      lines.push(...itemLines);
    });
  }

  return lines.join('\n').trimEnd() + '\n';
}
