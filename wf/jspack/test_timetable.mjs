// 课表核心逻辑测试（node wf/jspack/test_timetable.mjs）
import { createRequire } from 'module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const T = require('./timetable.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); }
};

console.log('周次解析');
ok('"1-16" 16 周', T.parseWeeks('1-16').length === 16);
ok('"1,3,5" 单周', JSON.stringify(T.parseWeeks('1,3,5')) === '[1,3,5]');
ok('"9,12,14-15" 不连续', JSON.stringify(T.parseWeeks('9,12,14-15')) === '[9,12,14,15]');
ok('中文逗号', T.parseWeeks('1-2，5').length === 3);
ok('空值兜底 16 周', T.parseWeeks('').length === 16);
ok('旧备份的周次数组去重排序，保留第 99 周', T.parseWeeks([99, 1, 1]).join() === '1,99');
for (const bad of ['0', '1-0', '100', '1-100', '1,,3', '1-3,abc', '2-3-4', true, {}, [], [[1]], [1, 100], ['1-16']]) {
  assert.throws(() => T.parseWeeks(bad), /周次/, `应拒绝非法周次 ${bad}`);
}
ok('压缩 "1-3,5"', T.compactWeeks([1, 2, 3, 5]) === '1-3,5');
ok('压缩 单周', T.compactWeeks([1, 3, 5]) === '1,3,5');

console.log('开学日期 → 第几周');
ok('开学当天 = 第 1 周', T.weekOf('2026-09-07', new Date(2026, 8, 7)) === 1);
ok('开学那周周日仍第 1 周', T.weekOf('2026-09-07', new Date(2026, 8, 13)) === 1);
ok('第二周周一 = 第 2 周', T.weekOf('2026-09-07', new Date(2026, 8, 14)) === 2);
ok('2026-11-03 = 第 9 周', T.weekOf('2026-09-07', new Date(2026, 10, 3)) === 9);
ok('开学日期是周三也能对齐到周一', T.weekOf('2026-09-09', new Date(2026, 8, 7)) === 1);
ok('学期开始前是第 0 周或负', T.weekOf('2026-09-07', new Date(2026, 7, 31)) <= 0);

console.log('周次 → 具体日期');
{
  const d = T.dateOfWeek('2026-09-07', 9, 2);   // 第 9 周周二
  ok('第9周周二是 11-03', d.getMonth() === 10 && d.getDate() === 3,
     [d.getMonth() + 1, d.getDate()]);
  const d2 = T.dateOfWeek('2026-09-07', 1, 1);
  ok('第1周周一是 09-07', d2.getMonth() === 8 && d2.getDate() === 7);
}

console.log('时段与课堂筛选');
{
  ok('08:00 上午', T.phaseOf(T.minutes('08:00')) === 'morning');
  ok('11:59 上午', T.phaseOf(T.minutes('11:59')) === 'morning');
  ok('12:00 下午', T.phaseOf(T.minutes('12:00')) === 'afternoon');
  ok('18:00 晚上', T.phaseOf(T.minutes('18:00')) === 'evening');
  ok('00:01 上午（凌晨也算上午）', T.phaseOf(T.minutes('00:01')) === 'morning');

  const cfg = {
    periods: [
      { no: 1, start: '08:00', end: '09:35' },
      { no: 2, start: '10:05', end: '11:40' },
      { no: 5, start: '19:00', end: '20:35' },
    ],
    courses: [
      { name: 'A', weekday: 2, periods: [1], weeks: '1-15' },
      { name: 'B', weekday: 2, periods: [2], weeks: '1-13' },
      { name: 'C', weekday: 2, periods: [5], weeks: '7-8' },
      { name: 'D', weekday: 3, periods: [1], weeks: '1-15' },
    ],
  };
  ok('第9周周二 2 门', T.lessonsOf(cfg, 2, 9).length === 2);
  ok('第8周周二 3 门（7-8 周那门开了）', T.lessonsOf(cfg, 2, 8).length === 3);
  ok('第9周周三 1 门', T.lessonsOf(cfg, 3, 9).length === 1);
  ok('第16周周二 0 门（都结课了）', T.lessonsOf(cfg, 2, 16).length === 0);
  const ls = T.lessonsOf(cfg, 2, 8);
  ok('按时间排序', ls[0].from <= ls[1].from && ls[1].from <= ls[2].from);
  ok('带出上课时间', ls[0].start === '08:00' && ls[0].end === '09:35');
  ok('带出时段', ls[2].phase === 'evening');
}

