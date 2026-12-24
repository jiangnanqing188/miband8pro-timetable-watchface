// 把 .face 里的 main.lua 抠出来，在真 Lua VM（fengari）里跑一遍
//   node wf/jspack/test_lua_from_face.mjs
// 用 LVGL 桩核对包中脚本实际显示的图元、坐标与课卡，不代替实机验证。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const src = path.join(root, 'out/_extracted_main.lua');
if (!fs.existsSync(src)) {
  console.error('先跑 wf/jspack/test_app.mjs 生成 out/_extracted_main.lua');
  process.exit(1);
}
const mainLua = fs.readFileSync(src, 'utf8');

const L = lauxlib.luaL_newstate();
lualib.luaL_openlibs(L);

const PRELUDE = `
local ALL = {}
local function obj(props)
  local o = { props = {}, flags = {} }
  for k, v in pairs(props or {}) do o.props[k] = v end
  ALL[#ALL + 1] = o
  function o:set(q) for k, v in pairs(q) do self.props[k] = v end end
  function o:add_flag(f) self.flags[f] = true end
  function o:clear_flag(f) self.flags[f] = nil end
  function o:Image(p) return obj(p) end
  function o:pause() end
  function o:resume() end
  return o
end
package.loaded["lvgl"] = nil
package.preload["lvgl"] = function()
  return {
    HOR_RES = function() return 336 end,
    VER_RES = function() return 480 end,
    OPA = function(x) return x end,
    FLAG = { HIDDEN = 4, EVENT_BUBBLE = 2, SCROLLABLE = 1, CLICKABLE = 3 },
    Object = function(_, p) return obj(p) end,
    Image = function(_, p) return obj(p) end,
    Timer = function(p) local t = obj(p); t.cb = p.cb; return t end,
  }
end
package.preload["dataman"] = function() return { subscribe = function() end } end
SCRIPT_PATH = "lua/"
function VISIBLE()
  local out = {}
  for _, o in ipairs(ALL) do
    if not o.flags[4] and o.props.src then out[#out + 1] = (o.props.src:gsub("^lua/", "")) end
  end
  return table.concat(out, "|")
end
function ROW(y)
  local row = {}
  for _, o in ipairs(ALL) do
    local p = o.props
    if not o.flags[4] and p.src and p.y == y then row[#row + 1] = p end
  end
  return row
end
`;

function run(name, code) {
  if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) {
    console.error(`✗ ${name}: ` + to_jsstring(lua.lua_tostring(L, -1)));
    process.exit(1);
  }
}

run('prelude', PRELUDE);
run('main.lua(from face)', mainLua);

