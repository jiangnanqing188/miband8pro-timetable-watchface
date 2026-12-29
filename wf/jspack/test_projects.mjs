// 先 bundle，再用 Chrome 打开离线入口。每种屏宽和旧草稿各用独立的浏览器上下文。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html', import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN
  ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });

async function testProjects(width) {
  const mobile = width < 800, errors = [], downloads = [];
  let now = Date.parse('2026-12-24T20:08:00+08:00');
  async function editor(draft) {
    const page = await browser.newPage({
      viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(6000);
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    page.on('download', file => downloads.push(file.suggestedFilename()));
    await page.clock.setFixedTime(new Date(now));
    if (draft) {
      await page.addInitScript(data => localStorage.setItem('kebiao-studio-v1', JSON.stringify(data)), draft);
    }
    await page.goto(url);
    await page.locator('[data-key=clock]').waitFor();
    return page;
  }

  const page = await editor();
  const el = selector => page.locator(selector);
  const click = target => {
    const button = typeof target === 'string' ? el(target) : target;
    return mobile ? button.tap() : button.click();
  };
  const dialog = id => el(`dialog#${id}[open]`).waitFor();
  const closed = () => el('dialog[open]').first().waitFor({ state: 'detached' });
  const cards = el('#projectGrid .projectCard');
  const card = name => cards.filter({ has: page.getByText(name, { exact: true }) });
  const open = name => click(card(name).locator('.projectOpen'));
  async function manage(name) {
    await click(card(name).locator('.projectManage'));
    await dialog('projectManage');
    assert.equal(await el('#manageName').inputValue(), name);
  }
  async function gallery(names) {
    await click('#openProjects');
    await dialog('projectGallery');
    if (!names) return;
    await page.waitForFunction(n => document.querySelectorAll('#projectGrid .projectCard').length === n &&
      document.querySelector('#projectCount').textContent.trim() === String(n), names.length);
    assert.deepEqual(await cards.locator('.projectName').allTextContents(), names);
  }
  async function confirmSave(name) {
    await dialog('projectSave');
    // 保持表盘读数不变，但让保存时间可排序。
    now += 1000;
    await page.clock.setFixedTime(new Date(now));
    await el('#faceName').fill(name);
    await click('#confirmSave');
    await closed();
    assert.deepEqual(downloads, [], '保存到作品库不应下载文件');
  }
  async function create(bg, text) {
    await click('[data-tab=wall]');
    await click(`[data-bg=${bg}]`);
    await click('[data-tab=widgets]');
    await click('#addText');
    await el('#caption').fill(text);
  }
  async function checkDesign(bg, text) {
    await closed();
    await el(`[data-bg=${bg}][aria-pressed=true]`).waitFor({ state: 'attached' });
    await click('[data-tab=widgets]');
    assert.deepEqual(await el('#artLayers [data-layer]').allTextContents(), [text]);
    await click('[data-layer=custom0]');
    assert.equal(await el('#caption').inputValue(), text);
  }
  async function download(selector, extension) {
    const [file] = await Promise.all([page.waitForEvent('download'), click(selector)]);
    assert(file.suggestedFilename().endsWith(extension));
    return readFile(await file.path());
  }

  await create('moon', '望月');
  await click('#saveProject');
  await dialog('projectSave');
  assert(await el('#saveAsCopy').isHidden());
  await el('#faceName').fill('   ');
  await click('#confirmSave');
  assert(await el('#faceName').evaluate(n => !n.validity.valid));
  await el('#faceName').fill('取消保存');
  await click('#cancelSave');
  await checkDesign('moon', '望月');
  await gallery([]);
  await click('#galleryClose');
  await click('#saveProject');
  await confirmSave('月夜');

  // 从当前卡片进入，把修改存回原作品时不能再尝试按旧版本打开它。
  await el('#caption').fill('新月');
  await gallery(['月夜']);
  await open('月夜');
  await click('#saveBeforeSwitch');
  await confirmSave('月夜');
  await checkDesign('moon', '新月');
  await el('#caption').fill('望月');
  await click('#saveProject');
  await confirmSave('月夜');

  await gallery(['月夜']);
  await click('#newProject');
  await closed();
  assert.equal(await el('[data-key=custom0], [data-key=cards]').count(), 0);
  assert(await el('#undo').isDisabled());
  await create('black', '墨色');
  await gallery(['月夜']);
  await click('#draftSave');
  await confirmSave('黑白');
  await gallery(['黑白', '月夜']);
  const thumbs = [];
  for (const name of ['黑白', '月夜']) {
    const img = card(name).locator('img');
    await img.waitFor();
    await img.scrollIntoViewIfNeeded();
    thumbs.push(await img.evaluate(async image => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 14;
      canvas.height = 20;
      canvas.getContext('2d').drawImage(image, 0, 0, 14, 20);
      return canvas.toDataURL();
    }));
  }
  assert.notEqual(thumbs[0], thumbs[1], '两种背景不应显示同一张缩略图');

  // 不刷新就切换，确保撤销不能跨作品。原位更新后再刷新验证顺序和内容。
  await open('月夜');
  await checkDesign('moon', '望月');
  assert(await el('#undo').isDisabled() && await el('#redo').isDisabled());
  await el('#caption').fill('星月');
  await click('#undo');
  await checkDesign('moon', '望月');
  assert(await el('#undo').isDisabled());
  await click('#redo');
  await checkDesign('moon', '星月');
  await click('#saveProject');
  await confirmSave('月夜');
  await page.reload();
  await checkDesign('moon', '星月');
  await gallery(['月夜', '黑白']);
  await manage('月夜');
  await el('#manageName').fill('取消改名');
  await click('#cancelManage');
  await manage('月夜');
  await el('#manageName').fill('星空');
  await click('#renameProject');
  await dialog('projectGallery');
  await card('星空').waitFor();
  await open('黑白');
  await checkDesign('black', '墨色');

  // 改过再另存，随后继续编辑副本，不能污染原版。
  await el('#caption').fill('副本初稿');
  await click('#saveProject');
  await dialog('projectSave');
  await click('#saveAsCopy');
  await confirmSave('墨迹');
  await checkDesign('black', '副本初稿');
  await el('#caption').fill('副本定稿');
  await gallery(['墨迹', '星空', '黑白']);
  await click('#newProject');
  await dialog('projectGuard');
  await click('#keepEditing');
  await checkDesign('black', '副本定稿');

  // 保存副本后继续打开改名的作品；放弃后再重开，核对两边的内容。
  await gallery();
  await open('星空');
  await dialog('projectGuard');
  await click('#saveBeforeSwitch');
  await confirmSave('墨迹');
  await checkDesign('moon', '星月');
  await el('#caption').fill('不要保存');
  await gallery();
  await open('墨迹');
  await dialog('projectGuard');
  await click('#discardDraft');
  await checkDesign('black', '副本定稿');
  await gallery();
  await open('星空');
  await checkDesign('moon', '星月');

  await gallery();
  await manage('墨迹');
  await click('#deleteProject');
  await click('#confirmDelete');
  await dialog('projectGallery');
  await card('墨迹').waitFor({ state: 'detached' });
  await click('#galleryClose');
  await page.reload();
  await checkDesign('moon', '星月');
  await gallery(['星空', '黑白']);
  await open('黑白');
  await checkDesign('black', '墨色');
  assert.deepEqual(downloads, []);

  const exported = JSON.parse(await download('#exportCfg', '.json'));
  assert.deepEqual(Object.keys(exported).sort(), ['courses', 'design', 'periods', 'semesterStart']);
  const { semesterStart, periods, courses, design } = exported;
  assert.equal(design.bg.id, 'black');
  assert.deepEqual(design.decor.map(item => item.text), ['墨色']);
  assert.deepEqual(courses, []);
  const face = await download('#gen', '.face');
  assert.equal(face.readUInt32LE(0x10), 0x800);
  assert(face.includes('lua/main.lua') && face.includes('lua/bg.png'));

  // 旧工程只有编辑数据，没有作品库标识。用不同的文字和背景排除导入无效的情况。
  const legacy = {
    semesterStart, periods, courses,
    design: { ...design, bg: { ...design.bg, id: 'moon' }, decor: [{ ...design.decor[0], text: '旧工程' }] },
  };
  // 即便导入文件带有现有作品编号，也不能得到更新原作品的权限。
  const ref = await page.evaluate(() => JSON.parse(localStorage.getItem('kebiao-studio-v1'))._localProject);
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('#importCfg')]);
  assert.equal(await picker.element().getAttribute('id'), 'cfgFile');
  await picker.setFiles({
    name: '旧工程.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({...legacy, _localProject:ref})),
  });
  await checkDesign('moon', '旧工程');
  await click('#saveProject');
  assert(await el('#saveAsCopy').isHidden());
  await click('#cancelSave');
  await el('#cfgFile').setInputFiles({name:'原版.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(exported))});
  await click('#keepEditing');
  await checkDesign('moon', '旧工程');
  await page.close();

  const restored = await editor(legacy);
  await restored.locator('[data-key=custom0]').waitFor();
  assert.equal(await restored.locator('[data-layer=custom0]').textContent(), '旧工程');
  assert.equal(await restored.locator('[data-bg=moon]').getAttribute('aria-pressed'), 'true');
  await restored.close();
  assert.equal(downloads.length, 2);
  assert.deepEqual(errors, []);
  console.log(`✓ ${width}px：作品缩略图、保存排序、独立撤销、改名、另存、切换保护、删除、旧草稿与导入导出`);
}

async function testConflict() {
  const context = await browser.newContext();
  const edit = async () => {
    const tab = await context.newPage(); tab.setDefaultTimeout(5000);
    await tab.goto(url); await tab.locator('[data-key=clock]').waitFor();
    return tab;
  };
  const a = await edit();
  await a.click('#saveProject'); await a.fill('#faceName','首版'); await a.click('#confirmSave');
  await a.locator('#projectSave').waitFor({state:'hidden'});
  const b = await edit();
  await a.click('[data-tab=wall]'); await a.click('[data-bg=mist]'); await a.click('#saveProject');
  await a.fill('#faceName','青山'); await a.click('#confirmSave');
  await a.locator('#projectSave').waitFor({state:'hidden'});
  await b.click('[data-bg=flame]'); await b.click('#saveProject'); await b.click('#confirmSave');
  await b.locator('#saveError').waitFor();
  assert.match(await b.textContent('#saveError'), /已更改或删除/);
  await b.click('#saveAsCopy'); await b.fill('#faceName','另一版'); await b.click('#confirmSave');
  await b.click('#openProjects'); await b.locator('.projectCard').nth(1).waitFor();
  await b.getByRole('button',{name:'打开 青山'}).click();
  await b.waitForSelector('[data-bg=mist][aria-pressed=true]');
  await b.click('#openProjects'); await b.getByRole('button',{name:'管理 青山'}).click();
  await b.click('#deleteProject'); await b.click('#confirmDelete');
  await b.getByRole('button',{name:'管理 青山'}).waitFor({state:'detached'});
  await a.click('#openProjects'); await a.getByText(/已保存版本已更改或删除/).waitFor();
  await a.click('#galleryClose'); assert.notEqual(await a.textContent('#status'),'作品已保存');
  await b.click('#galleryClose'); await b.click('#saveProject');
  assert(await b.isHidden('#saveAsCopy'), '删除当前作品后只能新建，不能再更新已删记录');
  await b.keyboard.press('Escape'); await b.reload(); await b.waitForSelector('[data-bg=mist][aria-pressed=true]');
  await b.click('#openProjects'); await b.click('#newProject'); await b.click('#keepEditing');
  await b.waitForSelector('[data-bg=mist][aria-pressed=true]');
  await context.close();
  console.log('✓ 跨标签页版本冲突、另存救回、删除当前作品后保留独立草稿');
}

// 浏览器中模拟 WebView 接口协议，不替代 Android 文件层测试和实机验收。
async function testBridge() {
  const p = await browser.newPage({viewport:{width:320,height:640},hasTouch:true,isMobile:true});
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', err => errors.push(err.message));
  p.on('download', () => errors.push('不应下载文件'));
  await p.addInitScript(() => {
    // 模拟大草稿写不进 localStorage；命名保存必须独立可用。
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
    window.KebiaoApp = {
      setProjectDialogOpen(open) { this.open = open; },
      listProjects() { return 'OK:' + JSON.stringify(this.meta ? [null, this.meta] : []); },
      writeProject(id, expected, data, raw) {
        const meta = JSON.parse(data);
        if (meta.id !== id || meta.rev !== expected + 1 || (this.meta?.rev || 0) !== expected ||
            !/^[a-f0-9]{32}$/.test(id) || !meta.thumb.startsWith('data:image/jpeg;base64,')) return 'ERR:参数不对';
        if (this.fail) return 'ERR:写入失败';
        this.meta = meta; this.raw = raw; return 'OK:';
      },
      readProject(id, rev) {
        if (this.corrupt) return 'OK:{}';
        return this.meta.id === id && this.meta.rev === rev ? 'OK:' + this.raw : 'ERR:版本错误';
      },
      deleteProject(id, rev) {
        if (this.meta.id !== id || this.meta.rev !== rev) return 'ERR:版本错误';
        delete this.meta; delete this.raw; return 'OK:';
      },
    };
  });
  await p.goto(url); await p.tap('[data-tab=wall]'); await p.tap('[data-bg=moon]'); await p.waitForSelector('#warning');
  assert.equal(await p.textContent('#workState'),'草稿未暂存');
  await p.tap('#drawBg'); await p.waitForFunction(() => window.KebiaoApp.open);
  await p.tap('#paintCanvas'); await p.evaluate(() => Projects.back());
  await p.waitForSelector('#paintGuard[open]');
  await p.evaluate(() => Projects.back());
  assert(await p.isHidden('#paintGuard') && await p.isEnabled('#paintUndo') && await p.evaluate(() => window.KebiaoApp.open));
  await p.evaluate(() => Projects.back()); await p.tap('#discardPaint');
  await p.waitForFunction(() => !window.KebiaoApp.open);
  assert(await p.isHidden('#paintDialog'));
  assert.equal(await p.getAttribute('[data-bg=moon]','aria-pressed'),'true');
  await p.tap('#saveProject'); await p.fill('#faceName','月光'); await p.tap('#confirmSave');
  await p.waitForFunction(() => window.KebiaoApp.meta?.name === '月光' && !window.KebiaoApp.open);
  assert.equal(await p.textContent('#workState'),'作品已保存');
  await p.tap('[data-bg=mist]'); await p.tap('#openProjects');
  assert.match(await p.textContent('#galleryStatus'), /部分作品信息无法读取/);
  assert.equal(await p.textContent('#projectCount'),'1');
  await p.tap('#newProject');
  await p.tap('#saveBeforeSwitch'); await p.evaluate(() => { window.KebiaoApp.fail = true; });
  await p.tap('#confirmSave'); await p.waitForSelector('#saveError');
  assert.equal(await p.textContent('#saveError'),'写入失败');
  assert.equal(await p.evaluate(() => JSON.parse(window.KebiaoApp.raw).design.bg.id),'moon');
  await p.evaluate(() => { Projects.back(); window.KebiaoApp.fail = false; window.KebiaoApp.corrupt = true; });
  await p.tap('.projectOpen'); await p.tap('#discardDraft'); await p.waitForSelector('#galleryError');
  assert.equal(await p.getAttribute('[data-bg=mist]','aria-pressed'),'true');
  await p.evaluate(() => { window.KebiaoApp.corrupt = false; });
  await p.tap('.projectOpen'); await p.tap('#discardDraft'); await p.waitForSelector('[data-bg=moon][aria-pressed=true]');
  await p.tap('#openProjects'); await p.tap('.projectManage'); await p.fill('#manageName','重新命名');
  await p.tap('#renameProject'); await p.getByRole('button',{name:'管理 重新命名'}).tap();
  await p.tap('#deleteProject'); await p.evaluate(() => Projects.back());
  assert(await p.isVisible('#projectManage') && await p.evaluate(() => window.KebiaoApp.open));
  await p.tap('#deleteProject'); await p.tap('#confirmDelete'); await p.waitForFunction(() => !window.KebiaoApp.meta);
  assert.deepEqual(errors, []);
  await p.close();
  console.log('✓ 320px：模拟安卓桥接的私有读写、草稿配额不足、失败不切换、坏记录隔离和逐层返回');
}

// 模拟 WebView 在内联脚本之后放行文件访问；会话存储在测试中模拟跨刷新保留的私有作品。
async function testResumeLink() {
  const p = await browser.newPage({viewport:{width:320,height:568},hasTouch:true,isMobile:true});
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message)); p.setDefaultTimeout(6000);
  await p.addInitScript(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key==='kebiao-studio-v1' && value.length>300 && !window.allowDraft) throw new DOMException('quota','QuotaExceededError');
      set.call(this,key,value);
    };
    window.KebiaoApp={
      reads:0,
      isPageReady() { this.checked=true; return !!this.ready; },
      writeProject(id,rev,data,raw) {
        if ((JSON.parse(sessionStorage.record||'null')?.rev||0)!==rev) return 'ERR:版本冲突';
        sessionStorage.record=data; sessionStorage.body=raw; return 'OK:';
      },
      readProject(id,rev) {
        this.reads++;
        const meta=JSON.parse(sessionStorage.record);
        return this.ready && meta.id===id && meta.rev===rev ? 'OK:'+sessionStorage.body : 'ERR:版本已变更';
      },
    };
  });
  const allow=()=>p.evaluate(()=>{ KebiaoApp.ready=true; window.dispatchEvent(new Event('kebiao-ready')); });
  const restart=async()=>{
    await p.reload(); await p.waitForFunction(()=>KebiaoApp.checked);
    assert.equal(await p.evaluate(()=>KebiaoApp.reads),0); await allow(); await p.waitForSelector('[data-key=clock]');
    assert.equal(await p.evaluate(()=>KebiaoApp.reads),1);
  };
  await p.goto(url); await allow(); await p.tap('[data-tab=wall]'); await p.tap('[data-bg=moon]');
  await p.tap('#saveProject'); await p.fill('#faceName','月下'); await p.tap('#confirmSave');
  await p.waitForSelector('#projectSave',{state:'hidden'}); await restart();
  assert.equal(await p.textContent('#workState'),'作品已保存');
  assert.equal(await p.getAttribute('[data-bg=moon]','aria-pressed'),'true');
  const link=await p.evaluate(()=>localStorage.getItem('kebiao-studio-v1'));
  assert(link && link.length<300 && !link.includes('design'));
  await p.locator('#cfgFile').setInputFiles({name:'引用.json',mimeType:'application/json',buffer:Buffer.from(link)});
  await p.waitForSelector('#msg.error'); assert.equal(await p.evaluate(()=>KebiaoApp.reads),1,'外部文件不得触发本机读取');
  await p.evaluate(()=>{ const item=JSON.parse(sessionStorage.record); item.rev++; sessionStorage.record=JSON.stringify(item); });
  await restart(); assert.match(await p.textContent('#msg'),/我的表盘/);
  assert.equal(await p.evaluate(()=>localStorage.getItem('kebiao-studio-v1')),link);
  await p.evaluate(()=>{ window.allowDraft=true; }); await p.tap('[data-bg=mist]');
  assert.equal(await p.textContent('#workState'),'仅存草稿');
  await p.tap('#saveProject'); assert(await p.isHidden('#saveAsCopy')); await p.tap('#cancelSave');
  await p.reload(); await p.waitForSelector('[data-bg=mist][aria-pressed=true]');
  assert.equal(await p.evaluate(()=>KebiaoApp.reads),0); assert.deepEqual(errors,[]); await p.close();
  console.log('✓ 模拟 WebView 延迟就绪、超配额重开、外部引用拒绝、过期版本不绑定且可暂存新草稿');
}

try {
  for (const width of [1366, 390]) await testProjects(width);
  await testConflict();
  await testBridge();
  await testResumeLink();
} finally {
  await browser.close();
}
