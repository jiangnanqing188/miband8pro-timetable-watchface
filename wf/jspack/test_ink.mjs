// 先 bundle，再从离线 HTML 操作。图像现场生成，只读画板、界面和实际下载的文件。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const W = 336, H = 480;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});

function photoFile() {
  const c = createCanvas(2*W,H), x = c.getContext('2d');
  x.fillStyle = '#ee3344'; x.fillRect(0,0,W,H); // 首次取景完全裁掉左半张。
  x.fillStyle = '#125286'; x.fillRect(W,0,W,H);
  x.fillStyle = '#ffdc78'; x.fillRect(W+140,190,90,90);
  return {name:'crop.png',mimeType:'image/png',buffer:c.toBuffer('image/png')};
}
async function pixels(src) {
  const img = await loadImage(src), x = createCanvas(W,H).getContext('2d');
  assert.deepEqual([img.width,img.height],[W,H]);
  x.drawImage(img,0,0);
  return Buffer.from(x.getImageData(0,0,W,H).data);
}
function pixel(data,x,y) {
  const at = (y*W+x)*4;
  return data.toString('hex',at,at+4);
}
function faceBackground(face) {
  assert.equal(face.readUInt32LE(0x10),0x800);
  for (let i=1;i<=face.readUInt32LE(0xd8);i++) {
    const row = 0x100+i*16, at = face.readUInt32LE(row+8);
    const start = at+20+face[at+3], end = start+face.readUIntLE(at,3);
    assert.equal(end,at+face.readUInt32LE(row+12));
    if (face.toString('latin1',at+20,start) === 'lua/bg.png') return face.subarray(start,end);
  }
  assert.fail('表盘缺少 lua/bg.png');
}

