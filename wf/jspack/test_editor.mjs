// 可选浏览器回归：先 bundle，再用装有 Playwright 和 Chrome 的环境运行。
// 仅打开本地生成物；使用独立浏览器上下文、合成课表和临时下载目录。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html', import.meta.url).href;
// 同一段合成动画：4×2 像素，红、绿、蓝各 200ms，用浏览器真解码而非模拟 ImageDecoder。
const gif = Buffer.from('R0lGODlhBAACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAABAACAAACA4RvBQAh+QQAFAAAACwAAAAABAACAIAA/wAAAAACA4RvBQAh+QQAFAAAACwAAAAABAACAIAAAP8AAAACA4RvBQA7','base64');
const webp = Buffer.from('UklGRrQAAABXRUJQVlA4WAoAAAACAAAAAwAAAQAAQU5JTQYAAAD/////AABBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAAJWUDhMDwAAAC8DQAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAABWUDhMDwAAAC8DQAAAB9D/iP4HIqL/AQBBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAABWUDhMDwAAAC8DQAAABxDR//4HIqL/AQA=','base64');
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
    await click('#back');
    await page.emulateMedia({ reducedMotion:'reduce' });
    await click('#addMotion');
    assert.equal(await page.locator('#playMotion').innerText(), '播放动图');
    await click('[data-effect=meteor]');
    await click('#playMotion');
    await page.waitForFunction(() => frame > 0);
    await click('#playMotion');
    const motionFile = async files => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#loadMotion')]);
      assert(chooser.isMultiple());
      await chooser.setFiles(files);
      await page.waitForFunction(() => !document.querySelector('#loadMotion').disabled);
    };
    const jsonFile = buffer => ({name:'sample.json',mimeType:'application/json',buffer});
    const rgb = () => page.evaluate(() => {
      const {x,y} = playing.data;
      return [...ctxOf($('#pv')).getImageData(x+10,y+10,1,1).data].slice(0,3);
    });
    // 超过 16 帧时均匀取样。保留首尾，不把未选帧或 GIF 原件写进工程。
    const long = Buffer.concat([gif.subarray(0,38), ...Array(6).fill(gif.subarray(38,-1)), gif.subarray(-1)]);
    await motionFile({name:'long.gif', mimeType:'image/gif', buffer:long});
    await page.waitForSelector('[data-frame="15"]');
    await click('[data-frame="15"]');
    assert.deepEqual(await rgb(), [0,0,255]);
    for (const [ext,buffer] of [['gif',gif],['webp',webp]]) {
      await motionFile({name:`test.${ext}`,mimeType:`image/${ext}`,buffer});
      await page.waitForFunction(() => playing.data.count === 3 && paused && frame === 0);
      assert.equal(await page.locator('#motionSpeed').inputValue(), '200');
      assert.deepEqual(await rgb(), [255,0,0]);
      await click('[data-frame="1"]');
      assert.deepEqual(await rgb(), [0,255,0]);
    }
    await page.locator('#motionMode').selectOption('loop');
    await page.locator('#motionSpeed').selectOption('125');
    await click('#playMotion');
    await page.waitForFunction(() => frame === 2);
    await page.waitForFunction(() => frame === 0 && !paused);
    await click('[data-frame="2"]');
    const handle = page.locator('[data-key=custom1]'), box = await handle.boundingBox();
    await page.mouse.move(box.x+box.width/2, box.y+box.height/2);
    await page.mouse.down(); await page.mouse.move(box.x+box.width*.75, box.y+box.height*.75, {steps:4}); await page.mouse.up();
    assert.deepEqual(await rgb(), [0,0,255]);
    const bytes = await download('#exportPart'), partMotion = JSON.parse(bytes);
    assert.equal(partMotion.kind,'motion');
    const m = partMotion.component;
    assert(m.loop && m.period === 125 && m.x > 168 && m.y > 226 && m.frames.length === 3);
    assert(!bytes.includes('示例课') && !bytes.includes('刚刚输入') && !bytes.includes('semesterStart') && !bytes.includes('image/webp'));
    const packed = await download('#gen');
    assert(packed.includes('lua/m3.png') && !packed.includes('lua/m4.png') && !packed.includes('示例课'));
    assert.equal(packed.toString('ascii',0x28,0x31),'167200917');
    const project = await download('#exportCfg');
    // 静态单图、伪造尺寸的 GIF、过多的序列帧均不得覆盖现有工程。
    const png = (name, i) => ({name, mimeType:'image/png', buffer:Buffer.from(m.frames[i].split(',')[1],'base64')});
    await motionFile(png('alone.png',0));
    await page.getByText(/同时选择 2–16 张静态图片/).waitFor();
    const huge = Buffer.from(gif); huge.writeUInt16LE(65535,6);
    await motionFile({name:'huge.gif', mimeType:'image/gif', buffer:huge});
    await page.getByText(/动图尺寸无效或过大/).waitFor();
    await motionFile(Array.from({length:17},(_,i) => png(`${i}.png`, i%3)));
    await page.getByText(/一次最多选择 16 张图片/).waitFor();
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(project));
    await click('#delDecor'); await click('#undo');
    await page.waitForSelector('[data-layer=custom1]');
    await page.reload(); await click('[data-tab=widgets]'); await click('[data-layer=custom1]');
    assert.deepEqual(JSON.parse(await download('#exportPart')),partMotion);
    // 无原生解码器也能加载已拆帧组件、自己制作序列；导入失败不改变当前动图。
    await page.evaluate(() => { window.ImageDecoder = undefined; });
    await motionFile({name:'test.gif',mimeType:'image/gif',buffer:gif});
    await page.getByText(/当前浏览器无法拆分动图/).waitFor();
    await motionFile([png('10.png',2),png('2.png',1)]);
    await page.waitForFunction(() => playing.data.count === 2);
    assert.deepEqual(await rgb(), [0,255,0]);
    await click('#delDecor');
    await page.locator('#partFile').setInputFiles(jsonFile(bytes));
    await page.waitForSelector('[data-frame="2"]');
    await click('#back'); await page.locator('#partFile').setInputFiles(jsonFile(bytes));
    await page.getByText(/导入失败：每张表盘只能/).waitFor();
    const bad = JSON.parse(project); bad.design.decor[1].period = '100; return M';
    await page.locator('#cfgFile').setInputFiles(jsonFile(Buffer.from(JSON.stringify(bad))));
    await page.getByText(/导入失败：动图参数/).waitFor();
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(project));
    await page.locator('#cfgFile').setInputFiles(jsonFile(project));
    await page.getByText(/已导入工程/).waitFor();
    await page.emulateMedia({ reducedMotion:'no-preference' });
    await click('[data-layer=custom1]'); await page.locator('#motionMode').selectOption('once');
    await page.waitForFunction(() => frame > 0);
    await page.waitForFunction(() => paused && !frame);
    assert.deepEqual(await rgb(), [255,0,0]);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => { window.KebiaoApp = { saveFile: () => 'ERR:无法写入' }; });
    await click('#gen');
    await page.getByText('保存失败：无法写入', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`✓ ${width}px：离线生成、模板、撤销、校验、组件隐私、草稿恢复、保存失败、GIF/WebP 和序列帧、拖动、播放、导出`);
  }
} finally { await browser.close(); }