console.log('删除节次与配置校验');
{
  const cfg = {
    semesterStart: '2026-09-07',
    periods: [
      { no: 1, start: '08:00', end: '08:45' },
      { no: 2, start: '09:00', end: '09:45' },
      { no: 3, start: '10:00', end: '10:45' },
      { no: 4, start: '11:00', end: '11:45' },
    ],
    courses: [
      { name: '早课', weekday: 1, periods: [1], weeks: '1-16' },
      { name: '连堂', weekday: 1, periods: [3, 4], weeks: '2,4' },
    ],
  };
  const before = JSON.stringify(cfg);
  assert.throws(() => T.removePeriod(cfg, 3), /连堂/, '不可删除连堂课使用的末节');
  ok('拒绝删除时不改动原配置', JSON.stringify(cfg) === before);
  T.removePeriod(cfg, 1);
  T.validate(cfg);
  ok('删除空闲第 2 节后作息连续编号', cfg.periods.map(p => p.no).join() === '1,2,3');
  ok('前面的课不动，后面的连堂课整体前移一节',
     cfg.courses[0].periods.join() === '1' && cfg.courses[1].periods.join() === '2,3');
  const t = T.courseTime(cfg.courses[1], cfg.periods);
  ok('重编号不改变实际起止时间', t.start === '10:00' && t.end === '11:45', t);
  assert.throws(() => T.removePeriod({ periods: cfg.periods.slice(0, 1), courses: [] }, 0), /至少保留/);
  const invalid = { ...cfg.courses[1], weeks: '2,100' };
  assert.throws(() => T.validate({ ...cfg, courses: [invalid] }), /连堂.*周次/);
  assert.throws(() => T.validate({ ...cfg, courses: [{ ...cfg.courses[1], periods: [1, 3] }] }), /节次/);
}

console.log('两张课卡：第三节与跨时段');
{
  const cfg = {
    semesterStart: '2026-09-07',
    periods: [
      { no: 1, start: '08:00', end: '08:45' },
      { no: 2, start: '09:00', end: '09:45' },
      { no: 3, start: '11:30', end: '12:30' },
      { no: 4, start: '17:30', end: '18:30' },
    ],
    courses: [3, 1, 4, 2].map(no => ({ name: `课${no}`, weekday: 3, periods: [no], weeks: '9' })),
  };
  T.validate(cfg);
  const lessons = T.lessonsOf(cfg, 3, 9);
  for (const [time, expected] of [
    ['08:44', '课1,课2'], ['08:45', '课2,课3'], ['11:30', '课2,课3'],
    ['12:00', '课3,课4'], ['12:30', '课4'], ['18:00', '课4'], ['18:30', ''],
  ]) {
    const names = T.visibleLessons(lessons, T.minutes(time)).map(c => c.name).join();
    ok(`${time} 显示 ${expected || '无课'}`, names === expected, names);
  }
}

