// 把编辑器、打包器和手环脚本内联进 app-template.html，
// 产出单文件 out/kebiao-app.html（离线可用，直接发到手机就能开）
//   node wf/jspack/bundle.mjs
import fs from 'fs';
import { createHash } from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wf = path.resolve(here, '..');
const root = path.resolve(wf, '..');

const read = (p) => fs.readFileSync(p, 'utf8');

let html = read(path.join(here, 'app-template.html'));
for (const name of ['facepack', 'timetable', 'backgrounds', 'badge', 'motion', 'designer', 'fonts', 'editor', 'group-scale', 'projects', 'library', 'parts', 'paint']) {
  const marker = `/*__${name.toUpperCase()}__*/`;
  if (!html.includes(marker)) throw new Error(`模板缺少 ${marker}`);
  html = html.replace(marker, () => read(path.join(here, name + '.js')));
}
// 与电脑端相同，main.lua 优先读 DATA_INLINE，不用正则裁剪源码。
const logic = read(path.join(wf, 'app/lua/main.lua'));
html = html.replace('__LUA_LOGIC__', () => JSON.stringify(logic));

// 离线 HTML 和 Android WebView 只允许本次构建的内联脚本。
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) =>
  "'sha256-" + createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('base64') + "'");
html = html.replace('__INLINE_SCRIPTS__', hashes.join(' '));

const out = path.join(root, 'out', 'kebiao-app.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`✓ ${path.relative(root, out)}  ${kb(Buffer.byteLength(html))}`);
console.log(`   单文件、无外部依赖，手机浏览器直接打开即可`);
