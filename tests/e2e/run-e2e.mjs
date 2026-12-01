import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const distDir = path.join(rootDir, 'dist');

function computeUnpackedExtensionId(unpackedDir) {
  const hex = crypto.createHash('sha256').update(path.resolve(unpackedDir)).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join('');
}

function startFixtureServer() {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/step2') {
      res.end(`<!doctype html>
<html>
  <head><title>PathMark Fixture - Step 2 Checkout</title></head>
  <body style="margin:0; font-family: sans-serif; background:#f8fafc; padding:48px;">
    <h1 style="color:#0f172a;">Step 2: 结算确认页</h1>
    <p id="hint" style="color:#475569;">请检查支付按钮与提示文案的间距。</p>
    <div style="margin-top:40px; padding:24px; background:#fff; border:1px solid #cbd5e1; border-radius:12px; width:420px;">
      <button id="pay-btn" style="padding:12px 24px; background:#2563eb; color:#fff; border:none; border-radius:8px; font-size:16px;">立即支付 ¥99</button>
    </div>
  </body>
</html>`);
      return;
    }

    res.end(`<!doctype html>
<html>
  <head><title>PathMark Fixture - Step 1 Onboarding</title></head>
  <body style="margin:0; font-family: sans-serif; background:#eef2ff; padding:48px;">
    <h1 style="color:#1e293b;">Step 1: 产品引导页</h1>
    <p style="color:#475569;">用于 E2E 验证 Alt+A 框选红框、输入备注、跨页跳转与导出报告。</p>
    <div style="margin-top:32px; padding:24px; background:#fff; border:1px solid #cbd5e1; border-radius:12px; width:420px;">
      <input id="email" type="text" placeholder="输入邮箱" style="padding:8px 12px; width:220px;" />
      <a id="next-link" href="/step2" style="display:inline-block; margin-left:12px; padding:10px 16px; background:#0f172a; color:#fff; border-radius:8px; text-decoration:none;">进入下一步</a>
      <button id="open-modal-btn" type="button" style="margin-top:12px; padding:8px 14px; background:#4f46e5; color:#fff; border:none; border-radius:8px;">打开顶部弹窗</button>
    </div>
    <dialog id="demo-modal" style="width:420px; padding:24px; border-radius:14px; border:1px solid #cbd5e1;">
      <h2 style="margin-top:0;">Create a slot</h2>
      <input id="modal-input" type="text" placeholder="What will it keep?" style="width:100%; padding:8px;" />
    </dialog>
    <script>
      document.getElementById('open-modal-btn').addEventListener('click', () => {
        document.body.style.pointerEvents = 'none';
        const dlg = document.getElementById('demo-modal');
        dlg.style.pointerEvents = 'auto';
        dlg.showModal();
      });
    </script>
  </body>
</html>`);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

async function assertFirstScreenshotHasRedBox(reviewPage) {
  const hasRedPixels = await reviewPage.evaluate(() => {
    const img = document.querySelector('.ann-shot');
    if (!img || !img.complete || img.naturalWidth === 0) return false;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let redHits = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 210 && data[i + 1] < 95 && data[i + 2] < 95) {
        redHits++;
      }
    }
    return redHits > 50;
  });
  assert.ok(hasRedPixels, 'Expected red bounding box pixels in captured screenshot');
}

