// 从离线页面导入旧格式工程，只通过界面操作，独立读取下载的工程和手环资源。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});

function resources(bytes) {
  assert.equal(bytes.readUInt32LE(0x10),0x800);
  const files = new Map();
  for (let i=1; i<=bytes.readUInt32LE(0xd8); i++) {
    const row = 0x100 + i*16, at = bytes.readUInt32LE(row+8), start = at+20+bytes[at+3];
    const end = start + bytes.readUIntLE(at,3);
    assert.equal(end,at+bytes.readUInt32LE(row+12));
    files.set(bytes.toString('latin1',at+20,start),bytes.subarray(start,end));
  }
  return files;
}

async function run(width) {
  const mobile = width < 800, errors = [];
  const p = await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{ if (/^https?:/.test(r.url())) errors.push(r.url()); });
  await p.clock.setFixedTime(new Date('2026-12-25T20:08:00+08:00'));
  await p.goto(url); await p.waitForSelector('[data-key=clock]');
  const el = s => p.locator(s), tap = s => mobile ? el(s).tap() : el(s).click();
  const download = async s => {
    const [file] = await Promise.all([p.waitForEvent('download'),tap(s)]);
    return readFile(await file.path());
  };
  // 连续拖动的中间状态直接核对浏览器落盘草稿，避免短时间内密集触发下载。
  const project = () => p.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('kebiao-studio-v1'));
    delete cfg._localProject; return cfg;
  });
  const slider = el('#edit-groupScale'), grip = el('#resizeHandle');
  const scale = async percent => {
    await slider.fill(String(percent)); assert.equal(+await slider.inputValue(),percent);
    return project();
  };
  const resize = async cancel => {
    await p.evaluate(()=>scrollTo(0,0));
    const r = await grip.boundingBox(), unit = (await el('#handles').boundingBox()).width/336;
    const x = r.x+10, y = r.y+10, dx = 22*unit, dy = 32*unit;
    if (mobile) {
      const cdp = await p.context().newCDPSession(p);
      const send = (type,...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      await send('touchStart',{x,y});
      for (let i=1;i<=6;i++) {
        await p.waitForTimeout(30); await send('touchMove',{x:x+i*dx/6,y:y+i*dy/6});
      }
      await p.waitForTimeout(125); assert(+await slider.inputValue()>100);
      await send(cancel?'touchCancel':'touchEnd'); await cdp.detach();
    } else {
      await p.mouse.move(x,y); await p.mouse.down(); await p.mouse.move(x+dx,y+dy,{steps:6}); await p.mouse.up();
    }
  };
  const travel = async (button,expected) => {
    await tap(button); await p.waitForFunction(()=>!document.body.inert);
    assert.equal(await slider.inputValue(),'100'); assert.deepEqual(await project(),expected);
  };

  // 无 on、locked 和显式圆角的旧组合。只有组内时钟是动态的；组外另放一项。
  const cfg = JSON.parse(await download('#exportCfg')), d = cfg.design;
  d.clock.on = d.date.on = false; d.bg.id = 'black';
  const data = await p.evaluate(()=>{
    const c = document.createElement('canvas'); c.width=120; c.height=60;
    const x = c.getContext('2d'); x.fillStyle='#22dd88'; x.fillRect(0,0,120,60);
    x.fillStyle='#dd2244'; x.fillRect(60,0,60,60); return c.toDataURL();
  });
  const parts = [
    {kind:'shape',shape:'round',x:85,y:100,size:80,height:40,angle:30,color:'#996633'},
    {kind:'image',x:266,y:100,size:80,angle:90,crop:'landscape',zoom:150,panX:65,panY:20,opacity:76,data},
    {kind:'text',x:178,y:115,size:25,angle:-20,face:'mono',color:'#ffffff',text:'A8'},
    {kind:'badge',x:168,y:180,size:200,source:'clock',shape:'round',text:'TIME',color:'#ffffff',fill:'#192237',data:''},
    {kind:'shape',shape:'line',x:168,y:290,size:100,height:10,color:'#ffffff'},
  ];
  const group = {kind:'group',x:168,y:100,parts};
  const outside = {kind:'shape',shape:'ellipse',x:40,y:24,size:40,height:24,color:'#66aaff'};
  async function load(decor, discard=false) {
    d.decor = decor;
    const [picker] = await Promise.all([p.waitForEvent('filechooser'),tap('#importCfg')]);
    await picker.setFiles({name:'group.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(cfg))});
    if (discard) await tap('#discardDraft');
    await p.getByText(/已导入工程/).waitFor();
    await tap('[data-layer=custom0]'); assert(await grip.isVisible());
  }
  await load([group,outside]);
  // 原框 256×200。125% 时正好宽 320，但右端图片旋转后宽 75，拆开还需 1px。
  assert.deepEqual(await slider.evaluate(s=>[s.type,+s.min,+s.value,+s.max]),['range',75,100,124]);
  await el('#edit-x').fill('172'); await el('#edit-y').fill('144');
  const moved = await project(); assert.deepEqual(moved.design.decor,[{...group,x:172,y:144},outside]);
  if (mobile) { await resize(true); assert.deepEqual(await project(),moved); assert.equal(await slider.inputValue(),'100'); }
  await resize(false);
  const grown = await project(); assert(grown.design.decor[0].parts[3].size>200);
  await travel('#undo',moved); await travel('#redo',grown); await travel('#undo',moved);

  // 对照手算的 120% 屏幕位置，不能累计舍入，也不能把组位移算两次。
  const expected = (x,y) => [{...group,x,y,parts:[
    {...parts[0],x:x-100,y,size:96,height:48,radius:22}, {...parts[1],x:x+118,y,size:96},
    {...parts[2],x:x+12,y:y+18,size:30}, {...parts[3],x,y:y+96,size:240},
    {...parts[4],x,y:y+228,size:120,height:12},
  ]},outside];
  const bigger = await scale(120); assert.deepEqual(bigger.design.decor,expected(172,144));
  assert.deepEqual((await scale(75)).design.decor[0].parts.map(o=>o.size),[60,60,19,150,75]);
  assert.deepEqual(await scale(120),bigger); assert.deepEqual(await scale(100),moved);
  await tap('[data-align=maxX]'); await tap('[data-align=maxY]');
  const edge = (await scale(124)).design.decor[0]; assert.deepEqual([edge.x,edge.y],[169,220]);
  const final = await scale(120); assert.deepEqual(final.design.decor,expected(174,228));
  assert.deepEqual(JSON.parse(await download('#exportCfg')),final);
  await tap('#back'); await tap('[data-layer=custom0]'); assert.equal(await slider.inputValue(),'100');
  await tap('#saveProject'); await el('#faceName').fill('组合缩放'); await tap('#confirmSave');
  await el('#projectSave').waitFor({state:'hidden'});
  const watch = await download('#gen'), files = resources(watch);
  assert.match(files.get('lua/main.lua').toString(),/M\.BADGES = \{\s*\{ source="clock", x=174, y=367 \}/);
  for (const ch of '0123456789s') assert(files.has(`lua/b1_${ch}.png`));
  const glyph = files.get('lua/b1_0.png'); assert.deepEqual([glyph.readUInt32BE(16),glyph.readUInt32BE(20)],[31,66]);
  await tap('#openProjects'); await tap('#newProject'); await el('#projectGallery').waitFor({state:'hidden'});
  await tap('#openProjects'); await tap('.projectOpen'); await el('#projectGallery').waitFor({state:'hidden'});
  assert.deepEqual(await project(),final); assert(watch.equals(await download('#gen')));
  await tap('[data-tab=widgets]'); await tap('[data-layer=custom0]'); await tap('#ungroup');
  assert.deepEqual((await project()).design.decor,[...final.design.decor[0].parts,outside]);
  assert(watch.equals(await download('#gen')),'拆开后封面、底图和读数坐标必须逐字节一致');
  await p.clock.setFixedTime(new Date('2026-12-25T20:19:00+08:00'));
  const tick = await download('#gen'); assert(!watch.equals(tick),'唯一的时钟读数应改变封面');
  assert(files.has('lua/bg.png')); assert.deepEqual(resources(tick),files,'换分钟不应把读数烘焙进底图');

  // 300px 正方形旋转后已被排版器等比压至 320px，80% 要真正缩到 256px，而非再次被压到 320px。
  const wide = {...group,parts:[{...parts[1],x:168,size:300,angle:45,crop:'square'},parts[4]]};
  await load([wide],true);
  assert.equal((await scale(80)).design.decor[0].parts[0].size,181);
  assert.equal(await el('[data-key=custom0]').evaluate(h=>Math.round(336*h.getBoundingClientRect().width/h.parentElement.getBoundingClientRect().width)),256);
  assert.deepEqual((await scale(100)).design.decor,[wide]);
  assert.deepEqual(errors,[]); await p.close();
  console.log(`✓ ${width}px：组合平移与等比缩放、回退、边界、保存重开、实时读数与拆开一致`);
}
try { for (const width of [1366,390]) await run(width); }
finally { await browser.close(); }
