// 从用户可见入口走一遍制作、换设备和重新导出。只用合成资料和临时 Chrome 上下文。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const failures = [];
async function editor(width,height) {
  const mobile = width <= 800;
  const p = await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  p.setDefaultTimeout(6500);
  p.on('pageerror',e=>failures.push(e.message));
  p.on('request',r=>{ if (/^https?:/.test(r.url())) failures.push(r.url()); });
  await p.clock.setFixedTime(new Date('2026-12-26T08:35:00+08:00'));
  await p.goto(url); await p.waitForSelector('[data-key=clock]');
  const el=s=>p.locator(s), tap=s=>mobile?el(s).tap():el(s).click();
  const closed=s=>el(s).waitFor({state:'hidden'});
  const download=async s=>{
    const [file]=await Promise.all([p.waitForEvent('download'),tap(s)]);
    return readFile(await file.path());
  };
  const pick=async (s,buffer)=>{
    const [picker]=await Promise.all([p.waitForEvent('filechooser'),tap(s)]);
    await picker.setFiles({name:'测试.json',mimeType:'application/json',buffer});
  };
  const status=async text=>el(width<=1100?'#workState':'#status').filter({hasText:text}).waitFor();
  return {p,el,tap,closed,download,pick,status};
}
async function touchCheck(p,selector,delta,cancel) {
  const box=await p.locator(selector).boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  const cdp=await p.context().newCDPSession(p);
  const send=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const coord=()=>p.locator('#edit-y').inputValue();
  const start=await coord();
  await send('touchStart',{x,y}); await send('touchMove',{x,y:y+delta});
  await p.waitForTimeout(85);
  if(cancel) assert.notEqual(await coord(),start,'应先看到实际移动，才能验证取消');
  await send(cancel?'touchCancel':'touchEnd'); await cdp.detach();
  assert.equal(await coord(),start);
}
async function journey(width,height) {
  const a=await editor(width,height),{p,tap,el,closed,download,status}=a;
  await tap('#openProjects'); await tap('#newProject'); await closed('#projectGallery');
  await tap('[data-tab=widgets]'); await tap('[data-layer=clock]');
  await el('#edit-size').evaluate(n=>n.scrollIntoView({block:'center'}));
  const preview=await el('#pv').boundingBox(), slider=await el('#edit-size').boundingBox();
  assert(preview.y>=0 && preview.y+preview.height<=height);
  if(width<=800) {
    const tools=await el('.viewer').boundingBox();
    assert(slider.y>=tools.y+tools.height && slider.y+slider.height<(await el('#gen').boundingBox()).y);
    await touchCheck(p,'[data-key=clock]',3,false);
    await touchCheck(p,'[data-key=clock]',40,true);
    assert(await el('#undo').isDisabled(),'抖动、取消不应留下撤销步骤');
  }
  await el('#edit-size').fill('74'); await status('仅存草稿');
  await tap('[data-tab=wall]'); await tap('[data-bg=moon]');
  await tap('#saveProject'); await el('#faceName').fill('晨星'); await tap('#confirmSave'); await closed('#projectSave');
  await status('作品已保存'); await tap('[data-bg=mist]'); await status('仅存草稿');
  assert(!/已保存/.test(await el('#msg').textContent()));
  await download('#exportCfg'); await status('仅存草稿');
  assert.match(await el('#msg').textContent(),/已发起下载：表盘工程.json/);
  await tap('#undo'); await status('作品已保存');
  const face=await download('#gen'); assert.equal(face.readUInt32LE(0x10),0x800);
  await tap('#openProjects'); await tap('#newProject'); await closed('#projectGallery');
  await p.reload(); await tap('#openProjects'); await tap('[aria-label="打开 晨星"]'); await closed('#projectGallery');
  assert(face.equals(await download('#gen')));
  await tap('#openProjects'); await tap('#backupProjects'); await el('#batchRow0').waitFor();
  const backup=await download('#batchConfirm'); await closed('#batchDialog'); await tap('#galleryClose');
  await a.pick('#importCfg',backup); await el('#msg.error').filter({hasText:'我的表盘 → 恢复备份'}).waitFor();
  await a.pick('#importCfg',Buffer.from('{"name":"未读完')); await el('#msg.error').filter({hasText:'重新导出'}).waitFor();
  assert(face.equals(await download('#gen'))); await p.close();
  const b=await editor(width,height);
  await b.tap('#openProjects'); await b.pick('#restoreProjects',backup); await b.el('#batchRow0').waitFor();
  await b.tap('#batchConfirm'); await b.closed('#batchDialog'); await b.tap('[aria-label="打开 晨星"]'); await b.closed('#projectGallery');
  await b.status('作品已保存'); assert(face.equals(await b.download('#gen')));
  assert(await b.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await b.p.close(); console.log(`✓ ${width}×${height}：预览与编辑、保存状态、重开、错误导入保护、跨库恢复、实包一致`);
}
async function cancelMember() {
  const {p,el,tap,download}=await editor(320,568);
  await tap('[data-tab=widgets]'); await tap('#partTemplates summary'); await tap('[data-part-template=orbit]');
  await el('#edit-y').fill('247'); await tap('[data-member="0"]');
  const before=await download('#exportCfg');
  await p.evaluate(()=>scrollTo(0,0)); await touchCheck(p,'[data-key=custom0]',24,true);
  assert(before.equals(await download('#exportCfg')),'组内取消拖动必须还原整组坐标');
  await tap('#undo'); await el('#redo:enabled').waitFor();
  assert.notEqual(JSON.parse(await download('#exportCfg')).design.decor[0].y,247);
  await p.close(); console.log('✓ 取消组内拖动不改动其他成员的参考坐标，不多占一步撤销');
}
async function exportLimits() {
  const {p,tap,pick,el,download,closed,status}=await editor(360,640);
  await tap('#saveProject'); await el('#faceName').fill('旧草稿'); await tap('#confirmSave'); await closed('#projectSave');
  const cfg=JSON.parse(await download('#exportCfg'));
  // 合法旧工程可带比普通贴纸大的图片；单项不能导回时保留原始文件并明确告知。
  const data=await p.evaluate(()=>{
    const c=document.createElement('canvas'); c.width=c.height=780;
    const x=c.getContext('2d'), img=x.createImageData(780,780);
    let seed=31;
    for(let i=0;i<img.data.length;i++) {seed=(Math.imul(1664525,seed)+1013904223)>>>0;img.data[i]=seed>>>24;}
    x.putImageData(img,0,0); return c.toDataURL();
  });
  const pic={kind:'image',size:150,x:160,y:200,data};
  cfg.design.decor=[pic,pic];
  await pick('#importCfg',Buffer.from(JSON.stringify(cfg))); await tap('[data-layer=custom0]');
  assert((await download('#exportPart')).length>2*1024*1024);
  assert.match(await el('#msg.error').textContent(),/超过 2 MiB.*无法直接导回/);
  await tap('#copyDecor'); assert((await download('#exportCfg')).length>8*1024*1024);
  assert.match(await el('#msg.error').textContent(),/超过 8 MiB.*无法直接导回/);
  await tap('#undo'); await el('#redo:enabled').waitFor();
  const large = await download('#exportCfg');
  assert(large.length<8*1024*1024);
  assert.equal(await el('#msg.error').count(),0);
  // 已超出本地草稿容量，但作品库可以保存；启动不能再回到较小的旧画面。
  await status('草稿未暂存');
  await tap('#saveProject'); await el('#faceName').fill('双贴纸'); await tap('#confirmSave'); await closed('#projectSave');
  await status('作品已保存'); const face = await download('#gen');
  await p.reload(); await status('作品已保存'); assert(await el('#warning').isHidden());
  assert(large.equals(await download('#exportCfg')) && face.equals(await download('#gen')));
  await tap('[data-bg=mist]'); await status('草稿未暂存');
  await tap('#saveProject'); assert.equal(await el('#faceName').inputValue(),'双贴纸');
  await tap('#confirmSave'); await closed('#projectSave'); await p.reload(); await status('作品已保存');
  assert.equal((await el('[data-bg=mist]').getAttribute('aria-pressed')),'true');
  await tap('#openProjects'); await tap('[aria-label="管理 双贴纸"]'); await tap('#deleteProject'); await tap('#confirmDelete');
  await closed('#projectManage'); await tap('#galleryClose'); await status('草稿未暂存');
  await p.reload(); await el('[data-key=clock]').waitFor(); assert(await el('#warning').isHidden());
  await tap('#openProjects'); await tap('[aria-label="打开 旧草稿"]'); await closed('#projectGallery');
  await p.close(); console.log('✓ 超限文件提示、撤销后导出、大作品保存重启与更新、删除不遗留失效引用');
}
try {
  for (const [w,h] of [[1366,900],[320,568],[360,640],[375,667],[390,844]]) await journey(w,h);
  await cancelMember(); await exportLimits();
  assert.deepEqual(failures,[]);
} finally { await browser.close(); }
