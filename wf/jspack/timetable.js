/**
 * timetable.js —— 课表核心逻辑（纯函数，浏览器和 node 通用）
 * ==========================================================
 * 负责：周次解析、开学日期推算第几周、生成 data.lua / main.lua 文本。
 * 不碰 DOM、不碰 canvas，所以能被 node 单测覆盖。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Timetable = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const WEEK_CN = '一二三四五六日';

  /** '1-16' / '1,3,5' / [1,2] → [1,2,...] */
  function parseWeeks(v) {
    if (Array.isArray(v)) {
      if (!v.length || v.length > 99 || !v.every(n => Number.isInteger(n) && n >= 1 && n <= 99)) {
        throw new Error('周次列表应由 1–99 的整数构成');
      }
      return [...new Set(v)].sort((a, b) => a - b);
    }
    if (v != null && typeof v !== 'string') throw new Error('周次应填写区间或数字列表');
    if (v && v.length > 300) throw new Error('周次过长，请使用区间表示');
    const out = new Set();
    const parts = String(v == null || v === '' ? '1-16' : v).replace(/，/g, ',').split(',');
    for (const part of parts) {
      const m = part.trim().match(/^(\d{1,2})(?:\s*[-~至]\s*(\d{1,2}))?$/);
      if (!m || !+m[1] || (m[2] && !+m[2])) throw new Error('周次应在 1–99 之间，例如 1-16 或 1,3,5');
      const a = +m[1], b = +(m[2] || m[1]);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
    }
    return [...out].sort((a, b) => a - b);
  }

  /** [1,2,3,5] → '1-3,5' */
  function compactWeeks(nums) {
    const a = [...new Set(nums)].sort((x, y) => x - y);
    if (!a.length) return '1-16';
    const segs = [];
    let s = a[0], p = a[0];
    for (const n of a.slice(1)) {
      if (n === p + 1) { p = n; continue; }
      segs.push([s, p]); s = p = n;
    }
    segs.push([s, p]);
    return segs.map(([x, y]) => (y > x ? x + '-' + y : String(x))).join(',');
  }

  /** 本地日期字符串 'YYYY-MM-DD' → Date（当天 00:00 本地） */
  function parseDate(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return new Date();
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  /** 开学日期所在周的周一（周一为一周开始） */
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const shift = (d.getDay() + 6) % 7;        // 周一=0
    d.setDate(d.getDate() - shift);
    return d;
  }

  /** 两个本地日期相差多少"日历天"（走 UTC 运算，避开夏令时导致的 ±1 小时偏移） */
  function daysBetween(a, b) {
    const u = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((u(b) - u(a)) / DAY);
  }

  /** 第几周：开学那周算第 1 周 */
  function weekOf(semesterStart, date) {
    const m0 = mondayOf(parseDate(semesterStart));
    const m1 = mondayOf(date || new Date());
    return Math.floor(daysBetween(m0, m1) / 7) + 1;
  }

  /** 第 week 周、星期 wd 的日期（按日历天加，不受夏令时影响） */
  function dateOfWeek(semesterStart, week, wd) {
    const m0 = mondayOf(parseDate(semesterStart));
    const add = (week - 1) * 7 + (wd - 1);
    return new Date(m0.getFullYear(), m0.getMonth(), m0.getDate() + add);
  }

  /** 'HH:MM' → 分钟 */
  function minutes(hhmm) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return h * 60 + (m || 0);
  }

  /** 某个开课时间属于哪个时段 */
  function phaseOf(min) {
    if (min < 12 * 60) return 'morning';
    if (min < 18 * 60) return 'afternoon';
    return 'evening';
  }

  /** 课程 → 上课时间/下课时间（按 periods 表） */
  function courseTime(course, periods) {
    const p0 = Math.min(...course.periods), p1 = Math.max(...course.periods);
    const first = periods.find(p => p.no === p0), last = periods.find(p => p.no === p1);
    if (!first || !last) throw new Error(`「${course.name}」的节次不在作息表内`);
    return { start: first.start, end: last.end, p0, p1 };
  }

  function removePeriod(cfg, index) {
    if (cfg.periods.length <= 1) throw new Error('至少保留一节作息时间');
    const no = cfg.periods[index].no;
    const used = cfg.courses.find(c => c.periods.includes(no));
    if (used) throw new Error(`「${used.name}」正在使用第 ${no} 节，请先修改课程节次`);
    cfg.periods.splice(index, 1);
    cfg.periods.forEach(p => { if (p.no > no) p.no--; });
    for (const c of cfg.courses) c.periods = c.periods.map(n => n > no ? n - 1 : n);
  }

  function validateStart(start) {
    const d = parseDate(start);
    if (typeof start !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(start) ||
        d.getMonth() + 1 !== +start.slice(5, 7) || d.getDate() !== +start.slice(8)) throw new Error('请填写正确的开学日期');
  }

  function validate(cfg) {
    validateStart(cfg.semesterStart);
    if (!Array.isArray(cfg.periods) || !cfg.periods.length || cfg.periods.length > 48 ||
        !Array.isArray(cfg.courses) || cfg.courses.length > 200) throw new Error('课表格式不对，最多支持 48 节作息、200 门课程');
    const time = t => typeof t === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
    cfg.periods.forEach((p, i) => {
      if (!p || p.no !== i + 1 || !time(p.start) || !time(p.end) || p.start >= p.end ||
          (i && p.start < cfg.periods[i - 1].end)) throw new Error(`请检查第 ${i+1} 节的时间，作息须按先后排列且不能重叠`);
    });
    cfg.courses.forEach((c, i) => {
      if (!c || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 120 ||
          (c.room != null && (typeof c.room !== 'string' || c.room.length > 80)) ||
          (c.teacher != null && typeof c.teacher !== 'string') ||
          !Number.isInteger(c.weekday) || c.weekday < 1 || c.weekday > 7 ||
          !Array.isArray(c.periods) || !c.periods.length || c.periods.length > cfg.periods.length ||
          !c.periods.every((n,j) => Number.isInteger(n) && n >= 1 && n <= cfg.periods.length && (!j || n === c.periods[j-1]+1))) {
        throw new Error(`请检查第 ${i+1} 门课的名称、教室、星期和节次`);
      }
      try { parseWeeks(c.weeks); } catch (e) { throw new Error(`「${c.name}」${e.message}`); }
    });
  }

  /** 'HH:MM' + n 分钟 */
  function addMinutes(hhmm, n) {
    const t = minutes(hhmm) + n;
    const h = Math.floor((t % 1440) / 60), m = t % 60;
    const pad = (x) => String(x).padStart(2, '0');
    return pad(h) + ':' + pad(m);
  }

  /** 这一周这一天要上的课（按开始时间排） */
  function lessonsOf(cfg, weekday, week) {
    const out = [];
    (cfg.courses || []).forEach((c, idx) => {
      if (Number(c.weekday) !== Number(weekday)) return;
      const weeks = parseWeeks(c.weeks);
      if (weeks.indexOf(week) < 0) return;
      const t = courseTime(c, cfg.periods);
      out.push(Object.assign({}, c, { idx,
        start: t.start, end: t.end, p0: t.p0, p1: t.p1,
        from: minutes(t.start), to: minutes(t.end),
        phase: phaseOf(minutes(t.start)),
      }));
    });
    out.sort((a, b) => a.from - b.from);
    return out;
  }

  // 与 main.lua 一致：跨时段的在读课程仍显示；有三节以上时滚动到当前或接下来的课。
  function visibleLessons(lessons, now) {
    const list = lessons.filter(c => c.phase === phaseOf(now) || (c.from <= now && now < c.to));
    while (list.length > 2 && list[0].to <= now) list.shift();
    return list.slice(0, 2);
  }

  /** 课程配色（同名的用同一个颜色） */
  const PALETTE = ['#5B8CFF', '#4ED0A6', '#FF9F5B', '#C77DFF', '#FF6B81', '#FFD166', '#4FC3F7', '#A3E635'];

  function colorMap(courses) {
    const byName = {}, map = {};
    let i = 0;
    (courses || []).forEach((c, idx) => {
      const key = c.name + '|' + (c.teacher || '');
      if (!(key in byName)) { byName[key] = PALETTE[i % PALETTE.length]; i++; }
      map[idx] = byName[key];
    });
    return map;
  }

  function hasExactFields(value, fields) {
    const keys = typeof value === 'object' && !Array.isArray(value) ? Reflect.ownKeys(value) : [];
    return keys.length === fields.length && fields.every(k => keys.includes(k));
  }

  /** 生成 data.lua：坐标、动态背景、动图、图元宽度、课程表 */
  function buildDataLua(o) {
    const L = o.layout;
    const lines = [];
    lines.push('-- 由手机 App 生成，不要手改');
    lines.push('local M = {}');
    lines.push(`M.SEMESTER_MONDAY = { y = ${o.monday.y}, m = ${o.monday.m}, d = ${o.monday.d} }`);
    lines.push(`M.LAYOUT = { clock_y = ${L.clockY}, date_y = ${L.dateY}, card1_y = ${L.card1Y}, ` +
               `card2_y = ${L.card2Y}, card_x = ${L.cardX}, card_w = ${L.cardW}, card_h = ${L.cardH} }`);
    if (L.clockX != null) {
      lines.push(`M.LAYOUT.clock_x = ${L.clockX}; M.LAYOUT.date_x = ${L.dateX}`);
      lines.push(`M.LAYOUT.week_x = ${L.weekX}; M.LAYOUT.week_y = ${L.weekY}`);
      lines.push(`M.LAYOUT.clock_on = ${L.clockOn}; M.LAYOUT.date_on = ${L.dateOn}`);
      lines.push(`M.LAYOUT.week_on = ${L.weekOn}; M.LAYOUT.cards_on = ${L.cardsOn}`);
      lines.push(`M.LAYOUT.short_date = ${L.shortDate}`);
      lines.push(`M.LAYOUT.twelve = ${!!L.twelve}`);
      lines.push('M.BACKGROUND = true');
    }
    const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
    const wall = o.wall;
    if (wall != null) {
      if (!hasExactFields(wall, ['count', 'period', 'loop'])) {
        throw new Error('动态背景配置只能包含 count、period、loop 三个字段');
      }
      const { count, period, loop } = wall;
      if (!integer(count, 2, 6) || !integer(period, 200, 500) || typeof loop !== 'boolean') {
        throw new Error('动态背景的帧数、帧间隔或循环设置无效');
      }
      lines.push(`M.WALL = { count=${count}, period=${period}, loop=${loop} }`);
    }
    const motion = o.motion;
    if (motion != null) {
      if (!hasExactFields(motion, ['x', 'y', 'count', 'period', 'loop'])) {
        throw new Error('动图配置只能包含 x、y、count、period、loop 五个字段');
      }
      const { x, y, count, period, loop } = motion;
      if (!integer(x, 0, 335) || !integer(y, 0, 479) || !integer(count, 2, 16) ||
          !integer(period, 100, 500) || typeof loop !== 'boolean') {
        throw new Error('动图的坐标、帧数、帧间隔或循环设置无效');
      }
      lines.push(`M.MOTION = { x=${x}, y=${y}, count=${count}, period=${period}, loop=${loop} }`);
    }
    if (o.badges?.length) {
      lines.push('M.BADGES = {');
      for (const b of o.badges) {
        if (!['clock','date','week','weekday'].includes(b.source)) throw new Error('不支持的数据源');
        lines.push(`  { source="${b.source}", x=${b.x}, y=${b.y} },`);
      }
      lines.push('}');
    }
    lines.push('M.W = {');
    Object.keys(o.widths).sort().forEach((k) => {
      lines.push(`  ["${k}"] = ${Math.round(o.widths[k])},`);
    });
    lines.push('}');
    lines.push('M.COURSES = {');
    (o.courses || []).forEach((c) => {
      lines.push(`  { day=${c.weekday}, from=${c.from}, to=${c.to}, ` +
                 `normal="${c.normal}", hi="${c.hi}", weeks={${parseWeeks(c.weeks).join(',')}}, ` +
                 `name="${String(c.name).replace(/[\x00-\x1f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" },`);
    });
    lines.push('}');
    lines.push('return M');
    return lines.join('\n') + '\n';
  }

  /** 把 data.lua 内联进 main.lua，手环上只留一个文件 */
  function buildMainLua(dataLua, logicLua) {
    return '-- 由手机 App 组装：数据内联 + 表盘逻辑\n' +
           'local DATA_INLINE = (function()\n' + dataLua + 'end)()\n\n' + logicLua;
  }

  return {
    DAY, WEEK_CN, PALETTE,
    parseWeeks, compactWeeks, parseDate, mondayOf, weekOf, dateOfWeek,
    minutes, phaseOf, courseTime, lessonsOf, visibleLessons, colorMap, addMinutes, validateStart, validate, removePeriod,
    buildDataLua, buildMainLua,
  };
});