async function run(width) {
  const mobile = width < 800, errors = [];
  const p = await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e => errors.push(e.message));
  p.on('request',r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  await p.clock.setFixedTime(new Date('2026-12-25T20:08:00+08:00'));
  const el = s => p.locator(s);
  const tap = (s,options) => mobile ? el(s).tap(options) : el(s).click(options);
  const closed = s => el(s).waitFor({state:'hidden'});
  const download = async s => {
    const [file] = await Promise.all([p.waitForEvent('download'),tap(s)]);
    return readFile(await file.path());
  };
  const project = async () => JSON.parse(await download('#exportCfg'));
  const pick = async (s,file) => {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'),tap(s)]);
    await chooser.setFiles(file);
  };
  const importFile = cfg => pick('#importCfg',{name:'ink.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(cfg))});
  const importOverDraft = async cfg => {
    await importFile(cfg); await tap('#discardDraft');
    await el('#msg').filter({hasText:'已导入工程'}).waitFor(); await tap('[data-tab=wall]');
  };
  const board = () => el('#paintCanvas').evaluate(c => c.toDataURL());
  const dot = async (x,y) => {
    const box = await el('#paintCanvas').boundingBox();
    await tap('#paintCanvas',{position:{x:x*box.width/W,y:y*box.height/H}});
  };
  const apply = async () => { await tap('#paintApply'); await closed('#paintDialog'); };
  const undo = async () => { await tap('#undo'); await el('#redo:enabled').waitFor(); };
  const collect = async count => {
    await tap('#collectBg');
    await p.waitForFunction(n => document.querySelector('#assetCount').textContent === String(n),count);
  };
  const use = async which => {
    await tap('#library summary'); await tap(`.assetRow:${which}-child .assetUse`); await closed('#library[open]');
  };
  const crop = ({zoom,panX,panY,dim}) => [zoom,panX,panY,dim];
  await p.goto(url); await el('[data-key=clock]').waitFor();

  // 旧照片仅截取当前背景，不能把源图、时钟或编辑历史留在新图层里。
  await tap('[data-tab=wall]'); await pick('#uploadBg',photoFile()); await el('#uploadBg[aria-pressed=true]').waitFor();
  assert(await el('#crop input').evaluateAll(inputs=>inputs.every(n=>{
    const r=n.getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===n;
  })),'导入照片后应能直接调整缩放和取景');
  await tap('#browseMoving'); assert(await el('#crop').isHidden() && await el('#presets').isHidden());
  await tap('#browseStill'); assert(await el('#crop').isVisible());
  await el('#zoom').fill('150'); await el('#panX').fill('100'); await el('#panY').fill('75'); await el('#dim').fill('22');
  const source = (await project()).design.bg.photo, cropped = await pixels(await download('#exportBg'));
  await tap('#drawBg'); assert((await pixels(await board())).equals(cropped));
  await el('#paintSize').fill('24'); await el('#paintColor').fill('#ff0000'); await dot(100,260);
  await el('#paintColor').fill('#00ff00'); await dot(231,324);
  const painted = await board(); await apply();
  const first = (await project()).design.bg, {drawing} = first;
  assert.equal(first.id,'photo'); assert.equal(first.photo,painted);
  assert.deepEqual(crop(first),[100,50,50,0]); assert(!JSON.stringify(first).includes(source));
  assert.deepEqual(Object.keys(drawing).sort(),['base','ink']);
  for (const src of [first.photo,drawing.base,drawing.ink]) assert.match(src,/^data:image\/png;base64,/);
  assert((await pixels(drawing.base)).equals(cropped));
  const ink = await pixels(drawing.ink);
  assert.equal(pixel(ink,100,260),'ff0000ff'); assert.equal(pixel(ink,231,324),'00ff00ff');
  assert.equal(pixel(ink,168,90),'00000000');
  await tap('#drawBg'); assert(await el('#paintApply').isDisabled());
  await tap('#paintShowInk'); assert((await pixels(await board())).equals(cropped)); await tap('#paintCancel');

  // 外侧取景只作用于合成图。新建再重载，确保打开的是保存的作品而非内存里的画板。
  await el('#zoom').fill('128'); await el('#panX').fill('31'); await el('#panY').fill('68'); await el('#dim').fill('17');
  const saved = await project(), face = await download('#gen'), outside = await pixels(await download('#exportBg'));
  assert.deepEqual(crop(saved.design.bg),[128,31,68,17]);
  assert((await pixels(faceBackground(face))).equals(outside));
  for (const src of [source,drawing.base,drawing.ink]) {
    assert(!face.includes(src) && !face.includes(Buffer.from(src.split(',')[1],'base64')),'不能将原图或独立图层打入表盘');
  }
  await tap('#saveProject'); await el('#faceName').fill('分层手绘'); await tap('#confirmSave'); await closed('#projectSave');
  await tap('#openProjects'); await tap('#newProject'); await closed('#projectGallery');
  await p.reload(); await el('[data-key=clock]').waitFor();
  await tap('#openProjects'); await tap('.projectOpen'); await closed('#projectGallery');
  assert.deepEqual(await project(),saved);
  await tap('#drawBg'); assert(await el('#paintShowInk').isChecked());
  assert(await el('#paintUndo').isDisabled()); assert(await el('#paintApply').isDisabled());
  assert((await pixels(await board())).equals(await pixels(painted)),'续画不能再次取景、压暗或叠加读数');
  await tap('#paintEraser'); await el('#paintSize').fill('48'); await dot(60,80);
  assert(await el('#paintApply').isDisabled(),'擦到空白处不算修改');
  await dot(100,260);
  const erased = await board(), remaining = await pixels(erased);
  assert.equal(pixel(remaining,100,260),pixel(cropped,100,260)); assert.equal(pixel(remaining,231,324),'00ff00ff');
  await tap('#paintShowInk'); assert.match(await el('#paintLayerHint').textContent(),/重新勾选/);
  for (const tool of ['Pen','Eraser','Color','Size','Clear','Undo','Redo','Apply']) assert(await el('#paint'+tool).isDisabled());
  await tap('#paintCancel'); await tap('#keepPainting'); assert(!await el('#paintShowInk').isChecked());
  await dot(231,324); assert((await pixels(await board())).equals(cropped));
  await tap('#paintShowInk'); assert.equal(await board(),erased,'隐藏时触摸画布不能修改笔迹');
  await tap('#paintUndo'); assert(await el('#paintApply').isDisabled());
  await tap('#paintRedo'); assert.equal(await board(),erased);
  await el('#paintBase').selectOption('solid'); await el('#paintPaper').fill('#214268');
  assert.equal(pixel(await pixels(await board()),231,324),'00ff00ff');
  await el('#paintBase').selectOption('current'); assert.equal(await board(),erased); await apply();
  const edited = await project(), bg = edited.design.bg;
  assert.equal(bg.photo,erased); assert.equal(bg.drawing.base,drawing.base); assert.deepEqual(crop(bg),crop(saved.design.bg));
  assert.equal(pixel(await pixels(bg.drawing.ink),100,260),'00000000');
  await undo(); assert.deepEqual(await project(),saved);
  await tap('#redo'); await el('#redo:disabled').waitFor(); assert.deepEqual(await project(),edited);

  // 草稿恢复、清空并应用、整步撤销，再只换底色，保留剩下的那一笔。
  await p.reload(); await el('#uploadBg[aria-pressed=true]').waitFor(); assert.deepEqual(await project(),edited);
  await tap('#drawBg'); await tap('#paintClear'); assert(await el('#paintApply').isEnabled());
  await tap('#paintUndo'); assert(await el('#paintApply').isDisabled()); await tap('#paintRedo'); await apply();
  const clean = (await project()).design.bg;
  assert((await pixels(clean.photo)).equals(cropped)); assert.deepEqual(crop(clean),crop(bg));
  assert((await pixels(clean.drawing.ink)).equals(Buffer.alloc(W*H*4)));
  await tap('#drawBg'); assert(await el('#paintClear').isDisabled()); assert(await el('#paintApply').isDisabled());
  await tap('#paintCancel'); await undo(); assert.deepEqual(await project(),edited);
  await tap('#drawBg'); await el('#paintBase').selectOption('solid'); await el('#paintPaper').fill('#214268'); await apply();
  const solid = (await project()).design.bg;
  assert.equal(solid.drawing.ink,bg.drawing.ink); assert.deepEqual(crop(solid),crop(bg));
  assert((await pixels(solid.drawing.base)).equals(Buffer.alloc(W*H*4).fill(Buffer.from([33,66,104,255]))));
  assert.equal(pixel(await pixels(solid.photo),231,324),'00ff00ff'); await collect(1);

  // 暂时切走的手绘可以恢复，但不能随另一张背景打开或被另一张背景的收藏带走。
  await tap('[data-bg=moon]'); const moon = await pixels(await download('#exportBg'));
  await tap('#drawBg'); assert((await pixels(await board())).equals(moon)); assert(await el('#paintClear').isDisabled());
  await tap('#paintCancel'); await collect(2); await tap('#reusePhoto'); assert.deepEqual((await project()).design.bg,solid);
  await tap('#openProjects'); await tap('#newProject'); await tap('#discardDraft'); await closed('#projectGallery');
  await use('first'); const preset = (await project()).design.bg;
  assert.equal(preset.id,'moon'); assert(!preset.photo && !preset.drawing);
  await use('last'); assert.deepEqual((await project()).design.bg,solid);
  await tap('#drawBg');
  assert.equal(pixel(await pixels(await board()),231,324),'00ff00ff','复用后应先看到原来的绿点');
  // 重载后不能沿用上次的橡皮粗细；用 48 px 覆盖 24 px 绿点和抗锯齿边缘。
  await tap('#paintEraser'); await el('#paintSize').fill('48'); await dot(231,324);
  assert((await pixels(await board())).equals(await pixels(solid.drawing.base)),'擦净绿点后应逐像素还原纯色底图');
  await tap('#paintCancel'); await tap('#discardPaint');
  await tap('#forgetPhoto'); const removed = (await project()).design.bg;
  assert(!removed.photo && !removed.drawing); await undo(); assert.deepEqual((await project()).design.bg,solid);
  await pick('#uploadBg',photoFile()); await p.waitForFunction(() => document.querySelector('#zoom').value === '100');
  const flat = (await project()).design.bg;
  assert(!flat.drawing && flat.photo === source); await collect(3); await undo();
  assert.deepEqual((await project()).design.bg,solid); await use('first'); assert.deepEqual((await project()).design.bg,flat);

  // 导入坏图层不能替换当前工程或自动草稿。每次导出都会刷新消息，避免误读上一条失败提示。
  await importOverDraft(saved); assert.deepEqual(await project(),saved);
  const small = createCanvas(1,1).toDataURL('image/png');
  for (const invalid of [{base:drawing.base},{...drawing,base:small},{...drawing,ink:small},
    {...drawing,ink:'data:image/png;base64,AAAA'},{...drawing,base:source},
    {...drawing,ink:clean.drawing.ink},{...drawing,base:solid.drawing.base}]) {
    const bad = structuredClone(edited); bad.design.bg.drawing = invalid;
    await importFile(bad); await el('#msg.error').filter({hasText:'导入失败'}).waitFor();
    assert.deepEqual(await project(),saved);
  }
  await p.reload(); await el('#uploadBg[aria-pressed=true]').waitFor(); assert.deepEqual(await project(),saved);
  // 同一合成照片删掉编辑层即为旧版工程，整个 .face 必须逐字节相同，旧笔迹不能擦。
  const legacy = structuredClone(saved); delete legacy.design.bg.drawing;
  await importOverDraft(legacy); assert(face.equals(await download('#gen')));
  await tap('#drawBg'); assert((await pixels(await board())).equals(outside));
  await tap('#paintEraser'); await dot(100,260); assert(await el('#paintApply').isDisabled());
  await tap('#paintPen'); await dot(100,260); await apply();
  const renewed = (await project()).design.bg;
  assert((await pixels(renewed.drawing.base)).equals(outside)); assert.deepEqual(crop(renewed),[100,50,50,0]);
  assert.deepEqual(errors,[]); await p.close();
  console.log(`✓ ${width}px：手绘分层、作品重开与擦除、取景、纯色、显隐、撤销恢复、收藏复用、旧工程、损坏隔离及实包核对`);
}
try { for (const width of [1366,390]) await run(width); }
finally { await browser.close(); }
