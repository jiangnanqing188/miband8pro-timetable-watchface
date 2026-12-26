// 从单文件 App 载入设计与打包逻辑，生成 .face 并校验结构、图元和内联数据
//   node wf/jspack/test_app.mjs
// 用 @napi-rs/canvas 提供真 canvas（和浏览器同一套 Canvas2D API）
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const html = fs.readFileSync(path.join(root, 'out/kebiao-app.html'), 'utf8');

// 最后一个 script 是 editor.js，不执行 UI 初始化或读写本地草稿。
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

// 只替换创建画布这一处 DOM 调用，测试绘制和实际打包代码。
const sandbox = {
  document: { createElement(tag) { assert.equal(tag, 'canvas'); return createCanvas(1, 1); } },
  atob: s => Buffer.from(s, 'base64').toString('binary'), TextEncoder, console,
};
sandbox.self = sandbox;
vm.createContext(sandbox);

for (const code of scripts.slice(0, -1)) vm.runInContext(code, sandbox);
const { defaults, compose, buildFace, images, Badge, Motion, beijingNow } = vm.runInContext('({ defaults, compose, buildFace, images, Badge, Motion, beijingNow })', sandbox);
// 固定在第 9 周周二 08:30（UTC+8），隐藏测试的课程正在上课。
vm.runInContext('Date.now = () => Date.UTC(2026, 10, 3, 0, 30)', sandbox);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); }
};

console.log('环境');
ok('FacePack 可用', typeof sandbox.FacePack === 'object');
ok('Timetable 可用', typeof sandbox.Timetable === 'object');
ok('设计与打包函数可调用', [defaults, compose, buildFace].every(f => typeof f === 'function'));
const spring = beijingNow(Date.parse('2026-03-08T02:30:00+08:00'));
ok('浏览器所在时区切换夏令时时仍按北京时间 02:30 显示', spring.date.getDate() === 8 && spring.hour === 2 && spring.minute === 30);

// 合成课表，覆盖不连续周次、长课名和同一时段的两张卡。
const cfg = { semesterStart: '2026-09-07', design: defaults(true) };
cfg.periods = [
  { no: 1, start: '08:00', end: '09:35' }, { no: 2, start: '10:05', end: '11:40' },
  { no: 3, start: '14:00', end: '15:35' }, { no: 4, start: '16:05', end: '17:40' },
  { no: 5, start: '19:00', end: '20:35' },
];
cfg.courses = [
  { name: '测试课 A', room: 'A01', weekday: 1, periods: [1], weeks: '1-17' },
  { name: '测试课 B', room: 'B02', weekday: 2, periods: [1], weeks: '1-15' },
  { name: '测试课 C', room: 'C03', weekday: 2, periods: [4], weeks: '1-13' },
  { name: '间隔开课', room: 'D04', weekday: 4, periods: [4], weeks: '9,12,14-15' },
  { name: '用于测试多行折行及省略号的超长课程名称（示例）', room: 'E05', weekday: 6, periods: [2], weeks: '3-17' },
  { name: '测试课 F', room: 'F06', weekday: 2, periods: [2], weeks: '1-15' },
];
// 避开默认中线和默认纵坐标，防止预览正确、手环仍使用硬编码位置。
Object.assign(cfg.design.clock, { x: 129, y: 42 });
Object.assign(cfg.design.date, { x: 163, y: 145, size: 24 });
Object.assign(cfg.design.week, { x: 231, y: 12 });
Object.assign(cfg.design.cards, { x: 160, y: 190 });

const t0 = Date.now();
const face = Buffer.from(await buildFace(cfg));
console.log(`\n生成 ${(face.length / 1024).toFixed(0)} KB，耗时 ${Date.now() - t0} ms`);

ok('返回了字节', face && face.length > 100000, face && face.length);

// ---- 结构校验 ----
const u32 = (o) => face.readUInt32LE(o);
const u16 = (o) => face.readUInt16LE(o);

ok('magic 5aa53412', face[0] === 0x5A && face[1] === 0xA5 && face[2] === 0x34 && face[3] === 0x12);
ok('设备标志 0x800', u32(0x10) === 0x800, u32(0x10));
ok('faceCount=1', u16(0x1C) === 1);
ok('styleCount=0', u16(0x1E) === 0);
ok('ID', face.toString('ascii', 0x28, 0x28 + 9) === '167200916');
ok('名字=课表', face.toString('utf8', 0x68, 0x68 + 60).split('\0')[0] === '课表');

const jsCount = u32(0xA8 + 0x30);
ok('JS 资源数合理（>40）', jsCount > 40, jsCount);

// 以实际定义表为准，逐个检查资源块（包括全部 PNG，而不只抽第一张）。
function unpack(bytes) {
  const count = bytes.readUInt32LE(0xA8 + 0x30), files = new Map();
  assert.equal(bytes[0x100 + 3], 0, '首项为基础元件');
  for (let i = 1; i <= count; i++) {
    const p = 0x100 + i * 16;
    assert.equal(bytes[p + 3], 5, `第 ${i} 个资源类型`);
    const ofs = bytes.readUInt32LE(p + 8), len = bytes.readUInt32LE(p + 12);
    const rawLen = bytes.readUIntLE(ofs, 3), start = ofs + 0x14 + bytes[ofs + 3];
    const name = bytes.toString('latin1', ofs + 0x14, start);
    assert.match(name, /^lua\/[A-Za-z0-9_.]+$/);
    if (i === 1) assert.equal(name, 'lua/main.lua');
    assert.ok(!files.has(name), `重复资源 ${name}`);
    assert.equal(start + rawLen, ofs + len, `${name} 资源块长度`);
    assert.ok(ofs + len <= bytes.length, `${name} 超出文件`);
    const raw = bytes.subarray(start, start + rawLen);
    if (name.endsWith('.png')) assert.equal(raw.toString('hex', 0, 8), '89504e470d0a1a0a', name);
    files.set(name, raw);
  }
  assert.ok(files.has('lua/main.lua'), '缺少主脚本');
  const lua = files.get('lua/main.lua').toString('utf8');
  assert.match(lua, /local DATA_INLINE/);
  const bg = files.get('lua/bg.png');
  assert.ok(bg, '缺少背景 PNG');
  assert.deepEqual([bg.readUInt32BE(16), bg.readUInt32BE(20)], [336, 480], '背景尺寸');
  assert.match(lua, /M\.BACKGROUND = true/);
  return { files, lua };
}

