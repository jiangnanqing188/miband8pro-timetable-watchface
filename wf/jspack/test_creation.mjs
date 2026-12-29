// 从离线编辑器实际操作。断言读取 DOM、下载的工程及 .face，不直接调用产品编辑函数。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const url = new URL('../../out/kebiao-app.html', import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});

function unpack(bytes) {
  assert.equal(bytes.readUInt32LE(0x10),0x800);
  const files = new Map(), count = bytes.readUInt32LE(0xd8);
  for (let i=1; i<=count; i++) {
    const row = 0x100+i*16, at = bytes.readUInt32LE(row+8);
    const start = at+20+bytes[at+3], end = start+bytes.readUIntLE(at,3);
    assert.equal(end,at+bytes.readUInt32LE(row+12));
    files.set(bytes.toString('latin1',at+20,start),bytes.subarray(start,end));
  }
  const lua = files.get('lua/main.lua').toString(), bg = files.get('lua/bg.png');
  assert.deepEqual([bg.readUInt32BE(16),bg.readUInt32BE(20)],[336,480]);
  assert.match(lua,/M\.LAYOUT\.cards_on = false/);
  return {lua,bg,files};
}
async function pixels(png) {
  const ctx = createCanvas(336,480).getContext('2d');
  ctx.drawImage(await loadImage(png),0,0);
  return Buffer.from(ctx.getImageData(0,0,336,480).data);
}

