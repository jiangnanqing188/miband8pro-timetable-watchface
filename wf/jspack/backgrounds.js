// 全部在本机绘制；缩略图、编辑器和导出的背景使用相同的 336 × 480 画布。
const PRESETS = {
  dusk: '暮色山湖', moon: '月下星海', mist: '青山薄雾',
  silk: '紫罗兰', flame: '琥珀流光', black: '纯黑',
};
const WALL_PRESETS = { snowfall: '暮雪山湖', starfall: '流星夜' };
const scenes = new Map();
function sceneRandom(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}
function scene(id) {
  if (scenes.has(id)) return scenes.get(id);
  const c = canvas(W, H), x = ctxOf(c), rand = sceneRandom(248);
  function gradient(y, h, colors) {
    const g = x.createLinearGradient(0, y, 0, y + h);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    x.fillStyle = g; x.fillRect(0, y, W, h);
  }
  function disc(cx, cy, r, color) {
    x.fillStyle = color; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  }
  function glow(cx, cy, r, color) {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, color); g.addColorStop(1, color + '00');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  function stars(count, height) {
    for (let i = 0; i < count; i++) {
      const a = rand() * W, b = rand() * height;
      x.globalAlpha = rand() * .75 + .1;
      disc(a, b, .25 + rand() * .75, '#fff');
      if (i % 47 === 0) {
        x.fillRect(a - 2.5, b, 5, .65); x.fillRect(a, b - 2.5, .65, 5);
      }
    }
    x.globalAlpha = 1;
  }
  // 逐层插值山脊，加小尺度起伏和沿坡生长的松林。
  function ridge(points, color, bottom = H, trees = 0) {
    const heights = [];
    let jitter = 0;
    for (let a = 0; a <= W; a++) {
      const t = a / W * (points.length - 1), i = Math.floor(t);
      jitter = jitter * .88 + (rand() - .5) * 3;
      heights.push(points[i] + ((points[i + 1] || points[i]) - points[i]) * (t - i) + jitter);
    }
    x.fillStyle = color;
    x.beginPath(); x.moveTo(0, bottom);
    heights.forEach((h, a) => x.lineTo(a, h));
    x.lineTo(W, bottom); x.closePath(); x.fill();
    if (trees) for (let a = 0; a < W; a += 2) {
      const h = heights[a], s = (.08 + rand() ** 2) * trees;
      x.fillRect(a, h - s, 1, s + 2);
      for (let j = 0; j < 5; j++) {
        const y = h - s * (1 - .16 * j), w = s * (.04 + .025 * j);
        x.beginPath(); x.moveTo(a, y); x.lineTo(a + w, y + s * .32);
        x.lineTo(a - w, y + s * .32); x.fill();
      }
    }
  }
  if (id === 'dusk') {
    gradient(0, 352, ['#141b45','#363a78','#945b92','#fc8b75','#ffdc93']);
    stars(105, 193);
    glow(209, 282, 132, '#ffac5d'); disc(209, 279, 34, '#ffecb6');
    for (let i = 0; i < 40; i++) {
      const a = rand() * W, b = 215 + rand() * 90;
      x.fillStyle = '#ffd6ad35'; x.fillRect(a, b, rand() * 66, rand() * 1.7);
    }
    ridge([265,280,270,292,300,283,304,312,288,270,275,249,259], '#a65571', 349);
    ridge([239,256,284,288,308,314,329,308,305,280,260], '#653c68', 349);
    ridge([280,297,311,333,340,336,324,326,298,284], '#39305a', 349, 8);
    gradient(348, 132, ['#f29685','#915284','#383669','#141e42']);
    for (let i = 0; i < 500; i++) {
      const d = rand(), reflection = i % 2;
      x.fillStyle = reflection ? `rgba(255,217,148,${(1-d)*rand()})` : '#24184f38';
      x.fillRect(reflection ? 207 + (rand() - .5) * (d * 100 + 34) : rand() * W,
        348 + d * 132, rand() * 16, .7 + rand());
    }
    ridge([311,325,347,357,362,381,395,420,450,482], '#221f43', 485, 16);
    ridge([398,402,395,414,430,415,399,381,378,358,350,321], '#131731', 485, 23);
    ridge([354,390,408,427,439,457,446,447,424,382], '#090f24', 485, 46);
  } else if (id === 'moon') {
    gradient(0, H, ['#070d2a','#111d4c','#285aa0','#89caff','#132d6c']);
    glow(114, 243, 145, '#517dcc'); stars(380, 348);
    glow(112, 244, 78, '#bee2fb'); disc(112, 244, 31, '#ebfaff');
    for (let i = 0; i < 3; i++) {
      const a = [177,246,124][i], b = [184,205,49][i];
      const g = x.createLinearGradient(a, b, a + 68, b - 43);
      g.addColorStop(0, '#fff'); g.addColorStop(1, 'transparent');
      x.strokeStyle = g; x.beginPath(); x.moveTo(a, b); x.lineTo(a + 68, b - 43); x.stroke();
    }
    ridge([323,347,334,355,316,281,319,303,327], '#365994');
    ridge([375,329,363,369,385,360,364,337], '#203c75', H, 9);
    ridge([370,401,410,401,399,387,353,331], '#112559', H, 21);
    ridge([392,424,431,448,457,453,431,395], '#070f2e', H, 64);
  } else if (id === 'mist') {
    gradient(0, H, ['#09282f','#226269','#acd4bc','#ffeecc','#458c89']);
    glow(242, 228, 83, '#fffcd2'); disc(242, 228, 23, '#fffde1');
    ridge([291,252,235,274,254,292,301,263,289,270], '#589695');
    ridge([252,290,301,325,275,296,314,282], '#306f73', H, 7);
    gradient(258, 90, ['#bee5ce00','#c9e2c9']);
    ridge([293,328,345,375,339,354,318,276], '#246166', H, 12);
    gradient(324, 120, ['#bae4cf00','#8dc4ad']);
    ridge([308,341,375,394,423,414,383,356,334], '#12424b', H, 28);
    ridge([381,405,442,453,459,427,402,383], '#092d37', H, 59);
    for (const [a, b] of [[91,207],[114,192],[132,202],[71,192]]) {
      x.strokeStyle = '#163948'; x.lineWidth = 1.6;
      x.beginPath(); x.moveTo(a-6,b-3); x.quadraticCurveTo(a,b-2,a,b+2);
      x.quadraticCurveTo(a+2,b-2,a+7,b-2); x.stroke();
    }
  } else if (id === 'silk' || id === 'flame') {
    const purple = id === 'silk';
    gradient(0, H, purple ? ['#13082e','#382269','#09041c'] : ['#1b0f18','#4b1515','#100914']);
    x.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 300; i++) {
      const t = i / 300, u = Math.sin(t * Math.PI * 2);
      const g = x.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, purple ? '#5745fe' : '#bb1130');
      g.addColorStop(.55, purple ? '#d680ff' : '#ff6b17');
      g.addColorStop(1, purple ? '#555bff' : '#ffc468');
      x.globalAlpha = .04 + .08 * (1 - t);
      x.strokeStyle = g; x.lineWidth = 1.2;
      x.beginPath();
      if (purple) {
        x.moveTo(-5, 340 + 93*u); x.bezierCurveTo(152, 30 + 435*t, 177, 601 - 200*t, 353, 204 - 122*u);
      } else {
        x.moveTo(40 + u*130, 509); x.bezierCurveTo(465, 292 - 142*t, 35 + 208*t, 327 - 230*t, 368, 49 + u*117);
      }
      x.stroke();
    }
  } else {
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  }
  scenes.set(id, c);
  return c;
}