const { files, lua } = unpack(face);
ok('定义表、资源长度和 PNG 签名正确', files.size === jsCount);
ok('包含每门课程的普通和高亮卡', cfg.courses.every((_, i) =>
  files.has(`lua/c${i}.png`) && files.has(`lua/c${i}h.png`)));
ok('包含三个时段的空课占位图', ['morning', 'afternoon', 'evening'].every(p => files.has(`lua/empty_${p}.png`)));
ok('main.lua 含课程数据', lua.includes('M.COURSES') && lua.includes('weeks={9,12,14,15}'));
ok('main.lua 含开学日期', /M\.SEMESTER_MONDAY = \{ y = 2026, m = 9, d = 7 \}/.test(lua));

// 预览块
{
  const pv = u32(0x20);
  ok('预览偏移合理', pv > 0 && pv < face.length, pv);
  ok('预览是压缩图块', face[pv + 1] === 4, face[pv + 1]);
  const payload = pv + 12;
  ok('预览 RLE 头 magic', face[payload] === 0xE0 && face[payload + 1] === 0x21
     && face[payload + 2] === 0xA5 && face[payload + 3] === 0x5A);
  const info = u32(payload + 4);
  ok('预览 bpp=4 / 原始长度 336*480*4', (info & 15) === 4 && (info >>> 4) === 336 * 480 * 4,
     [(info & 15), info >>> 4]);
}

const digits = prefix => [...'0123456789'].map(n => prefix + n);
const clock = [...digits('t'), 'tc'];
const date = [...digits('d'), 'mo', 'dd', 'sp', 'wk', ...[...'1234567'].map(n => 'w' + n)];
const longDate = ['y', 'p_morning', 'p_afternoon', 'p_evening'];
const week = ['di', ...digits('u'), 'uwk'];
function checkGlyphs({ files, lua }, keys) {
  for (const k of keys) {
    const png = files.get(`lua/${k}.png`);
    assert.ok(png, `缺少图元 ${k}`);
    const width = png.readUInt32BE(16);
    assert.ok(width > 0 && lua.includes(`["${k}"] = ${width},`), `Lua 宽度与 PNG 不符：${k}`);
  }
}
checkGlyphs({ files, lua }, [...clock, ...date, ...longDate, ...week]);

const { boxes } = compose(cfg);
for (const key of ['clock', 'date', 'week', 'cards']) {
  const b = boxes[key], item = cfg.design[key];
  ok(`${key} 预览采用水平中心和顶部坐标`, b.x === Math.floor(item.x - b.width / 2) && b.y === item.y, b);
}

// 最大字号，两位数月日，长日期共 15 个图元（含时段前的 sp）。
const wide = beijingNow(Date.parse('2026-12-28T14:30:00+08:00')); // 周一
for (const [short, size] of [[false, 24], [true, 34]]) {
  const design = defaults(!short);
  Object.assign(design.date, { size, x: 336 });
  const sample = { ...cfg, design };
  const narrow = compose(sample, beijingNow(Date.parse('2026-09-07T14:30:00+08:00')));
  const { boxes, glyphs, layout } = compose(sample, wide);
  const seq = short ? 'd1 d2 mo d2 d8 dd sp wk w1' : 'd2 d0 d2 d6 y d1 d2 mo d2 d8 dd wk w1 sp p_afternoon';
  const total = seq.split(' ').reduce((sum, key) => sum + glyphs[key].width, 0);
  const b = boxes.date;
  ok(`${size}px ${short ? '短' : '长'}日期按最大宽度预留空间，换日不移位`, total === b.width && b.x >= 8 &&
     b.x + total <= 328 && layout.dateX === narrow.layout.dateX, b);
}

console.log('默认表盘与隐藏课程');
const empty = { ...cfg, courses: [], design: defaults() };
const plainFace = Buffer.from(await buildFace(empty));
const plain = unpack(plainFace);
checkGlyphs(plain, [...clock, ...date]);
ok('无课时钟和短日期可以单独生成', plainFace.toString('utf8', 0x68, 0x68 + 60).split('\0')[0] === '我的表盘' &&
   plain.lua.includes('short_date = true') && plain.lua.includes('clock_on = true') && plain.lua.includes('date_on = true'));
ok('默认不打包教学周、年份和时段图元', plain.lua.includes('week_on = false') &&
   [...week, ...longDate].every(k => !plain.files.has(`lua/${k}.png`)));
const hidden = { ...cfg, design: defaults(), courses: [{ ...cfg.courses[1], name: '隐藏测试课', room: 'ROOM-HIDDEN' }] };
const saved = JSON.stringify(hidden.courses);
const hiddenFace = Buffer.from(await buildFace(hidden));
const hiddenPack = unpack(hiddenFace);
ok('隐藏保留编辑数据，但包内无课名、教室、课卡或空课占位图', saved === JSON.stringify(hidden.courses) &&
   !hiddenFace.includes('隐藏测试课') && !hiddenFace.includes('ROOM-HIDDEN') &&
   hiddenPack.lua.includes('cards_on = false') && /M\.COURSES = \{\s*\}/.test(hiddenPack.lua) &&
   ![...hiddenPack.files.keys()].some(k => /^lua\/(c\d+h?\.png|empty_)/.test(k)));
