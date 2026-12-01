import { describe, expect, it } from 'vitest';
import { generateWalkthroughMarkdown } from '../../src/shared/markdown';
import type { AnnotationRecord, SessionRecord } from '../../src/shared/types';

describe('generateWalkthroughMarkdown', () => {
  const session: SessionRecord = {
    id: 'sess-123',
    startedAtMs: new Date('2026-12-01T12:00:00Z').getTime(),
    endedAtMs: new Date('2026-12-01T12:01:15Z').getTime(),
    durationMs: 75_000,
    mode: 'tab',
    startUrl: 'https://app.example.com/onboarding',
    startTitle: 'Onboarding',
    mimeType: 'video/webm',
    videoSizeBytes: 204800,
    status: 'completed',
  };

  it('handles zero annotations cleanly', () => {
    const md = generateWalkthroughMarkdown(session, []);
    expect(md).toContain('# 产品走查记录');
    expect(md).toContain('`01:15`');
    expect(md).toContain('未添加空间框选标注');
  });

  it('formats timeline and detailed annotation sections in chronological order', () => {
    const annotations: AnnotationRecord[] = [
      {
        id: 'a2',
        sessionId: 'sess-123',
        index: 2,
        createdAtMs: session.startedAtMs + 42_000,
        elapsedMs: 42_000,
        timestampLabel: '00:42',
        url: 'https://app.example.com/checkout',
        pageTitle: 'Checkout',
        note: '支付按钮被底部悬浮栏遮挡\n需要增加底部 padding',
        box: {
          x: 200,
          y: 600,
          width: 300,
          height: 60,
          viewportWidth: 1200,
          viewportHeight: 800,
          devicePixelRatio: 2,
        },
        screenshotBlob: new Blob(['png'], { type: 'image/png' }),
        screenshotFilename: '02-00m42s.png',
      },
      {
        id: 'a1',
        sessionId: 'sess-123',
        index: 1,
        createdAtMs: session.startedAtMs + 10_000,
        elapsedMs: 10_000,
        timestampLabel: '00:10',
        url: 'https://app.example.com/onboarding',
        pageTitle: 'Onboarding',
        note: '缺少跳过引导按钮',
        box: {
          x: 60,
          y: 80,
          width: 240,
          height: 80,
          viewportWidth: 1200,
          viewportHeight: 800,
          devicePixelRatio: 2,
        },
        extraBoxes: [
          {
            x: 320,
            y: 80,
            width: 120,
            height: 40,
            viewportWidth: 1200,
            viewportHeight: 800,
            devicePixelRatio: 2,
          },
        ],
        blurBoxes: [
          {
            x: 10,
            y: 10,
            width: 80,
            height: 20,
            viewportWidth: 1200,
            viewportHeight: 800,
            devicePixelRatio: 2,
          },
        ],
        domContext: {
          selector: '#skip-btn',
          tag: 'button',
          text: '跳过',
          role: 'button',
        },
        screenshotBlob: new Blob(['png'], { type: 'image/png' }),
        screenshotFilename: '01-00m10s.png',
      },
    ];

    const md = generateWalkthroughMarkdown(session, annotations);
    const firstPos = md.indexOf('01-00m10s.png');
    const secondPos = md.indexOf('02-00m42s.png');

    expect(firstPos).toBeGreaterThan(-1);
    expect(secondPos).toBeGreaterThan(firstPos);
    expect(md).toContain('1. `[00:10]` **https://app.example.com/onboarding** — #1 缺少跳过引导按钮');
    expect(md).toContain('同帧共 2 个红框，含 1 处打码');
    expect(md).toContain('**目标元素**: `<button>` `#skip-btn` [role/type=button] · 文案 "跳过"');
    expect(md).toContain('> 支付按钮被底部悬浮栏遮挡\n> 需要增加底部 padding');
    expect(md).toContain('![#2 [00:42]](./screenshots/02-00m42s.png)');
    expect(md).toContain('`x=200, y=600, w=300, h=60`');
  });
});
