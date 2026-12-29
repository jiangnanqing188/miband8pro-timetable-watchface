// 用隔离浏览器和合成作品验证作品库迁移；最后一项是模拟 WebView 协议，不代表安卓实机。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});
const failures = [];
async function editor(width,bridge) {
  const phone = width < 800;
  const context = await browser.newContext({viewport:{width,height:width===320?640:844},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
  const p = await context.newPage();
  p.setDefaultTimeout(6500);
  p.on('pageerror', e=>failures.push(e.message));
  p.on('request',r=>{ if (/^https?:/.test(r.url())) failures.push(r.url()); });
  if (bridge) await p.addInitScript(bridge);
  await p.clock.setFixedTime(new Date('2026-12-25T20:08:00+08:00'));
  await p.goto(url); await p.waitForSelector('[data-key=clock]');
  const el=s=>p.locator(s);
  const click=s=>phone ? el(s).tap() : el(s).click();
  const close=s=>el(s).waitFor({state:'hidden'});
  const download=async s=>{
    const [file]=await Promise.all([p.waitForEvent('download'),click(s)]);
    if (s==='#batchConfirm') assert.equal(file.suggestedFilename(),'表盘作品备份.json');
    return readFile(await file.path());
  };
  const pick=async obj=>{
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),click('#restoreProjects')]);
    await chooser.setFiles({name:'备份.json',mimeType:'application/json',buffer:Buffer.isBuffer(obj)?obj:Buffer.from(JSON.stringify(obj))});
    await p.waitForSelector('#batchDialog[open]:not([aria-busy])');
  };
  const count=n=>p.waitForFunction(n=>document.querySelector('#projectCount').textContent===String(n),n);
  return {p,el,click,close,download,pick,count};
}
async function test(width) {
  const {p,el,click,close,download,pick,count}=await editor(width);
  await click('#openProjects'); await click('#backupProjects'); await p.waitForSelector('#batchError');
  assert(await el('#batchConfirm').isDisabled()); await click('#batchCancel'); await click('#galleryClose');
  await click('[data-template=peach]');
  assert.equal(await el('#top').inputValue(),'#ffdeaf');
  await click('#saveProject'); await p.fill('#faceName','晨光'); await click('#confirmSave'); await close('#projectSave');
  const first=await download('#gen');
  await p.clock.setFixedTime(new Date('2026-12-25T20:08:01+08:00'));
  await click('[data-template=lagoon]'); await click('[data-tab=wall]');
  await click('[data-palette=peach]'); await click('[data-palette=lagoon]');
  await click('#drawBg'); await click('#paintCanvas'); await click('#paintApply'); await close('#paintDialog');
  await click('[data-tab=widgets]'); await click('#partTemplates summary'); await click('[data-part-template=calendar]');
  await p.fill('#edit-groupScale','110'); await click('#saveProject'); await click('#saveAsCopy');
  await p.fill('#faceName','海蓝'); await click('#confirmSave'); await close('#projectSave');
  const second=await download('#gen');
  await click('[data-tab=wall]'); await click('[data-bg=mist]'); const draft=await download('#exportCfg');
  await click('#openProjects'); await count(2); await click('#backupProjects'); await p.waitForSelector('#batchRows label');
  await click('#batchAll'); assert(await el('#batchConfirm').isDisabled()); await click('#batchRow1');
  assert(await el('#batchAll').evaluate(n=>n.indeterminate));
  const one=JSON.parse(await download('#batchConfirm')); await close('#batchDialog');
  assert.deepEqual(one.projects.map(o=>o.name),['晨光']);
  await click('#backupProjects'); await p.waitForSelector('#batchRows label');
  const backup=JSON.parse(await download('#batchConfirm')); await close('#batchDialog');
  assert.equal(backup.deviceType,567); assert.equal(backup.version,1);
  assert.deepEqual(backup.projects.map(o=>o.name),['海蓝','晨光']);
  assert.deepEqual(Object.keys(backup.projects[0]).sort(),['name','project']);
  assert(!JSON.stringify(backup).includes('_localProject'));
  assert(backup.projects[0].project.design.bg.drawing.ink.startsWith('data:image/png;base64,'));
  assert.equal(backup.projects[0].project.design.bg.id,'photo','备份不能偷换为当前未保存草稿');
  await pick(backup); assert.match(await el('#batchRows').textContent(),/晨光（副本）/);
  await click('#batchSkip'); assert(await el('#batchConfirm').isDisabled()); await click('#batchCancel');
  await count(2); await click('#galleryClose'); assert(draft.equals(await download('#exportCfg')));
  await click('#openProjects');
  const bad=structuredClone(backup); bad.projects[1].project.design.bg.id='invalid';
  for (const file of [bad,{...backup,deviceType:1},{...backup,version:2},{...backup,projects:Array(21).fill(one.projects[0])},
    one.projects[0].project,Buffer.from('{'),Buffer.alloc(16*1024*1024+1)]) {
    await pick(file); await p.waitForSelector('#batchError'); assert(await el('#batchConfirm').isDisabled());
    await click('#batchCancel'); await count(2);
  }
  await pick(backup); await click('#batchConfirm'); await close('#batchDialog'); await count(4);
  assert.deepEqual((await el('.projectName').allTextContents()).sort(),['晨光','海蓝','海蓝（副本）','晨光（副本）'].sort());
  await click('#galleryClose'); assert(draft.equals(await download('#exportCfg')));
  await click('#undo'); await p.waitForSelector('#uploadBg[aria-pressed=true]'); assert(second.equals(await download('#gen')));
  await click('#openProjects'); await click('[aria-label="打开 晨光"]'); await close('#projectGallery');
  assert(first.equals(await download('#gen'))); await p.context().close();

  // 另一台设备已有同名作品。跳过冲突时只写一项，导入的伪造 id 不得变为本地更新凭据。
  const fresh=await editor(width);
  await fresh.click('#saveProject'); await fresh.p.fill('#faceName','晨光'); await fresh.click('#confirmSave'); await fresh.close('#projectSave');
  const local=await fresh.download('#gen');
  const ref=await fresh.p.evaluate(()=>JSON.parse(localStorage.getItem('kebiao-studio-v1'))._localProject);
  const forged=structuredClone(backup); Object.assign(forged.projects[0],ref); forged.projects[0].name='海蓝'; forged.projects[0].project._localProject=ref;
  await fresh.click('#openProjects'); await fresh.pick(forged); await fresh.click('#batchSkip');
  assert.equal(await fresh.el('#batchCount').textContent(),'将恢复 1 张');
  await fresh.click('#batchConfirm'); await fresh.close('#batchDialog'); await fresh.count(2);
  await fresh.p.reload(); await fresh.click('#openProjects'); await fresh.click('[aria-label="打开 海蓝"]'); await fresh.close('#projectGallery');
  assert(second.equals(await fresh.download('#gen')));
  await fresh.click('#openProjects'); await fresh.click('[aria-label="打开 晨光"]'); await fresh.close('#projectGallery');
  assert(local.equals(await fresh.download('#gen'))); await fresh.p.context().close();
  console.log(`✓ ${width}px：选取备份、冲突副本/跳过、坏包零写入、草稿历史保护、跨库恢复与 .face 一致`);
  return backup;
}
async function conflict(backup) {
  const {p,el,click,pick,close,count}=await editor(320);
  const item=backup.projects[1];
  await click('#openProjects'); await pick({...backup,projects:[item]}); await click('#batchSkip');
  // 预览与确认之间另一窗口刚好保存同名作品，此时不能静默改变选择或沿用旧按钮状态。
  const other=await p.context().newPage();
  await other.goto(url); await other.waitForSelector('[data-key=clock]');
  await other.tap('#saveProject'); await other.fill('#faceName',item.name); await other.tap('#confirmSave');
  await other.waitForSelector('#projectSave',{state:'hidden'});
  await click('#batchConfirm'); await p.waitForSelector('#batchError');
  assert.match(await el('#batchError').textContent(),/有变化/);
  assert.equal(await el('#batchCount').textContent(),'将恢复 0 张');
  assert(await el('#batchConfirm').isDisabled(),'跳过全部同名项目后不能继续确认');
  await click('#batchSkip'); assert.match(await el('#batchRows').textContent(),/晨光（副本）/);
  await click('#batchConfirm'); await close('#batchDialog'); await count(2);
  const name='春'.repeat(27)+'🌙月光夜';
  await pick({...backup,projects:Array(20).fill({...item,name})});
  await click('#batchRow19'); await click('#batchRow19');
  assert.equal(await el('#batchRows label').last().locator('small').textContent(),`另存为：${'春'.repeat(25)}（副本 19）`);
  assert.equal(await el('#batchRows label').nth(1).locator('small').textContent(),`另存为：${'春'.repeat(27)}（副本）`);
  assert(await el('#batchRows').evaluate(n=>n.scrollTop>0 && n.scrollWidth===n.clientWidth));
  await click('#batchSkip'); assert.equal(await el('#batchCount').textContent(),'将恢复 1 张');
  await click('#batchConfirm'); await close('#batchDialog'); await count(3);
  assert.deepEqual((await el('.projectName').allTextContents()).sort(),[name,'晨光','晨光（副本）'].sort());
  await p.context().close();
  console.log('✓ 320×640：跨窗口确认前同名冲突、20 项长列表触控、重名长标题与跳过');
}
async function testBridge(backup) {
  const {p,el,click,pick,count,close}=await editor(320,()=>{
    const records = new Map();
    window.KebiaoApp={
      listProjects(){return 'OK:'+JSON.stringify(Array.from(records.values(),o=>o.meta));},
      writeProject(id,rev,data,raw){
        if (records.size===1 && !this.allow) return 'ERR:空间不足';
        if (records.has(id) || rev!==0) return 'ERR:不能覆盖';
        records.set(id,{meta:JSON.parse(data),raw});return 'OK:';
      },
      deleteProject(id,rev){if (rev!==1 || !records.delete(id))return 'ERR:版本错误';return 'OK:';},
      readProject(id,rev){return rev===1?'OK:'+records.get(id).raw:'ERR:版本错误';},
      saveFile(b64,name){this.filename=name;this.data=b64;return this.block?'ERR:未授权':'OK:Download/'+name;},
    };
  });
  await click('#openProjects'); await pick(backup); await click('#batchConfirm'); await p.waitForSelector('#batchError');
  assert.match(await el('#batchError').textContent(),/空间不足/);
  assert.equal(await p.evaluate(()=>window.KebiaoApp.listProjects()),'OK:[]');
  await p.evaluate(()=>{window.KebiaoApp.allow=true;window.KebiaoApp.block=true;});
  await click('#batchConfirm'); await close('#batchDialog'); await count(2); await click('#backupProjects');
  await click('#batchConfirm'); await p.waitForSelector('#batchError'); assert.match(await el('#batchError').textContent(),/未授权/);
  await p.evaluate(()=>{window.KebiaoApp.block=false;}); await click('#batchConfirm'); await close('#batchDialog');
  assert.equal(await p.evaluate(()=>window.KebiaoApp.filename),'表盘作品备份.json');
  const result=JSON.parse(Buffer.from(await p.evaluate(()=>window.KebiaoApp.data),'base64'));
  assert.deepEqual(result,backup); await p.context().close();
  console.log('✓ 320px：模拟安卓桥中途失败回收新增副本、权限拒绝及 JSON 再备份');
}
try { const backup=await test(1366); await conflict(backup); await test(390); await testBridge(backup); assert.deepEqual(failures,[]); }
finally { await browser.close(); }