function icyHalo(x, r) {
  const g = x.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, '#e0f8ff'); g.addColorStop(.25, '#99deff70'); g.addColorStop(1, '#78bdff00');
  x.fillStyle = g; x.fillRect(-r, -r, 2*r, 2*r);
}

function drawSnowfall(x, frame) {
  // 近处的冰晶随风旋转，远处的小雪点用固定种子布置，换帧只改变下落进度。
  const crystals = [[27,104,5],[297,219,7],[116,204,4],[54,304,5],[263,339,4],[102,413,7],[289,432,5]];
  const rand = sceneRandom(82719);
  for (let i = 0; i < 110; i++) {
    const [a, b, r] = crystals[i] || [rand()*W, rand()*H, .7 + rand()*1.2];
    if (a > 35 && a < W-35 && b < 193) continue; // 给默认时间、日期留白
    // 每条轨迹前后两片雪的亮度互补，跨过第六帧时继续向下，不倒放也不跳回。
    const t = (frame + i) % 6 / 6;
    for (const u of [t-1, t]) {
      if (u === -1) continue;
      x.save();
      x.translate(a - u*(4+r) + r*Math.sin(i + u*Math.PI), b + u*(12 + 5*r));
      x.globalAlpha = (.5 + .5*Math.cos(Math.PI*u)) * Math.min(.86, .42*r);
      if (!crystals[i]) {
        x.fillStyle = '#f4faff'; x.beginPath(); x.arc(0, 0, r, 0, 2*Math.PI); x.fill();
      } else {
        icyHalo(x, 2*r);
        x.rotate(i + u*.65); x.beginPath();
        for (let j = 0; j < 6; j++) {
          x.moveTo(0, 0); x.lineTo(0, -r);
          x.moveTo(-r*.27, -r*.77); x.lineTo(0, -r*.53); x.lineTo(r*.27, -r*.77);
          x.rotate(Math.PI/3);
        }
        x.lineWidth = 1; x.strokeStyle = '#f6fdff'; x.stroke();
      }
      x.restore();
    }
  }
}