ok('隐藏课程与空课表导出完全一致（含预览图）', hiddenFace.equals(plainFace));

console.log('背景与独立教学周');
{
  const design = defaults();
  design.clock.on = design.date.on = false;
  Object.assign(design.week, { on: true, x: 90, y: 210 });
  Object.assign(design.bg, { id: 'gradient', top: '#123456', bottom: '#123456' });
  // 用纯色方块检查贴纸坐标，不加载外部图片。
  const stamp = createCanvas(32, 32), pen = stamp.getContext('2d');
  pen.fillStyle = '#ff0000'; pen.fillRect(0, 0, 32, 32);
  images.set('stamp', stamp);
  design.decor.push({ kind: 'image', data: 'stamp', x: 64, y: 80, size: 32 });
  const sample = { ...empty, design };
  const { boxes } = compose(sample, wide);
  const packed = unpack(Buffer.from(await buildFace(sample)));
  checkGlyphs(packed, week);
  ok('只显示教学周，时钟与日期均无位置和资源', !boxes.clock && !boxes.date && !boxes.cards &&
     boxes.week.y === 210 && [...clock, ...date, ...longDate].every(k => !packed.files.has(`lua/${k}.png`)));
  ok('开关及教学周位置写入 Lua', ['clock_on = false', 'date_on = false', 'week_on = true',
     'week_x = 90', 'week_y = 210', 'cards_on = false'].every(s => packed.lua.includes('M.LAYOUT.' + s)));
  const ctx = createCanvas(336, 480).getContext('2d');
  ctx.drawImage(await loadImage(packed.files.get('lua/bg.png')), 0, 0);
  const pixel = (x, y) => Buffer.from(ctx.getImageData(x, y, 1, 1).data).toString('hex');
  ok('导出背景含指定底色与贴纸（x 为中心，y 为顶部）', pixel(47, 80) === '123456ff' &&
     pixel(48, 80) === 'ff0000ff' && pixel(79, 111) === 'ff0000ff' && pixel(80, 112) === '123456ff');
}

console.log('自制数据组件');
const custom = { ...empty, design: defaults() };
custom.design.date.on = false;
Object.assign(custom.design.clock, { twelve: true, size: 52, y: 20 });
custom.design.decor = ['clock','date','weekday','week'].map((source, i) => ({
  ...Badge.create(), source, x: 168, y: 95 + i*90, text:'实时', size: 160,
}));
for (const b of custom.design.decor) Badge.validate(b);
assert.throws(() => Badge.validate({ ...Badge.create(), source:'unknown' }), /参数/);
const customPack = unpack(Buffer.from(buildFace(custom)));
for (const n of [1,2,4]) checkGlyphs(customPack, [...digits(`b${n}_`), `b${n}_s`]);
checkGlyphs(customPack, [...'1234567'].map(n => 'b3_' + n));
ok('四种数据源都有独立图元，完全隐藏的日期组件不出图', !customPack.files.has('lua/d0.png') &&
  custom.design.decor.every(c => customPack.lua.includes(`source="${c.source}"`)));
const sunday = Date.parse('2026-11-08T23:59:00+08:00');
const v1 = compose(custom, beijingNow(sunday)), v2 = compose(custom, beijingNow(sunday + 60000));
ok('跨午夜只有动态图层变化，底图不包含实时读数', v1.bg.toDataURL() === v2.bg.toDataURL() &&
   v1.preview.toDataURL() !== v2.preview.toDataURL());
const noTerm = { ...empty, semesterStart: '', courses: [{name:'未填写完'}] };
ok('不使用教学周或课表时，未填完的课程和日期不影响导出', Buffer.from(buildFace(noTerm)).equals(plainFace));

console.log('动图组件');
const animated = { ...empty, design: defaults() };
const frames = ['#ff0000','#00ff00','#0000ff'].map((color, i) => {
  const c = createCanvas(64, 32), x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(i*20, 0, 20, 32);
  const src = c.toDataURL('image/png'); images.set(src, c);
  return src;
});
const sticker = { ...Motion.create(), preset:'', x:112, y:210, size:64, period:200, frames };
Motion.validate(sticker);
animated.design.decor.push(sticker);
const still = compose(animated), packOnce = Buffer.from(buildFace(animated)), once = unpack(packOnce);
const tileNames = [...once.files.keys()].filter(k => /^lua\/m\d+\.png$/.test(k));
ok('动图另用独立 ID，普通表盘不含动图资源', packOnce.toString('ascii',0x28,0x31) === '167200917' &&
   !plain.lua.includes('M.MOTION =') && ![...plain.files.keys()].some(k => /^lua\/m\d+\.png$/.test(k)));
ok('三张透明 PNG 独立打包，未写进静态背景或 Lua 字符串', once.files.get('lua/bg.png').equals(plain.files.get('lua/bg.png')) &&
   !once.lua.includes('data:image') && tileNames.length === 3 && frames.every((s,i) =>
     once.files.get(`lua/m${i+1}.png`).equals(Buffer.from(s.split(',')[1], 'base64'))));