const HELPERS = String.raw`
local pass, fail = 0, 0
local function ok(n, cond, d)
  if cond then pass = pass + 1; print("OK\t" .. n) else
    fail = fail + 1; print("FAIL\t" .. n .. "\t" .. tostring(d)) end
end
local function CST(y, mo, d, h, mi)
  return WF.days_of(y, mo, d) * 86400 + h * 3600 + mi * 60 - 8 * 3600
end
local function single(file, x, y)
  local row = ROW(y)
  return #row == 1 and row[1].src == SCRIPT_PATH .. file and row[1].x == x
end
-- 用导出宽度表复算左边界，核对实际可见的每个图元（含重复数字和空格）。
local function glyphs(cx, y, keys)
  local row, widths, total = ROW(y), WF.D.W, 0
  if #row ~= #keys then return false end
  for _, k in ipairs(keys) do total = total + widths[k] end
  local x = math.floor(cx - total / 2)
  if x < 8 or x + total > 328 then return false end
  for i, k in ipairs(keys) do
    if row[i].src ~= SCRIPT_PATH .. k .. ".png" or row[i].x ~= x then return false end
    x = x + widths[k]
  end
  return true
end

`;
const TEST = String.raw`
local r = WF.render(CST(2026, 11, 3, 8, 30))
ok("包里的脚本能跑", type(r) == "table")
ok("学期起始正确（第9周）", r.week == 9, r.week)
ok("2026-11-03 是周二", r.wd == 2, r.wd)
ok("上午时段", r.phase == "morning", r.phase)
ok("上午有两节课", r.n == 2, r.n)
local layout = WF.D.LAYOUT
ok("背景位于底层原点", WF.D.BACKGROUND == true and single("bg.png", 0, 0) and
   VISIBLE():match("^bg%.png|"), VISIBLE())
ok("旧课表启用时钟、长日期、教学周与课卡", layout.clock_on == true and layout.date_on == true and
   layout.short_date == false and layout.week_on == true and layout.cards_on == true)
ok("时钟、日期、教学周的指定中心和顶边已写入", layout.clock_x == 129 and layout.clock_y == 42 and
   layout.date_x == 163 and layout.date_y == 145 and layout.week_x == 231 and layout.week_y == 12)
ok("时钟 08:30 的 5 个图元依次定位", glyphs(129, 42, {"t0","t8","tc","t3","t0"}), VISIBLE())
ok("教学周使用独立图元和坐标", glyphs(231, 12, {"di","u9","uwk"}), VISIBLE())
ok("两张课卡在指定位置，只有在读课程高亮", single("c1h.png", 10, 190) and single("c5.png", 10, 332), VISIBLE())

WF.render(CST(2026, 12, 28, 14, 30))
ok("24px 最宽长日期的 15 个图元完整且不越界", glyphs(163, 145,
   {"d2","d0","d2","d6","y","d1","d2","mo","d2","d8","dd","wk","w1","sp","p_afternoon"}), VISIBLE())
ok("两位数教学周重新居中", glyphs(231, 12, {"di","u1","u7","uwk"}), VISIBLE())
WF.render(CST(2026, 9, 7, 19, 0))
ok("月日变回一位数后不残留旧图元", glyphs(163, 145,
   {"d2","d0","d2","d6","y","d9","mo","d7","dd","wk","w1","sp","p_evening"}), VISIBLE())

-- 不连续的周次（第 9,12,14-15 周那门课在周四第4节）
local thu9  = WF.render(CST(2026, 11, 5, 16, 30))
ok("第9周周四下午有课", thu9.n == 1 and single("c3h.png", 10, 190), VISIBLE())
local thu10 = WF.render(CST(2026, 11, 12, 16, 30))
ok("第10周周四下午没课（那门课只在 9,12,14-15 周）", thu10.n == 0 and
   single("empty_afternoon.png", 10, 190) and #ROW(332) == 0, VISIBLE())

-- 第 18 周应该全空（1-17 周的课都结课了）
local w18 = WF.render(CST(2027, 1, 5, 8, 30))
ok("第18周没课", w18.n == 0, w18.n)

`;
const SUMMARY = String.raw`
print("SUMMARY\t" .. pass .. "\t" .. fail)
assert(fail == 0, fail .. " 项包内 Lua 断言失败")
`;
run('tests', HELPERS + TEST + SUMMARY);

// 使用全新的 LVGL 桩对象，逐个检查四个自制组件从周日切到周一的图元及坐标。
run('prelude', PRELUDE);
run('custom face', fs.readFileSync(path.join(root, 'out/_extracted_custom.lua'), 'utf8'));
run('custom tests', HELPERS + String.raw`
WF.render(CST(2026, 11, 8, 23, 59))
ok("主时钟可用 12 小时制，数据卡仍是 24 小时制", glyphs(168, 20, {"t1","t1","tc","t5","t9"}) and
   glyphs(168, 124, {"b1_2","b1_3","b1_s","b1_5","b1_9"}), VISIBLE())
ok("周日晚显示第九周", glyphs(168, 304, {"b3_7"}) and glyphs(168, 394, {"b4_9"}), VISIBLE())
WF.render(CST(2026, 11, 9, 0, 0))
ok("午夜刷新主时钟和自制时间", glyphs(168, 20, {"t1","t2","tc","t0","t0"}) and
   glyphs(168, 124, {"b1_0","b1_0","b1_s","b1_0","b1_0"}), VISIBLE())
ok("自制日期使用新日期和前导零", glyphs(168, 214, {"b2_1","b2_1","b2_s","b2_0","b2_9"}), VISIBLE())
ok("周一切换到第十周，两个数字居中", glyphs(168, 304, {"b3_1"}) and glyphs(168, 394, {"b4_1","b4_0"}), VISIBLE())
WF.render(CST(2026, 8, 1, 12, 1))
ok("开学前不伪造第一周", glyphs(168, 394, {"b4_s","b4_s"}), VISIBLE())
` + SUMMARY);