function drawStarfall(x, frame) {
  // 顺着月下星海原有的光迹向左下方划过，三颗流星相隔两帧接力。
  for (const [a, b, size, offset] of [[246,205,1,3],[78,206,.8,1],[315,228,.84,5]]) {
    const t = (frame + offset) % 6 / 6;
    if (!t) continue;
    x.save(); x.translate(a, b); x.rotate(-Math.atan2(43, 68)); x.scale(size, size);
    x.translate(-116*t, 0); x.globalAlpha = Math.sin(Math.PI*t) ** 2;
    x.fillStyle = '#88dfff26'; x.beginPath(); x.moveTo(0, -4); x.lineTo(83, 0); x.lineTo(0, 4); x.fill();
    const tail = x.createLinearGradient(0, 0, 104, 0);
    tail.addColorStop(0, '#fffce0'); tail.addColorStop(.35, '#b7f3ffcb'); tail.addColorStop(1, '#82bfff00');
    x.fillStyle = tail; x.beginPath(); x.moveTo(0, -1.6); x.lineTo(104, 0); x.lineTo(0, 1.6); x.fill();
    for (const [dx, dy] of [[9,3],[17,-3],[28,4],[35,-5],[54,2]]) x.fillRect(dx, dy, 1.4, 1.4);
    icyHalo(x, 16);
    x.fillStyle = '#fffde7'; x.beginPath(); x.arc(0, 0, 2.2, 0, 2*Math.PI); x.fill();
    x.restore();
  }
}

function background(bg, images, index = 0) {
  const c = canvas(W, H), x = ctxOf(c);
  const wall = bg.id === 'motion' ? bg.wall : null;
  if (bg.id === 'photo' || wall?.preset === '') {
    const img = images.get(wall ? wall.frames[index] : bg.photo);
    const crop = wall || bg;
    const scale = Math.max(W / img.width, H / img.height) * crop.zoom / 100;
    const w = img.width * scale, h = img.height * scale;
    x.drawImage(img, (W - w) * crop.panX / 100, (H - h) * crop.panY / 100, w, h);
  } else if (wall) {
    const snow = wall.preset === 'snowfall';
    x.drawImage(scene(snow ? 'dusk' : 'moon'), 0, 0);
    if (snow) drawSnowfall(x, index);
    else drawStarfall(x, index);
  } else if (bg.id === 'gradient') {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, bg.top); g.addColorStop(1, bg.bottom);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  } else x.drawImage(scene(bg.id), 0, 0);
  x.fillStyle = `rgba(0,0,0,${bg.dim / 100})`;
  x.fillRect(0, 0, W, H);
  return c;
}