const pv = createCanvas(336, 480), pen = pv.getContext('2d');
const pixel = (ctx,x,y) => Buffer.from(ctx.getImageData(x,y,1,1).data).toString('hex');
{
  const design = defaults(), draft = {...noTerm, design};
  design.decor = [
    {kind:'text',text:'私密文字',size:24,color:'#ffffff',x:90,y:200},
    {kind:'image',data:'unused',size:60,x:64,y:317},
    {...custom.design.decor[3],data:'unused-icon'}, sticker,
  ].map(o => ({...o, on:false, locked:true}));
  const before = JSON.stringify(design.decor), bytes = Buffer.from(buildFace(draft));
  ok('隐藏自制组件不需要学期或素材，导出与空白时钟逐字节一致，保留编辑数据',
    bytes.equals(plainFace) && JSON.stringify(design.decor) === before &&
    !Object.keys(compose(draft).boxes).some(k => k.startsWith('custom')));
  design.decor[2].on = true;
  assert.throws(() => buildFace(draft), /开学日期/);
  design.decor[2].on = false;
  design.decor.push({...custom.design.decor[2],locked:true});
  const view = compose(draft), pack = unpack(Buffer.from(buildFace(draft)));
  ok('跳过隐藏项后保留原选区索引，手环字图从第一个可见读数开始',
    view.boxes.custom4 && !view.boxes.custom0 && view.badges.length === 1 &&
    pack.files.has('lua/b1_1.png') && !pack.files.has('lua/b2_1.png') && !pack.lua.includes('source="week"'));
  design.clock.locked = true; design.decor = [{...sticker,locked:true}];
  ok('位置锁只在编辑器生效，不改变原动图的资源、封面或脚本', Buffer.from(buildFace(draft)).equals(packOnce));
  const red = {kind:'image',data:'stamp',size:32,x:168,y:360};
  const green = {...red,data:frames[1],size:64};
  for (const [order, expected] of [[[red,green],'00ff00ff'],[[green,red],'ff0000ff']]) {
    design.decor = order;
    const preview = compose(draft).preview.getContext('2d');
    pen.drawImage(await loadImage(unpack(Buffer.from(buildFace(draft))).files.get('lua/bg.png')),0,0);
    ok(`重叠图片按层级显示 ${expected}，预览与包内背景一致`,
      pixel(preview,168,370) === expected && pixel(pen,168,370) === expected);
  }
}
still.motion.paint(pen, 0);
ok('封面总是第一帧，动图中心点转换为手环左上角', still.preview.toDataURL() === pv.toDataURL() &&
   pixel(pen,80,210) === 'ff0000ff' && still.boxes.custom0.x === 80 && still.boxes.custom0.height === 32);
still.motion.paint(pen, 1);
ok('换帧清除前帧残影，不重画时钟到背景', pixel(pen,80,210) === pixel(still.bg.getContext('2d'),80,210) &&
   pixel(pen,100,210) === '00ff00ff' && packOnce.equals(Buffer.from(buildFace(animated))));
sticker.loop = true;
const loop = unpack(Buffer.from(buildFace(animated)));
ok('两种播放模式共用相同帧资源', once.lua !== loop.lua && tileNames.every(k => once.files.get(k).equals(loop.files.get(k))));
for (const preset of Object.keys(Motion.presets)) {
  const item = { ...Motion.create(), x: 0, y: 480, size:160, preset };
  Motion.validate(item);
  animated.design.decor = [item];
  const pack = unpack(Buffer.from(buildFace(animated)));
  const first = pack.files.get('lua/m1.png');
  ok(`${Motion.presets[preset]} 12 帧可切换，拖至边缘不越界`, first.readUInt32BE(16) === 160 &&
     first.readUInt32BE(20) === 120 && item.x === 88 && item.y === 348 && !first.equals(pack.files.get('lua/m12.png')));
}
for (const bad of [{period:99}, {loop:'false'}, {preset:'__proto__'}, {frames:frames.slice(0,1)},
  {pose:'constructor'}, {flip:'0'}, {frames:[],pose:'jump'}, {pose:undefined,frames:[frames[0]]},
  {frames:Array(17).fill(frames[0])}, {frames:[frames[0],'https://invalid/']},
  {frames:[frames[0], createCanvas(64,33).toDataURL('image/png')]},
  {frames:[frames[0], createCanvas(161,33).toDataURL('image/png')]}]) {
  assert.throws(() => Motion.validate({...sticker,...bad}), /动图/);
}

console.log('单图动作和动态背景');
const oldSticker = {...sticker}; delete oldSticker.pose; delete oldSticker.flip;
Motion.validate(oldSticker);
ok('旧动图无需重做，帧图和导出包不变', Buffer.from(buildFace({...empty,design:{...defaults(),decor:[oldSticker]}}))
  .equals(Buffer.from(buildFace({...empty,design:{...defaults(),decor:[sticker]}}))));