async function runTabCaptureScenario(baseUrl) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pathmark-e2e-tab-'));
  const expectedExtId = computeUnpackedExtensionId(distDir);
  let context;

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      acceptDownloads: true,
      args: [
        '--headless=new',
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        `--allowlisted-extension-id=${expectedExtId}`,
        '--no-sandbox',
      ],
    });

    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
    }
    const extensionId = new URL(sw.url()).host;

    const targetPage = await context.newPage();
    await targetPage.setViewportSize({ width: 1280, height: 800 });
    await targetPage.goto(`${baseUrl}/step1`, { waitUntil: 'domcontentloaded' });

    const unrelatedPage = await context.newPage();
    await unrelatedPage.goto(`${baseUrl}/step2`, { waitUntil: 'domcontentloaded' });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, {
      waitUntil: 'domcontentloaded',
    });

    const startRes = await popupPage.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      const targetTab = tabs[0];
      if (!targetTab?.id || !targetTab.windowId) {
        return { ok: false, error: 'Target tab not found' };
      }
      return await chrome.runtime.sendMessage({
        type: 'START_TAB_RECORDING',
        tabId: targetTab.id,
        windowId: targetTab.windowId,
        url: targetTab.url || '',
        title: targetTab.title || '',
      });
    }, `${baseUrl}/step1`);
    assert.ok(startRes?.ok, `Expected tabCapture start ok, got ${JSON.stringify(startRes)}`);
    await popupPage.close();

    // Verify HUD mounts ONLY on recorded tab, NOT on unrelated tab
    await targetPage.bringToFront();
    const hud = targetPage.locator('[data-pathmark-hud="true"]');
    await hud.waitFor({ state: 'attached', timeout: 10_000 });
    assert.equal(await unrelatedPage.locator('[data-pathmark-hud="true"]').count(), 0);

    // Verify pure Discard ("放弃") ends recording cleanly without opening review.html
    const pagesBeforeDiscard = context.pages().length;
    await targetPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-discard')?.click();
    });
    await hud.waitFor({ state: 'detached', timeout: 10_000 });
    await targetPage.waitForTimeout(400);
    assert.equal(
      context.pages().filter((p) => p.url().includes('/review.html')).length,
      0,
      'Discard must not open review.html',
    );
    assert.equal(context.pages().length, pagesBeforeDiscard);

    // Start a fresh recording immediately after discard
    const popupPage2 = await context.newPage();
    await popupPage2.goto(`chrome-extension://${extensionId}/popup.html`, {
      waitUntil: 'domcontentloaded',
    });
    const restartRes = await popupPage2.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      const targetTab = tabs[0];
      return await chrome.runtime.sendMessage({
        type: 'START_TAB_RECORDING',
        tabId: targetTab.id,
        windowId: targetTab.windowId,
        url: targetTab.url || '',
        title: targetTab.title || '',
      });
    }, `${baseUrl}/step1`);
    assert.ok(restartRes?.ok, `Expected fresh recording after discard, got ${JSON.stringify(restartRes)}`);
    await popupPage2.close();

    await targetPage.bringToFront();
    await hud.waitFor({ state: 'attached', timeout: 10_000 });

    await targetPage.waitForTimeout(1300);

    // Pause recording via HUD, verify paused state & frozen clock, then resume
    await targetPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-pause')?.click();
    });
    await targetPage.waitForFunction(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      return host?.shadowRoot?.querySelector('.btn-pause')?.textContent === '继续';
    }, { timeout: 5000 });
    await targetPage.waitForTimeout(1200);
    await targetPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-pause')?.click();
    });
    await targetPage.waitForFunction(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      return host?.shadowRoot?.querySelector('.btn-pause')?.textContent === '暂停';
    }, { timeout: 5000 });

    // Open a native <dialog>.showModal() with body pointer-events:none (Top Layer modal test)
    await targetPage.click('#open-modal-btn');
    await targetPage.waitForFunction(() => document.getElementById('demo-modal')?.open === true);

    await targetPage.keyboard.press('Alt+a');
    const annotator = targetPage.locator('[data-pathmark-annotator="true"]');
    await annotator.waitFor({ state: 'attached', timeout: 10_000 });

    await targetPage.mouse.move(110, 120);
    await targetPage.mouse.down();
    await targetPage.mouse.move(360, 230, { steps: 5 });
    await targetPage.mouse.up();

    // Drag inside the red box to move it (+60px right, +40px down) and verify coordinates update
    const boxBeforeMove = await targetPage.evaluate(() => {
      const el = document.querySelector('[data-pathmark-annotator-shadow="true"]')?.shadowRoot?.querySelector('.selection-box');
      return el ? { left: parseInt(el.style.left, 10), top: parseInt(el.style.top, 10) } : null;
    });
    await targetPage.mouse.move(220, 175);
    await targetPage.mouse.down();
    await targetPage.mouse.move(280, 215, { steps: 4 });
    await targetPage.mouse.up();
    const boxAfterMove = await targetPage.evaluate(() => {
      const el = document.querySelector('[data-pathmark-annotator-shadow="true"]')?.shadowRoot?.querySelector('.selection-box');
      return el ? { left: parseInt(el.style.left, 10), top: parseInt(el.style.top, 10) } : null;
    });
    assert.ok(
      boxBeforeMove && boxAfterMove && boxAfterMove.left > boxBeforeMove.left + 40 && boxAfterMove.top > boxBeforeMove.top + 25,
      `Expected red box to move when dragged inside: before=${JSON.stringify(boxBeforeMove)}, after=${JSON.stringify(boxAfterMove)}`,
    );

    const textarea = targetPage.locator('[data-pathmark-annotator-shadow="true"] textarea');
    await textarea.waitFor({ state: 'visible', timeout: 5000 });
    await textarea.fill('tabCapture 顶部弹窗上方红框标注');
    await textarea.press('Enter');
    await annotator.waitFor({ state: 'detached', timeout: 5000 });

    // Underlying page modal must stay open after annotation completes
    const modalStillOpen = await targetPage.evaluate(() => document.getElementById('demo-modal')?.open === true);
    assert.equal(modalStillOpen, true, 'Underlying page dialog should stay open after annotation');

    const reviewPromise = context.waitForEvent('page', {
      predicate: (p) => p.url().includes('/review.html'),
      timeout: 15_000,
    });
    await targetPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-stop')?.click();
    });
    const reviewPage = await reviewPromise;
    await reviewPage.waitForLoadState('domcontentloaded');
    await reviewPage.waitForSelector('#workspace:not([hidden])', { timeout: 10_000 });

    await reviewPage.waitForFunction(() => {
      const v = document.getElementById('videoPlayer');
      return v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0;
    }, { timeout: 10_000 });

    const videoDuration = await reviewPage.evaluate(() => document.getElementById('videoPlayer').duration);
    assert.ok(videoDuration >= 0.5, `Expected tabCapture video duration >= 0.5s, got ${videoDuration}`);
    await assertFirstScreenshotHasRedBox(reviewPage);
    console.log(`[E2E] Scenario A (tabCapture + Offscreen) passed (duration=${videoDuration.toFixed(2)}s)`);
  } finally {
    await context?.close().catch(() => {});
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runDisplayCaptureScenario(baseUrl) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pathmark-e2e-display-'));
  let context;

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      acceptDownloads: true,
      args: [
        '--headless=new',
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--auto-select-desktop-capture-source=Entire screen',
        '--no-sandbox',
      ],
    });

    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
    }
    const extensionId = new URL(sw.url()).host;

    const appPage = await context.newPage();
    await appPage.setViewportSize({ width: 1280, height: 800 });
    await appPage.goto(`${baseUrl}/step1`, { waitUntil: 'domcontentloaded' });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, {
      waitUntil: 'domcontentloaded',
    });

    const studioPromise = context.waitForEvent('page', {
      predicate: (p) => p.url().includes('/studio.html'),
      timeout: 10_000,
    });
    await popupPage.click('#startDisplayBtn');
    const studioPage = await studioPromise;
    await studioPage.waitForLoadState('domcontentloaded');

    await studioPage.click('#startBtn');
    await studioPage.waitForSelector('#stopBtn:not([hidden])', { timeout: 10_000 });

    await appPage.bringToFront();
    const hudHost = appPage.locator('[data-pathmark-hud="true"]');
    await hudHost.waitFor({ state: 'attached', timeout: 10_000 });
    await appPage.waitForTimeout(1300);

    // Verify Alt+A then Escape cancels cleanly
    await appPage.keyboard.press('Alt+a');
    const annotatorHost = appPage.locator('[data-pathmark-annotator="true"]');
    await annotatorHost.waitFor({ state: 'attached', timeout: 10_000 });
    await appPage.keyboard.press('Escape');
    await annotatorHost.waitFor({ state: 'detached', timeout: 5000 });

    // Trigger Alt+A annotation #1 on /step1
    await appPage.keyboard.press('Alt+a');
    await annotatorHost.waitFor({ state: 'attached', timeout: 10_000 });

    const frozenStatus = await appPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-annotator-shadow="true"]');
      const img = host?.shadowRoot?.querySelector('.frozen-img');
      return img ? { complete: img.complete, width: img.naturalWidth } : null;
    });
    assert.ok(frozenStatus?.complete && frozenStatus.width > 0, 'Expected crisp frozen frame backdrop');

    await appPage.mouse.move(100, 120);
    await appPage.mouse.down();
    await appPage.mouse.move(380, 240, { steps: 6 });
    await appPage.mouse.up();

    const textarea = appPage.locator('[data-pathmark-annotator-shadow="true"] textarea');
    await textarea.waitFor({ state: 'visible', timeout: 5000 });
    await textarea.fill('第一步引导按钮太小，不易发现');
    await textarea.press('Enter');
    await annotatorHost.waitFor({ state: 'detached', timeout: 5000 });

    // Navigate to /step2 and verify HUD persists across page navigation
    await Promise.all([
      appPage.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      appPage.click('#next-link'),
    ]);
    await hudHost.waitFor({ state: 'attached', timeout: 10_000 });
    await appPage.waitForTimeout(1300);

    // Trigger annotation #2 via HUD button: draw 2 red boxes + 1 blur redaction box on /step2
    await appPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-annotate')?.click();
    });
    await annotatorHost.waitFor({ state: 'attached', timeout: 10_000 });

    // Red box 1 over the #pay-btn + type note for box 1
    await appPage.mouse.move(60, 140);
    await appPage.mouse.down();
    await appPage.mouse.move(320, 230, { steps: 6 });
    await appPage.mouse.up();
    await textarea.waitFor({ state: 'visible', timeout: 5000 });
    await textarea.fill('框1初始备注');

    // Red box 2 on the same frame + type note for box 2
    await appPage.mouse.move(500, 140);
    await appPage.mouse.down();
    await appPage.mouse.move(640, 220, { steps: 4 });
    await appPage.mouse.up();
    await textarea.fill('框2补充说明');

    // Click back on red box 1 and verify its previous note reloads for editing!
    await appPage.mouse.click(180, 185);
    const reloadedBox1Note = await textarea.inputValue();
    assert.equal(reloadedBox1Note, '框1初始备注', 'Clicking earlier box must reload its own note');
    await textarea.fill('结算按钮与提示文案间距偏窄');

    // Switch to blur/redaction mode and draw a blur box
    await appPage.locator('[data-pathmark-annotator-shadow="true"] [data-mode="blur"]').click();
    await appPage.mouse.move(700, 140);
    await appPage.mouse.down();
    await appPage.mouse.move(840, 210, { steps: 4 });
    await appPage.mouse.up();

    await appPage.locator('[data-pathmark-annotator-shadow="true"] .btn-submit').click();
    await annotatorHost.waitFor({ state: 'detached', timeout: 5000 });

    // Stop recording and verify review studio
    const reviewPromise = context.waitForEvent('page', {
      predicate: (p) => p.url().includes('/review.html'),
      timeout: 15_000,
    });
    await appPage.evaluate(() => {
      const host = document.querySelector('[data-pathmark-hud="true"]');
      host?.shadowRoot?.querySelector('.btn-stop')?.click();
    });

    const reviewPage = await reviewPromise;
    await reviewPage.waitForLoadState('domcontentloaded');
    await reviewPage.waitForSelector('#workspace:not([hidden])', { timeout: 10_000 });

    await reviewPage.waitForFunction(() => {
      const v = document.getElementById('videoPlayer');
      return v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0;
    }, { timeout: 10_000 });

    const videoMetrics = await reviewPage.evaluate(() => {
      const v = document.getElementById('videoPlayer');
      return {
        duration: v.duration,
        videoWidth: v.videoWidth,
        videoHeight: v.videoHeight,
      };
    });
    assert.ok(videoMetrics.duration >= 1, `Expected video duration >= 1s, got ${videoMetrics.duration}`);
    assert.ok(videoMetrics.videoWidth > 0, 'Expected non-zero videoWidth');

    assert.equal(await reviewPage.locator('.ann-card').count(), 2);
    assert.equal(await reviewPage.locator('.copy-shot-btn').count(), 2);
    await assertFirstScreenshotHasRedBox(reviewPage);

    await reviewPage.locator('.time-btn').nth(1).click();
    const seekedTime = await reviewPage.evaluate(() => document.getElementById('videoPlayer').currentTime);
    assert.ok(seekedTime >= 0.5, `Expected seeked currentTime >= 0.5, got ${seekedTime}`);

    const mdText = await reviewPage.locator('#markdownPreview').textContent();
    assert.ok(mdText?.includes(`${baseUrl}/step1`));
    assert.ok(mdText?.includes(`${baseUrl}/step2`));
    assert.ok(mdText?.includes('第一步引导按钮太小，不易发现'));
    assert.ok(mdText?.includes('结算按钮与提示文案间距偏窄'));
    assert.ok(mdText?.includes('框2补充说明'), 'Markdown missing per-box note for box 2');
    assert.ok(mdText?.includes('同帧共 2 个红框，含 1 处打码'), 'Markdown missing multi-box + blur metadata');
    assert.ok(mdText?.includes('**目标元素**:'), 'Markdown missing DOM context summary');

    // Edit note 1 inline and verify updated note lands in ZIP
    const firstNoteBox = reviewPage.locator('.ann-note').first();
    await firstNoteBox.fill('第一步引导按钮太小，建议加大并提高对比度');
    await firstNoteBox.dispatchEvent('change');

    const [download] = await Promise.all([
      reviewPage.waitForEvent('download'),
      reviewPage.click('#exportZipBtn'),
    ]);
    const zipPath = await download.path();
    assert.ok(zipPath, 'Expected downloaded ZIP path');

    const zip = await JSZip.loadAsync(await fs.readFile(zipPath));
    const entries = Object.keys(zip.files);
    const mdFile = entries.find((f) => f.endsWith('/report.md'));
    const videoFile = entries.find((f) => f.endsWith('/recording.mp4') || f.endsWith('/recording.webm'));
    const pngFiles = entries.filter((f) => f.includes('/screenshots/') && f.endsWith('.png'));

    assert.ok(mdFile, 'Missing report.md in ZIP');
    assert.ok(videoFile, 'Missing recording.(mp4|webm) in ZIP');
    assert.equal(pngFiles.length, 2, 'Expected 2 PNG screenshots in ZIP');

    const zippedMarkdown = await zip.file(mdFile).async('string');
    assert.ok(zippedMarkdown.includes('建议加大并提高对比度'));

    const zippedVideo = await zip.file(videoFile).async('uint8array');
    assert.ok(zippedVideo.byteLength > 1000);
    if (videoFile.endsWith('.mp4')) {
      assert.equal(
        String.fromCharCode(...zippedVideo.slice(4, 8)),
        'ftyp',
        'Expected MP4 ftyp box header',
      );
    } else {
      assert.deepEqual(Array.from(zippedVideo.slice(0, 4)), [0x1a, 0x45, 0xdf, 0xa3]);
    }

    const zippedPng = await zip.file(pngFiles[0]).async('uint8array');
    assert.deepEqual(Array.from(zippedPng.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

    console.log(
      `[E2E] Scenario B (getDisplayMedia + ZIP export) passed (duration=${videoMetrics.duration.toFixed(2)}s, video=${videoFile.split('/').pop()}, entries=${entries.length})`,
    );
  } finally {
    await context?.close().catch(() => {});
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function run() {
  const { server, baseUrl } = await startFixtureServer();
  try {
    await runTabCaptureScenario(baseUrl);
    await runDisplayCaptureScenario(baseUrl);
    console.log('[E2E] ALL SCENARIOS PASSED!');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('[E2E] FAILED:', err);
  process.exitCode = 1;
});
