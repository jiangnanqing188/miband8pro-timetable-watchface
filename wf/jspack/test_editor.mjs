// 可选浏览器回归：先 bundle，再用装有 Playwright 和 Chrome 的环境运行。
// 仅打开本地生成物；使用独立浏览器上下文、合成课表和临时下载目录。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html', import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
try {
  for (const width of [1366, 375]) {
    const mobile = width < 800;
    const page = await browser.newPage({ viewport: { width, height: 812 }, isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    const click = sel => page.locator(sel).click();
    const download = async sel => {
      const [file] = await Promise.all([page.waitForEvent('download'), click(sel)]);
      return readFile(await file.path());
    };
    await page.goto(url);
    await page.waitForSelector('[data-key=clock]');
    assert.equal((await download('#gen')).readUInt32LE(0x10), 0x800);
    assert.equal(await page.locator('[data-key=cards]').count(), 0);
    await click('#toggleTemplates');
    await click('[data-template=minimal]');
    await click('#undo');
    await page.waitForSelector('[data-bg=dusk][aria-pressed=true]');
    await click('#redo');
    await page.waitForSelector('[data-bg=black][aria-pressed=true]');

    await click('[data-tab=widgets]');
    await click('#addText');
    await page.locator('#caption').fill('刚刚输入');
    await click('#delDecor');
    await click('#undo');
    await click('[data-layer=custom0]');
    assert.equal(await page.locator('#caption').inputValue(), '刚刚输入');
    await click('[data-tab=wall]');
    await click('[data-template=study]');
    await click('#addCourse');
    await page.locator('[data-field=name]').fill('示例课');
    await page.locator('[data-field=weeks]').fill('1-100');
    await page.waitForSelector('#warning');
    assert.equal(await page.locator('.handle').count(), 0);
    await click('#undo');
    assert.equal(await page.locator('[data-field=weeks]').inputValue(), '1-16');
    assert.equal(await page.locator('[data-field=name]').inputValue(), '示例课');
    const part = JSON.parse(await download('#exportPart'));
    assert.equal(part.kind, 'cards');
    assert(!JSON.stringify(part).includes('示例课'));
    // 修正输入后立即操作开关，提示收起不能改变鼠标按下与松开之间的目标。
    await page.locator('[data-field=weeks]').fill('1-100');
    await page.waitForSelector('#warning');
    await page.locator('[data-field=weeks]').fill('1-16');
    await click('[data-prop=on]');
    assert.equal(await page.locator('[data-prop=on]').isChecked(), false);
    assert(!(await download('#gen')).includes('示例课'));
    await page.reload();
    await click('[data-tab=widgets]');
    await click('[data-layer=cards]');
    assert.equal(await page.locator('[data-field=name]').inputValue(), '示例课');
    assert.equal(await page.locator('[data-prop=on]').isChecked(), false);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => { window.KebiaoApp = { saveFile: () => 'ERR:无法写入' }; });
    await click('#gen');
    await page.getByText('保存失败：无法写入', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`✓ ${width}px：离线生成、模板、撤销、校验、组件隐私、草稿恢复、保存失败`);
  }
} finally { await browser.close(); }