for (const pose of ['breathe','jump','sway']) {
  const item = {...sticker,frames:[frames[0]],pose,flip:true};
  Motion.validate(item);
  const sample = {...empty,design:{...defaults(),decor:[item]}};
  const {motion} = compose(sample), pack = unpack(Buffer.from(buildFace(sample)));
  const first = motion.frame(0).getContext('2d');
  ok(`${Motion.poses[pose]}：单图翻转，保留透明底`, pixel(first,52,16) === 'ff0000ff' && pixel(first,10,16) === '00000000');
  const names = [...pack.files.keys()].filter(k => /^lua\/m\d+\.png$/.test(k));
  ok(`${Motion.poses[pose]}：12 帧，动作写入图片而非脚本`, motion.data.count === 12 && names.length === 12 &&
    !pack.files.get(names[0]).equals(pack.files.get(names[4])) && !pack.lua.includes(pose) &&
    pack.files.get(names[4]).equals(Buffer.from(motion.frame(4).toBuffer('image/png'))));
}
const wallFrames = ['#101122','#203346','#456789'].map(color => {
  const c = createCanvas(168,240), ctx = c.getContext('2d');
  ctx.fillStyle = color; ctx.fillRect(0,0,168,240);
  const src = c.toDataURL('image/jpeg'); images.set(src,c); return src;
});
const wall = {preset:'',frames:wallFrames,period:250,loop:false,zoom:100,panX:50,panY:50};
Motion.validateWall(wall);
for (const bad of [{period:199},{period:501},{loop:1},{preset:'__proto__'},{frames:[wallFrames[0]]},
  {frames:Array(7).fill(wallFrames[0])},{preset:'starfall'},{frames:[wallFrames[0],frames[0]]}]) {
  assert.throws(() => Motion.validateWall({...wall,...bad}), /动态背景/);
}
const backdrop = {...hidden,design:defaults()};
Object.assign(backdrop.design.bg,{id:'motion',wall});
backdrop.design.decor.push({kind:'image',data:'stamp',x:64,y:380,size:32});
const wallBytes = Buffer.from(buildFace(backdrop)), wallPack = unpack(wallBytes);
const backgrounds = pack => [...pack.files.keys()].filter(k => /^lua\/bg\d*\.png$/.test(k));
ok('全屏动态背景单独使用 ID 167200918，不夹带局部动画和隐藏课程', wallBytes.toString('ascii',0x28,0x31) === '167200918' &&
  backgrounds(wallPack).length === 3 && !wallPack.files.has('lua/m1.png') && !wallBytes.includes('隐藏测试课'));
backdrop.design.decor.push({...sticker,on:false},{kind:'image',data:frames[1],size:64,x:64,y:380,on:false});
ok('隐藏贴纸不会混进动态背景的任何一帧或改变动画参数', Buffer.from(buildFace(backdrop)).equals(wallBytes));
backdrop.design.decor.length = 1;
wall.loop = true;
backdrop.design.decor.push({...sticker,loop:false});
const comboBytes = Buffer.from(buildFace(backdrop)), comboPack = unpack(comboBytes), combo = compose(backdrop);
ok('双层共存只写入安全的运行参数，静态表盘和旧动图不启用背景动画', comboBytes.toString('ascii',0x28,0x31) === '167200918' &&
  comboPack.lua.includes('M.WALL =') && comboPack.lua.includes('M.MOTION =') && !comboPack.lua.includes('data:image') &&
  !plain.lua.includes('M.WALL =') && !loop.lua.includes('M.WALL =') && !comboBytes.includes('ROOM-HIDDEN'));