async function run(width) {
  const mobile = width < 800, errors = [];
  const p = await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
  p.setDefaultTimeout(5500);
  await p.clock.setFixedTime(new Date('2026-12-25T20:08:00+08:00'));
  await p.goto(url); await p.waitForSelector('[data-key=clock]');
  const el = s => p.locator(s), tap = s => mobile ? el(s).tap() : el(s).click();
  const prop = (name,value) => el('#edit-'+name).fill(String(value));
  const download = async s => {
    const [file] = await Promise.all([p.waitForEvent('download'),tap(s)]);
    return readFile(await file.path());
  };
  const project = async () => JSON.parse(await download('#exportCfg'));
  const screen = s => el(s).evaluate(c=>c.toDataURL());
  const box = key => el(`[data-key=${key}]`).evaluate(h=>{
    const r=h.getBoundingClientRect(), a=h.parentElement.getBoundingClientRect();
    return [r.x-a.x,r.y-a.y,r.width,r.height].map(n=>Math.round(n*336/a.width));
  });
  const drag = async (x,y,dx,dy,cancel=false) => {
    if (mobile) {
      const cdp=await p.context().newCDPSession(p);
      const send=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      await send('touchStart',{x,y});
      for (let i=1;i<=6;i++) {
        await p.waitForTimeout(28); await send('touchMove',{x:x+i*dx/6,y:y+i*dy/6});
      }
      await p.waitForTimeout(125); await send(cancel?'touchCancel':'touchEnd'); await cdp.detach();
    } else {
      await p.mouse.move(x,y); await p.mouse.down(); await p.mouse.move(x+dx,y+dy,{steps:6}); await p.mouse.up();
    }
  };
  async function resize(cancel=false) {
    await p.evaluate(()=>window.scrollTo(0,0));
    const r = await el('#resizeHandle').boundingBox(), unit=(await el('#handles').boundingBox()).width/336;
    await drag(r.x+10,r.y+10,19*unit,16*unit,cancel);
  }
  const newFace = async () => {
    await tap('#openProjects'); await tap('#newProject');
    if (await el('#projectGuard').isVisible()) await tap('#discardDraft');
    await el('#projectGallery').waitFor({state:'hidden'});
    await p.waitForSelector('[data-template=dusk][aria-pressed=true]');
    await tap('[data-tab=wall]');
    await p.waitForSelector('[data-bg=dusk][aria-pressed=true]');
    assert(await el('#undo').isDisabled());
  };

  // 在已有底图上涂画，不能烘焙上层时间文字；取消、橡皮、清空和两级撤销各自独立。
  await tap('[data-tab=wall]'); await tap('[data-bg=moon]'); await el('#dim').fill('34');
  const original = await download('#exportBg');
  await tap('#drawBg'); await tap('#paintCanvas');
  const mark = await screen('#paintCanvas');
  await p.keyboard.press('Escape'); await el('#paintGuard').waitFor();
  assert(await el('#keepPainting').evaluate(n=>document.activeElement === n));
  await p.keyboard.press('Escape'); await el('#paintGuard').waitFor({state:'hidden'});
  assert.equal(await screen('#paintCanvas'),mark);
  await tap('#paintCancel'); await tap('#keepPainting');
  await tap('#paintUndo'); await tap('#paintCancel'); await el('#paintDialog').waitFor({state:'hidden'});
  await tap('#drawBg'); await el('#paintBase').selectOption('solid');
  await tap('#paintCancel'); await tap('#discardPaint');
  assert(original.equals(await download('#exportBg')));
  await tap('#drawBg');
  const blank = await screen('#paintCanvas');
  assert(await el('#paintApply').isDisabled());
  assert((await pixels(original)).equals(await pixels(blank)), '底图应当不含表盘读数');
  await el('#paintBase').selectOption('solid'); await el('#paintPaper').fill('#17608b');
  assert.notEqual(await screen('#paintCanvas'),blank);
  await el('#paintBase').selectOption('current'); await el('#paintSize').fill('18');
  const v=await el('#paintCanvas').boundingBox();
  const stroke=cancel=>drag(v.x+v.width/4,v.y+v.height/2,v.width/2,0,cancel);
  if (mobile) { await stroke(true); assert.equal(await screen('#paintCanvas'),blank); }
  await stroke(false); const ink=await screen('#paintCanvas'); assert.notEqual(ink,blank);
  await tap('#paintEraser'); await tap('#paintCanvas'); assert.notEqual(await screen('#paintCanvas'),ink);
  await tap('#paintUndo'); assert.equal(await screen('#paintCanvas'),ink);
  await tap('#paintClear'); assert.equal(await screen('#paintCanvas'),blank);
  assert(await el('#paintApply').isDisabled());
  assert(await el('#paintRedo').isDisabled());
  await tap('#paintUndo'); await tap('#paintUndo'); await tap('#paintRedo'); assert.equal(await screen('#paintCanvas'),ink);
  await tap('#paintApply'); await el('#paintDialog').waitFor({state:'hidden'});
  const painted = await project();
  assert.equal(painted.design.bg.photo,ink); assert.equal(painted.design.bg.dim,0);
  assert((await pixels(unpack(await download('#gen')).bg)).equals(await pixels(ink)), '手绘背景实际导出必须逐像素一致');
  await tap('#undo'); await p.waitForSelector('[data-bg=moon][aria-pressed=true]');
  assert(original.equals(await download('#exportBg')));
  await tap('#redo'); await p.waitForSelector('#uploadBg[aria-pressed=true]');
  await tap('#collectBg'); await p.waitForFunction(()=>document.querySelector('#assetCount').textContent==='1');

  // 逐张插入六种模板。插入是单个可撤销动作，模板不覆盖用户底图，实时读数必须有资源和 Lua 坐标。
  await tap('[data-tab=widgets]'); await tap('#partTemplates summary'); await p.waitForSelector('.partChoice');
  const ids=['calendar','mint','weekday','sunrise','memo','orbit'];
  assert.deepEqual(await el('.partChoice').evaluateAll(all=>all.map(n=>n.dataset.partTemplate)),ids);
  assert.equal(await el('.partChoice canvas').count(),6);
  const add = async id => { await tap(`[data-part-template=${id}]`); await p.waitForSelector('#inspector'); };
  for (const id of ids) {
    await add(id);
    const item=JSON.parse(await download('#exportPart')).component;
    const source={calendar:'date',mint:'clock',weekday:'weekday'}[id];
    if (source) {
      assert.equal((item.parts?.find(o=>o.kind==='badge') || item).source,source);
      const {lua,files} = unpack(await download('#gen'));
      assert.match(lua,new RegExp(`M\\.BADGES = \\{\\s*\\{ source="${source}", x=\\d+, y=\\d+`));
      assert(files.has('lua/b1_0.png') || files.has('lua/b1_1.png'));
    } else assert(item.parts.every(o=>['text','shape'].includes(o.kind)));
    await tap('#undo'); await p.waitForSelector('#partChoices');
    assert.equal(await el('#artLayers').count(),0);
  }
  assert.deepEqual(await project(),painted);
  await add('calendar'); assert(await el('#resizeHandle').isVisible());
  assert.equal(await el('#edit-groupScale').inputValue(),'100');
  await tap('[data-member="0"]');
  const cal = await project(); await resize();
  const bigger = await project(); assert(bigger.design.decor[0].parts[0].size > 192);
  assert.deepEqual(bigger.design.decor[0].parts.slice(1),cal.design.decor[0].parts.slice(1));
  await tap('#undo'); await p.waitForFunction(()=>document.querySelector('#edit-size')?.value==='192');
  assert.deepEqual(await project(),cal);
  await tap('#back'); await tap('#back'); await add('memo'); await tap('#back');
  await tap('[data-part-template=orbit]'); assert.match(await el('#partNote').textContent(),/只剩 1 层/);
  await add('mint'); await tap('#back');
  assert.equal((await project()).design.decor.length,3);
  await tap('#saveProject'); await el('#faceName').fill('画好的表盘'); await tap('#confirmSave');
  await el('#projectSave').waitFor({state:'hidden'});
  const watch = await download('#gen'); await newFace(); await p.reload(); await p.waitForSelector('[data-key=clock]');
  await tap('#openProjects'); await tap('.projectOpen'); await p.waitForSelector('#uploadBg[aria-pressed=true]');
  assert(watch.equals(await download('#gen')),'保存后重开不能变更实际导出');
  await newFace();

  // 动态底图不能被悄悄截成首帧；纯色另画后可整步撤销并恢复原动画。
  await tap('#browseMoving'); await tap('[data-wall=starfall]'); await tap('#browseStill');
  await tap('#drawBg'); assert(await el('#paintBase').isDisabled());
  assert.equal(await el('#paintBase').inputValue(),'solid');
  await el('#paintPaper').fill('#215780'); await tap('#paintApply');
  await el('#paintDialog').waitFor({state:'hidden'});
  const sheet = unpack(await download('#gen'));
  assert(!sheet.files.has('lua/bg2.png'));
  const solid = Buffer.alloc(336*480*4).fill(Buffer.from([33,87,128,255]));
  assert((await pixels(sheet.bg)).equals(solid));
  await tap('#undo'); await p.waitForSelector('[data-wall=starfall][aria-pressed=true]');
  assert(unpack(await download('#gen')).files.has('lua/bg2.png'));
  await tap('#undo'); await p.waitForSelector('[data-bg=dusk][aria-pressed=true]');

  // 在放大视窗中拖缩放手柄，测试取消、整步撤销和键盘；多选按实际外框对齐而不是按锚点对齐。
  await tap('[data-tab=widgets]'); await tap('#addShape'); await prop('size',80); await prop('height',40);
  await prop('angle',30); await el('#viewZoom').selectOption('2');
  await tap('#panMode'); assert(await el('#resizeHandle').isHidden()); await tap('#panMode');
  if (mobile) { await resize(true); assert.equal(await el('#edit-size').inputValue(),'80'); }
  await resize();
  const grown=+(await el('#edit-size').inputValue());
  assert(grown>80); assert.equal(+await el('#edit-height').inputValue(),Math.round(grown/2));
  await tap('#undo'); await p.waitForFunction(()=>document.querySelector('#edit-size').value==='80');
  await el('#viewZoom').selectOption('1'); await el('#resizeHandle').press('ArrowRight');
  assert.equal(await el('#edit-size').inputValue(),'81');
  await tap('[data-prop=locked]'); assert(await el('#resizeHandle').isHidden());
  await tap('[data-prop=locked]'); await prop('x',68); await prop('y',226); await tap('#back');
  for (const [x,y,size,height] of [[157,294,44,38],[298,392,58,59]]) {
    await tap('#addShape'); await prop('size',size); await prop('height',height);
    await prop('x',x); await prop('y',y); await tap('#back');
  }
  await tap('#groupTools summary');
  assert(await el('#membercards').isDisabled());
  await tap('#member0'); await tap('#member1'); assert(await el('[data-arrange=gapX]').isDisabled());
  await tap('#member2');
  const boxes=()=>Promise.all(['custom0','custom1','custom2'].map(box));
  const before = await boxes(); await tap('[data-arrange=minY]');
  assert((await boxes()).every(b=>b[1]===before[0][1]));
  await tap('[data-arrange=gapX]');
  const [a,b,c]=await boxes();
  assert.equal(a[0],before[0][0]); assert.equal(c[0],before[2][0]);
  assert(Math.abs((b[0]-a[0]-a[2])-(c[0]-b[0]-b[2]))<=1);
  await tap('[data-arrange=maxX]'); const right=await boxes();
  assert(right.every(r=>r[0]+r[2]===right[0][0]+right[0][2]));
  await tap('[data-arrange=gapY]');
  const [top,mid,last]=(await boxes()).sort((a,b)=>a[1]-b[1]);
  assert(mid[1]>=top[1]+top[3] && Math.abs(mid[1]-top[1]-top[3]-(last[1]-mid[1]-mid[3]))<=1);
  await tap('#undo'); await p.waitForFunction(()=>document.querySelector('#redo').disabled===false);
  assert.deepEqual(await boxes(),right,'一次撤销恢复所有选中项');
  await tap('#memberclock'); await tap('#memberdate'); await tap('#member0');
  assert(await el('#makeGroup').isDisabled());
  const fixed=await boxes(); await tap('[data-arrange=gapX]');
  assert.match(await el('#msg').textContent(),/放不下/); assert.deepEqual(await boxes(),fixed);
  await tap('[data-arrange=centerX]');
  const centered=await Promise.all(['clock','date','custom0'].map(box));
  const centers=centered.map(b=>b[0]+b[2]/2);
  assert(Math.max(...centers)-Math.min(...centers)<=1);
  assert.deepEqual((await boxes()).slice(1),fixed.slice(1));
  const cfg=await project(), {lua}=unpack(await download('#gen'));
  assert(lua.includes(`M.LAYOUT.clock_x = ${cfg.design.clock.x}; M.LAYOUT.date_x = ${cfg.design.date.x}`));
  assert.deepEqual(errors,[]); await p.close();
  console.log(`✓ ${width}px：手绘像素和撤销、六种模板与读数资源、保存重开、缩放手柄、多选对齐和等距`);
}
try { for (const width of [1366,390]) await run(width); }
finally { await browser.close(); }