console.log('data.lua / main.lua 生成');
{
  const input = {
    monday: { y: 2026, m: 9, d: 7 },
    layout: { clockY: 34, dateY: 126, card1Y: 186, card2Y: 328, cardX: 18, cardW: 300, cardH: 132 },
    widths: { t0: 49, d0: 11, tc: 23 },
    courses: [{ weekday: 2, from: 480, to: 575, normal: 'c0.png', hi: 'c0h.png', weeks: '9,12', name: '测试"课' }],
  };
  const dataLua = T.buildDataLua(input);
  ok('含 SEMESTER_MONDAY', dataLua.includes('M.SEMESTER_MONDAY = { y = 2026, m = 9, d = 7 }'));
  ok('含 LAYOUT', dataLua.includes('card_h = 132'));
  ok('含图元宽度', dataLua.includes('["t0"] = 49'));
  ok('含课程', dataLua.includes('day=2, from=480, to=575'));
  ok('周次展开成表', dataLua.includes('weeks={9,12}'));
  ok('引号转义', dataLua.includes('测试\\"课'));
  ok('以 return M 结尾', dataLua.trim().endsWith('return M'));

  const withMotion = motion => T.buildDataLua({ ...input, motion });
  const min = { x: 0, y: 0, count: 2, period: 100, loop: false };
  const max = { x: 335, y: 479, count: 16, period: 500, loop: true };
  ok('静态表盘不写动图配置', !dataLua.includes('M.MOTION') && withMotion(null) === dataLua);
  ok('动图左上角、帧数、周期下限与单次播放', withMotion(min).includes(
    'M.MOTION = { x=0, y=0, count=2, period=100, loop=false }'));
  ok('动图坐标、帧数、周期上限与循环播放', withMotion(max).includes(
    'M.MOTION = { x=335, y=479, count=16, period=500, loop=true }'));
  for (const bad of [false, [], {}, { ...min, src: 'other.png' }, { ...min, loop: 'false' }, { ...min, loop: 0 }]) {
    assert.throws(() => withMotion(bad), /动图/);
  }
  for (const key of ['x', 'y', 'count', 'period']) {
    for (const value of [min[key] - 1, max[key] + 1, min[key] + 0.5, String(min[key]), NaN, '0 }; return M --']) {
      assert.throws(() => withMotion({ ...min, [key]: value }), /动图/, `应拒绝动图 ${key}=${value}`);
    }
  }

  const withWall = wall => T.buildDataLua({ ...input, wall });
  const wallMin = { count: 2, period: 200, loop: false };
  const wallMax = { count: 6, period: 500, loop: true };
  ok('静态背景和仅局部动图不写 WALL', !dataLua.includes('M.WALL') && withWall(null) === dataLua &&
     !withMotion(min).includes('M.WALL'));
  ok('动态背景帧数、周期下限与单次播放', withWall(wallMin).includes(
    'M.WALL = { count=2, period=200, loop=false }'));
  const combo = T.buildDataLua({ ...input, wall: wallMax, motion: { ...min, period: 500 } });
  ok('动态背景上限与同周期局部动图分别写入', combo.includes('M.WALL = { count=6, period=500, loop=true }') &&
     combo.includes('M.MOTION = { x=0, y=0, count=2, period=500, loop=false }'));
  for (const bad of [false, [], {}, { count: 3, period: 250 }, { ...wallMin, x: 0 },
    { ...wallMin, src: 'other.png' }, { ...wallMin, [Symbol()]: 1 }, Object.create(wallMin),
    { ...wallMin, loop: 'false' }, { ...wallMin, loop: 0 }]) {
    assert.throws(() => withWall(bad), /背景/);
  }
  for (const key of ['count', 'period']) {
    for (const value of [wallMin[key] - 1, wallMax[key] + 1, wallMin[key] + 0.5, String(wallMin[key]), NaN, '0 }; return M --']) {
      assert.throws(() => withWall({ ...wallMin, [key]: value }), /背景/, `应拒绝动态背景 ${key}=${value}`);
    }
  }

  const mainLua = T.buildMainLua(dataLua, 'local x = 1');
  ok('内联成 DATA_INLINE', mainLua.includes('local DATA_INLINE = (function()'));
  ok('逻辑追加在后', mainLua.trim().endsWith('local x = 1'));
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