for (const [i,key] of backgrounds(comboPack).entries()) {
  const data = comboPack.files.get(key), bg = await loadImage(data);
  pen.drawImage(bg,0,0);
  const solid = pixel(pen,10,10);
  ok(`第 ${i+1} 帧：全尺寸，静态贴纸常驻，背景无人物和时钟`, bg.width === 336 && bg.height === 480 &&
    data.equals(wallPack.files.get(key)) && pixel(pen,64,390) === 'ff0000ff' && pixel(pen,80,210) === solid &&
    Buffer.from(pen.getImageData(12,24,310,150).data).equals(Buffer.from(pen.getImageData(12,214,310,150).data)));
  combo.motion.paint(pen,1,i);
  ok(`第 ${i+1} 帧：背景换图时贴纸仍是第二帧`, pixel(pen,10,10) === solid && pixel(pen,100,210) === '00ff00ff');
}
for (const preset of ['snowfall','starfall']) {
  const design = defaults(); design.bg.id = preset === 'snowfall' ? 'dusk' : 'moon';
  const sample = {...empty,design}, before = Buffer.from(buildFace(sample)), id = design.bg.id;
  Object.assign(design.bg,{id:'motion',wall:{preset,frames:[],period:333,loop:false}});
  const pack = unpack(Buffer.from(buildFace(sample)));
  ok(`${preset} 有 6 张不同的全屏背景`, new Set(backgrounds(pack).map(key => pack.files.get(key).toString('base64'))).size === 6);
  design.bg.id = id;
  ok(`${preset} 切回静态不会污染底图缓存或附带隐藏帧`, before.equals(Buffer.from(buildFace(sample))));
}
// 用难压缩的合成素材实测体积保护，不依赖设备的可用内存或模拟打包器。
{
  let seed = 9;
  async function noisy(w,h,type) {
    const c = createCanvas(w,h), ctx = c.getContext('2d'), art = ctx.createImageData(w,h);
    for (let i=0; i<art.data.length; i++) {
      seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
      art.data[i] = i%4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(art,0,0);
    const src = c.toDataURL(type,.87); images.set(src,await loadImage(src)); return src;
  }
  const design = defaults(), sample = {...empty,design};
  const busy = {...wall,frames:Array(6).fill(await noisy(336,480,'image/jpeg'))};
  const sticker = {...Motion.create(),x:168,y:200,preset:'',size:160,frames:Array(16).fill(await noisy(140,140,'image/png'))};
  Motion.validateWall(busy); Motion.validate(sticker);
  Object.assign(design.bg,{id:'motion',wall:busy}); design.decor.push(sticker);
  assert.throws(() => buildFace(sample), /动态背景试用上限/);
  busy.frames.length = 2;
  ok('超过 4 MiB 停止导出，删减背景帧后可重试', buildFace(sample).length < 4*1024*1024);
}

console.log('字体与透明度');
{
  const design = defaults(true), sample = {...empty,design};
  design.cards.on = false;
  delete design.clock.face;
  const text = {kind:'text',x:168,y:190,text:'Wi8',size:32,color:'#ffffff'};
  const badge = {...Badge.create(),x:168,y:280,text:'TEST',fill:'#0000ff'};
  design.decor = [text,badge];
  // 组件、取样字图、旧版字重、测试透明度。
  const readings = [[design.clock,'t8',700,20],[design.date,'d8',500,40],
    [design.week,'u8',500,60],[badge,'b1_8',700,80]];
  const legacy = Buffer.from(buildFace(sample));
  for (const item of [design.clock,design.date,design.week,text,badge]) item.opacity = 100;
  ok('未设透明度与显式 100 导出的封面、底图和字图一致', legacy.equals(Buffer.from(buildFace(sample))));

  // 逐项只改 face，检查实际画布采用的 CSS 字体。系统回退可能让不同字族的像素完全相同。
  const {decoration,FONT} = vm.runInContext('({decoration,FONT})',sandbox);
  const probe = createCanvas(1,1).getContext('2d');
  for (const [item,key,weight] of [...readings,[text,'text',600],[badge,'title',600]]) {
    const font = () => (key === 'text' ? decoration(text) : key === 'title' ? Badge.art(badge).canvas :
      compose(sample).glyphs[key]).getContext('2d').font;
    delete item.face;
    const px = font().match(/\d+px/)[0];
    for (const [face,w] of [[undefined,weight],['light',400],['bold',700]]) {
      item.face = face; probe.font = `${w} ${px} ${FONT}`;
      assert.equal(font(),probe.font,`${key} ${face ?? '旧字重'}`);
    }
    item.face = 'serif'; assert.match(font(),/[, ]serif$/,key);
    item.face = 'mono'; assert.match(font(),/monospace$/,key);
  }
  function peak(c, channel, {x=0,y=0,width=c.width,height=c.height} = {}) {
    const rgba = c.getContext('2d').getImageData(x,y,width,height).data;
    let max = 0;
    for (let i=channel; i<rgba.length; i+=4) max = Math.max(max,rgba[i]);
    return max;
  }
  const full = compose(sample);
  for (const [item,key,,opacity] of readings) {
    const alpha = peak(full.glyphs[key],3);
    item.opacity = 0;
    assert.equal(peak(compose(sample).glyphs[key],3),0,`${key} 全透明仍有字迹`);
    item.opacity = opacity;
    ok(`${key} 单改透明度不复用旧字图`, alpha > 0 && Math.abs(peak(compose(sample).glyphs[key],3) - alpha*opacity/100) <= 1);
  }
  text.opacity = 40;
  const {bg,boxes,glyphs} = compose(sample), pack = unpack(Buffer.from(buildFace(sample)));
  const ink = peak(full.bg,0,full.boxes.custom0);
  ok('黑底白字 40%、蓝色组件底板 80%，包内字图与预览用图一致', ink > 0 &&
    Math.abs(peak(bg,0,boxes.custom0)-ink*.4) <= 1 && pixel(bg.getContext('2d'),168,370) === '0000ccff' &&
    pack.files.get('lua/bg.png').equals(bg.toBuffer('image/png')) &&
    readings.every(([,key]) => pack.files.get(`lua/${key}.png`).equals(glyphs[key].toBuffer('image/png'))));
}

console.log('图片裁剪、基础图形与组合');
{
  const design = defaults(), sample = {...empty,design};
  design.clock.on = design.date.on = false; design.bg.id = 'black';
  const ctx = createCanvas(336,480).getContext('2d'), blank = compose(sample).bg.toDataURL();
  async function staticLayers(decor) {
    design.decor = decor;
    const {boxes,preview} = compose(sample), pack = unpack(Buffer.from(buildFace(sample)));
    ctx.drawImage(await loadImage(pack.files.get('lua/bg.png')),0,0);
    assert.ok(ctx.canvas.toDataURL() === preview.toDataURL(),'静态预览与导出背景不一致');
    return boxes;
  }
  const quad = createCanvas(160,80), brush = quad.getContext('2d');
  ['#ff0000','#00ff00','#0000ff','#ffffff'].forEach((color,i) => {
    brush.fillStyle = color; brush.fillRect(i%2*80,Math.floor(i/2)*40,80,40);
  });
  images.set('quad',quad);
  const photo = {kind:'image',data:'quad',size:80,x:168};
  const boxes = await staticLayers([
    {...photo,y:20,crop:'original'}, {...photo,y:100,crop:'square',zoom:200,panX:100,panY:0},
    {...photo,y:190,crop:'circle',zoom:300,panX:0,panY:100},
    {...photo,y:280,crop:'portrait',opacity:40}, {...photo,y:370,crop:'landscape'},
  ]);
  ok('五种裁剪均以 size 为长边，竖版保留透明度', [[80,40],[80,80],[80,80],[60,80],[80,60]].every(([w,h],i) =>
    boxes['custom'+i].width === w && boxes['custom'+i].height === h) && pixel(ctx,185,340) === '666666ff');
  ok('方形取右上绿区，圆形取左下蓝区且切掉四角', pixel(ctx,132,175) === '00ff00ff' &&
    pixel(ctx,188,210) === '0000ffff' && pixel(ctx,132,194) === '000000ff');

  const rect = {kind:'shape',shape:'rect',size:100,height:60,x:168,y:20,color:'#ff0000'};
  await staticLayers([rect,{...rect,shape:'round',y:120},{...rect,shape:'ellipse',y:220},
    {...rect,shape:'line',y:320,height:4,opacity:60}]);
  ok('矩形、圆角、椭圆的角和边不同，线条按高度和透明度绘制', pixel(ctx,119,21) === 'ff0000ff' &&
    pixel(ctx,119,121) === '000000ff' && pixel(ctx,142,122) === 'ff0000ff' && pixel(ctx,142,222) === '000000ff' &&
    pixel(ctx,168,250) === 'ff0000ff' && pixel(ctx,118,323) === '990000ff' && pixel(ctx,168,324) === '000000ff');

  // 原包围框 [30,270) × [60,200)，用独立图层作组合前的对照。
  const parts = [{...rect,x:80,y:60,color:'#00ff00'}, {kind:'image',data:'stamp',size:32,x:80,y:74},
    {kind:'text',text:'X',size:24,x:70,y:132,color:'#ffffff'},
    {...Badge.create(),source:'week',size:160,x:190,y:120,text:'W',fill:'#0000ff',face:'mono',opacity:60}];
  await staticLayers(parts.map(part => ({...part,opacity:0})));
  ok('透明度为 0 的图形、图片、文字和数据组件不留像素', ctx.canvas.toDataURL() === blank);
  design.decor = parts;
  const flat = Buffer.from(buildFace(sample)), before = compose(sample);
  const group = {kind:'group',x:150,y:60,parts};
  design.decor = [group];
  ok('原地组合不改变图层顺序、封面和手环资源', flat.equals(Buffer.from(buildFace(sample))));
  group.x += 30; group.y += 180;
  const moved = compose(sample), box = moved.boxes.custom0, pack = unpack(Buffer.from(buildFace(sample)));
  checkGlyphs(pack,[...digits('b1_'),'b1_s']);
  ctx.drawImage(await loadImage(pack.files.get('lua/bg.png')),0,0);
  ok('组合按包围框中心和顶部移动，红图仍在绿底上且原位置无残留', Object.keys(moved.boxes).length === 1 &&
    box.x === 60 && box.y === 240 && box.width === 240 && box.height === 140 && pixel(ctx,80,80) === '000000ff' &&
    pixel(ctx,65,245) === '00ff00ff' && pixel(ctx,110,260) === 'ff0000ff');
  const block = (ctx,x,y) => Buffer.from(ctx.getImageData(x,y,240,140).data);
  assert.ok(block(ctx,60,240).equals(block(before.bg.getContext('2d'),30,60)),'组内静态像素未整体平移');
  const x = before.badges[0].x+30, y = before.badges[0].y+180, nine = await loadImage(pack.files.get('lua/b1_9.png'));
  assert.ok(pack.lua.includes(`source="week", x=${x}, y=${y}`),'Lua 读数未随组合移动');
  assert.match(pack.lua,/M\.SEMESTER_MONDAY = \{ y = 2026, m = 9, d = 7 \}/);
  const next = compose(sample,beijingNow(sunday+60000));
  ok('换周只变读数，导出背景不含周数', ctx.canvas.toDataURL() === next.bg.toDataURL() &&
    moved.preview.toDataURL() !== next.preview.toDataURL() && pixel(ctx,x,y+12) === '000099ff');
  ctx.drawImage(nine,Math.floor(x-nine.width/2),y);
  ok('按 Lua 坐标叠加第 9 周字图可还原整张预览', ctx.canvas.toDataURL() === moved.preview.toDataURL());
  group.parts = [...parts].reverse();
  ok('反转组内顺序后绿底遮住红图', pixel(compose(sample).bg.getContext('2d'),110,260) === '00ff00ff');
  group.on = false; group.parts.find(p => p.kind === 'image').data = 'unused';
  ok('隐藏组合不读取图片、不需要开学日期、不携带字图或学期数据', [noTerm,empty].every(base =>
    Buffer.from(buildFace({...base,design:{...defaults(),decor:[group]}})).equals(plainFace)));

  console.log('静态组件旋转与动态背景叠画');
  const pic = {...photo,x:60,y:40}, line = {...rect,shape:'line',height:8,x:224,y:40};
  const label = {kind:'text',text:'F7L',size:32,x:90,y:166,color:'#ffffff'};
  design.decor = [pic,line,label].map(o => ({...o}));
  const unturned = Buffer.from(buildFace(sample));
  design.decor = [pic,line,label].map(o => ({...o,angle:0}));
  ok('图片、线条和文字显式 0° 与旧工程省略角度的整包逐字节一致', unturned.equals(Buffer.from(buildFace(sample))));

  const bounds = ({x,y,width,height}) => [x,y,width,height];
  // 原图为「红绿 / 蓝白」。直接读包内 PNG，顺时针 90° 后应为「蓝红 / 白绿」。
  const clockwise = (x,y) => pixel(ctx,x-20,y) === '0000ffff' && pixel(ctx,x+19,y) === 'ff0000ff' &&
    pixel(ctx,x-20,y+79) === 'ffffffff' && pixel(ctx,x+19,y+79) === '00ff00ff';
  const rotated = await staticLayers([
    {...pic,angle:90}, {...line,angle:-30}, label, {...label,x:244,angle:-90},
    {...pic,y:340,angle:180}, {...pic,x:224,y:340,angle:-180},
  ]);
  assert.deepEqual(bounds(rotated.custom0),[40,40,40,80],'80×40 图片直角旋转不多出一行或一列');
  ok('顺时针 90° 后按新中心和顶部放置，原横图区域无残留', clockwise(60,40) &&
    pixel(ctx,39,60) === '000000ff' && pixel(ctx,80,60) === '000000ff' && pixel(ctx,60,120) === '000000ff');
  for (const [box,cx,angle] of [[rotated.custom4,60,180],[rotated.custom5,224,-180]]) {
    assert.deepEqual(bounds(box),[cx-40,340,80,40],`${angle}° 保持原尺寸`);
    ok(`${angle}° 图片对角互换`, pixel(ctx,cx-20,350) === 'ffffffff' && pixel(ctx,cx+20,370) === 'ff0000ff');
  }
  assert.deepEqual(bounds(rotated.custom1),[178,40,91,57],'100×8 线条转 -30° 后两轴分别向上取整');
  ok('斜线穿过外包框中心、左下和右上，不沿镜像方向绘制',
    [[189,88],[223,68],[257,48]].every(([x,y]) => pixel(ctx,x,y) === 'ff0000ff') &&
    pixel(ctx,189,48) === '000000ff' && pixel(ctx,257,88) === '000000ff');

  // 字宽随系统字体变化；以同一 PNG 的正向字迹为输入，逐像素检查 (u,v) → (v,w-1-u)。
  const {width:w,height:h} = rotated.custom2;
  assert.deepEqual(bounds(rotated.custom3),[244-Math.ceil(h/2),166,h,w],'逆时针文字交换宽高并保留顶部锚点');
  const ink = box => ctx.getImageData(...bounds(box)).data.filter((_,i) => i%4 === 0);
  const upright = ink(rotated.custom2), turned = ink(rotated.custom3);
  ok('文字逆时针 90° 的字迹与空白均按像素转位', upright.some(v => v > 128) &&
    upright.every((v,i) => Math.abs(v-turned[(w-1-i%w)*h+Math.floor(i/w)]) <= 1));

  // 318×169 转 30° 外包框为 360×306，等比缩至 320×272；四个顶点均应保留，而非截去两侧。
  const fitted = await staticLayers([{...rect,size:318,height:169,x:0,y:130,angle:30}]);
  assert.deepEqual(bounds(fitted.custom0),[8,130,320,272],'超宽旋转保持比例和两侧 8px 安全边距');
  ok('缩放后四角仍在框内且没有拉伸或裁边', [[14,260],[83,136],[321,271],[252,395]].every(([x,y]) =>
    pixel(ctx,x,y) === 'ff0000ff') && pixel(ctx,46,170) === '000000ff' && pixel(ctx,7,260) === '000000ff');

  // 旋转后组合为 [40,260) × [40,160)，移到 (180,220) 即平移 (+30,+180)。
  const pair = {kind:'group',x:180,y:220,parts:[{...pic,angle:90},
    {...Badge.create(),source:'week',size:160,x:180,y:80,text:'W',fill:'#0000ff'}]};
  Object.assign(design.bg,{id:'motion',wall:{...wall,loop:false}});
  design.decor = [pair];
  const bytes = Buffer.from(buildFace(sample)), layered = unpack(bytes), view = compose(sample);
  assert.deepEqual(bounds(view.boxes.custom0),[70,220,220,120],'组合以旋转后的成员外框定位');
  assert.match(layered.lua,/M\.BADGES = \{\s*\{ source="week", x=210, y=289 \},\s*\}/);
  checkGlyphs(layered,[...digits('b1_'),'b1_s']);
  assert.match(layered.lua,/M\.WALL = \{ count=3, period=250, loop=false \}/);
  assert.deepEqual(backgrounds(layered),['lua/bg.png','lua/bg2.png','lua/bg3.png']);
  for (const [i,key] of backgrounds(layered).entries()) {
    const frame = await loadImage(layered.files.get(key));
    ctx.clearRect(0,0,336,480); ctx.drawImage(frame,0,0);
    const solid = pixel(images.get(wallFrames[i]).getContext('2d'),10,10);
    ok(`${key} 保留各帧底色、旋转图片和水平底板，不烘焙周数`, frame.width === 336 && frame.height === 480 &&
      pixel(ctx,60,60) === solid && clockwise(90,220) && pixel(ctx,131,300) === '0000ffff' &&
      ctx.getImageData(180,289,60,45).data.every((v,k) => v === (k%4 < 2 ? 0 : 255)));
    if (i === 0) {
      const digit = await loadImage(layered.files.get('lua/b1_9.png'));
      ctx.drawImage(digit,Math.floor(210-digit.width/2),289);
      assert.ok(digit.width < digit.height && ink({x:180,y:289,width:60,height:45}).some(v => v > 128),'周数字图应竖直且有可见字迹');
      // 独立解码包内 RLE 封面（次数 + BGRA），与首帧加 Lua 字图逐像素核对。
      const start = bytes.readUInt32LE(0x20), end = start+12+bytes.readUInt32LE(start+8);
      const cover = Buffer.alloc(336*480*4);
      let pos = 0;
      for (let p=start+20; p<end; p+=5) {
        const [n,b,g,r,a] = bytes.subarray(p,p+5);
        cover.fill(Buffer.from([r,g,b,a]),pos,pos+4*n); pos += 4*n;
      }
      ok('首帧叠加未旋转的周数字图可还原包内封面和编辑器预览', pos === cover.length &&
        cover.equals(Buffer.from(ctx.getImageData(0,0,336,480).data)) && ctx.canvas.toDataURL() === view.preview.toDataURL());
    }
  }
  pair.on = false; pair.parts[0].data = 'unused';
  ok('隐藏旋转组合时不读取图片或学期，所有帧、封面和资源与移除组合一致',
    Buffer.from(buildFace({...noTerm,design})).equals(Buffer.from(buildFace({...noTerm,design:{...design,decor:[]}}))));
}

// 实际打包提取的脚本供 test_lua_from_face.mjs 使用。
if (!fail) {
  fs.writeFileSync(path.join(root, 'out/_extracted_main.lua'), lua);
  fs.writeFileSync(path.join(root, 'out/_extracted_custom.lua'), customPack.lua);
  fs.writeFileSync(path.join(root, 'out/_extracted_motion.lua'), once.lua);
  fs.writeFileSync(path.join(root, 'out/_extracted_loop.lua'), loop.lua);
  fs.writeFileSync(path.join(root, 'out/_extracted_wall.lua'), wallPack.lua);
  fs.writeFileSync(path.join(root, 'out/_extracted_combo.lua'), comboPack.lua);
  fs.writeFileSync(path.join(root, 'out/kebiao-app.face'), face);
  console.log(`\n已写出 out/kebiao-app.face（${(face.length / 1024).toFixed(0)} KB）`);
}
console.log(`${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
