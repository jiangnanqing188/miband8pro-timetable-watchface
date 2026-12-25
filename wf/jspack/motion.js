// 局部动图保留透明 PNG，动态背景另存小尺寸 JPEG，两层共用离线拆帧逻辑。
const Motion = (() => {
  const presets = { spark: '星芒', meteor: '流星', fireflies: '萤火' };
  const poses = { natural:'原动作', breathe:'轻轻呼吸', jump:'蹦一下', sway:'左右摇摆' };
  const maxFrames = 16, maxSide = 160, wallLimit = 6, cache = new Map();
  const create = () => ({ kind: 'motion', size: 128, period: 167, loop: false, preset: 'spark', frames: [], pose:'natural', flip:false });

  // 用同一组透明画布做缩略图、实时预览和手环资源，不把天空底色烘进动图。
  function effect(id, i) {
    const c = canvas(160, 120), x = ctxOf(c), t = i / 12, tau = Math.PI * 2;
    const pulse = offset => .5 - .5 * Math.cos(tau * (t + offset));
    function star(px, py, r, tint, alpha = 1) {
      x.save(); x.translate(px, py); x.globalAlpha = alpha;
      const halo = x.createRadialGradient(0, 0, 0, 0, 0, 2.5*r);
      halo.addColorStop(0, tint); halo.addColorStop(.32, tint + '73'); halo.addColorStop(1, tint + '00');
      x.fillStyle = halo; x.fillRect(-3*r, -3*r, 6*r, 6*r);
      x.scale(.82*r, r); x.beginPath(); x.moveTo(0, -1);
      for (let j = 0; j < 4; j++) {
        x.quadraticCurveTo(.1, -.1, 1, 0); x.rotate(Math.PI/2);
      }
      x.fillStyle = '#fffbe3'; x.fill(); x.restore();
    }
    if (id === 'spark') {
      for (const [a,b,r,p] of [[80,60,21,0],[40,77,9,.25],[117,39,11,.6],[53,32,5,.8],[103,87,5,.42]]) {
        const k = pulse(p);
        star(a, b, r * (.42 + .58*k), '#ffbe51', .62 + .38*k);
      }
    } else if (id === 'meteor') {
      for (const [a,b] of [[32,35],[46,75],[81,18],[121,90],[94,72]]) star(a,b,1.5,'#c4e7ff');
      for (const [offset, dy, scale] of [[.32,0,1],[.88,30,.55]]) {
        const f = (t + offset) % 1, a = 130 - 108*f, b = 16 + 60*f + dy;
        const k = Math.sin(Math.PI*f);
        const tail = x.createLinearGradient(a, b, a + 60*scale, b - 33*scale);
        tail.addColorStop(0, '#fff9dd'); tail.addColorStop(1, '#79caff00');
        x.globalAlpha = k; x.fillStyle = tail; x.beginPath(); x.moveTo(a-1,b-1);
        x.lineTo(a+60*scale,b-33*scale); x.lineTo(a+1,b+1); x.fill();
        star(a,b,scale*(3+6*k),'#96d9ff',k);
      }
    } else {
      for (let j = 0; j < 12; j++) {
        const f = (t + j*.37) % 1, k = Math.sin(Math.PI*f);
        const a = 18 + j*37%121 + 9*Math.cos(tau*f+j), b = 108 - 93*f;
        star(a, b, (j%3 + 1.6) * (1+k*.7), j%2 ? '#ffc762' : '#cbff8b', k*k);
      }
    }
    return c;
  }
  function sequence(item) {
    if (item.frames?.length === 1) return Array(12).fill(images.get(item.frames[0]));
    if (!item.preset) return item.frames.map(src => images.get(src));
    if (!cache.has(item.preset)) cache.set(item.preset, Array.from({length:12}, (_, i) => effect(item.preset, i)));
    return cache.get(item.preset);
  }
  // 动作是非破坏性的：在同一画框内变换整张图，保证脚底稳定，旋转预留四角。
  function paint(ctx, item, frames, i) {
    const {width:w, height:h} = ctx.canvas;
    const t = 2*Math.PI*i/frames.length, pulse = (1-Math.cos(t))/2;
    ctx.clearRect(0, 0, w, h);
    ctx.save(); ctx.translate(w/2, h);
    if (item.flip) ctx.scale(-1,1);
    if (item.pose === 'breathe') ctx.scale(1, 1-.065*pulse);
    if (item.pose === 'jump') {
      const rise = Math.max(0, -Math.cos(t));
      ctx.translate(0, -.18*h*rise); ctx.scale(.82, .82-.08*Math.max(0,Math.sin(t))**4);
    }
    if (item.pose === 'sway') {
      const angle = Math.min(.125, .125*w/h, .18*h/w);
      ctx.translate(0,-.08*h); ctx.rotate(angle*Math.sin(t)); ctx.scale(.8,.8);
    }
    ctx.drawImage(frames[i], -w/2, -h, w, h);
    ctx.restore();
  }
  function validateWall(wall) {
    if (!wall || !Number.isInteger(wall.period) || wall.period < 200 || wall.period > 500 ||
        typeof wall.loop !== 'boolean' || !Array.isArray(wall.frames) ||
        !['', ...Object.keys(WALL_PRESETS)].includes(wall.preset)) throw new Error('动态背景参数无效');
    const frames = wall.frames;
    if (wall.preset ? frames.length !== 0 : frames.length < 2 || frames.length > wallLimit ||
        frames.some(s => typeof s !== 'string' || !s.startsWith('data:image/jpeg;base64,')) ||
        frames.reduce((sum,s) => sum + s.length, 0) > 2000000) throw new Error('动态背景图片无效或过大');
    if (!wall.preset && (![wall.zoom,wall.panX,wall.panY].every(Number.isInteger) || wall.zoom < 100 || wall.zoom > 300 ||
        wall.panX < 0 || wall.panX > 100 || wall.panY < 0 || wall.panY > 100)) throw new Error('动态背景取景参数无效');
  }
  function validate(item) {
    const fail = () => { throw new Error('动图参数或帧图片无效'); };
    if (!Number.isInteger(item.period) || item.period < 100 || item.period > 500 || typeof item.loop !== 'boolean' ||
        !Array.isArray(item.frames) || !['', ...Object.keys(presets)].includes(item.preset) ||
        (item.pose !== undefined && !Object.keys(poses).includes(item.pose)) ||
        (item.flip !== undefined && typeof item.flip !== 'boolean')) fail();
    if (item.preset) {
      if (item.frames.length) fail();
      return;
    }
    if (item.frames.length < (item.pose && item.pose !== 'natural' ? 1 : 2) || item.frames.length > maxFrames) fail();
    let length = 0, size;
    for (const src of item.frames) {
      if (typeof src !== 'string' || !src.startsWith('data:image/png;base64,') || src.length < 54) fail();
      length += src.length;
      if (length > 2000000) throw new Error('动图太大，请减少帧数或缩小原图');
      // 读 PNG 头再交给浏览器解码，拒绝伪装成小帧的超大图和尺寸不一致的帧。
      if (!/^[a-z0-9+/]{32}$/i.test(src.slice(22,54))) fail();
      const head = atob(src.slice(22, 54));
      if (!head.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR')) fail();
      const dims = head.slice(16, 24);
      const v = new DataView(Uint8Array.from(dims, ch => ch.charCodeAt(0)).buffer);
      if ((size && dims !== size) || [v.getUint32(0), v.getUint32(4)].some(n => !n || n > maxSide)) fail();
      size = dims;
    }
  }

  // 单文件用浏览器原生解码器处理 GIF/WebP 的增量帧和透明背景；不支持时仍可用图片序列。
  async function read(files, wall = false) {
    const limit = wall ? wallLimit : maxFrames;
    if (files.length > limit || files.reduce((n,f) => n+f.size, 0) > 24*1024*1024) {
      throw new Error(`一次最多选择 ${limit} 张图片，合计不能超过 24 MB`);
    }
    const frames = [];
    let period = wall ? 333 : 167, width, height, originalCount = files.length;
    function append(image, w, h, count) {
      if (!w || !h || Math.max(w,h) > 4096) {
        throw new Error('原图分辨率过高，请缩小后再导入');
      }
      if (width && (width !== w || height !== h)) throw new Error('请使用宽高相同的序列图片');
      width = w; height = h;
      // 即使是不易压缩的照片，整组转为 base64 后也应能重新导入为 2 MB 内的组件。
      const side = wall ? H : Math.min(maxSide, Math.floor(Math.sqrt(330000/count)));
      const scale = Math.min(1, side / Math.max(w,h));
      const c = canvas(w*scale, h*scale);
      const pen = ctxOf(c);
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, 0, 0, c.width, c.height);
      frames.push(wall ? c.toDataURL('image/jpeg', .87) : c.toDataURL('image/png'));
    }
    if (files.length === 1) {
      const file = files[0], type = file.type;
      if (!['image/gif','image/webp'].includes(type)) throw new Error(`请选择一张动图，或同时选择 2–${limit} 张静态图片`);
      if (!window.ImageDecoder || !await ImageDecoder.isTypeSupported(type)) {
        throw new Error(`当前浏览器无法拆分动图，请改选 2–${limit} 张图片，或使用支持动图解码的浏览器`);
      }
      const data = await file.arrayBuffer(), header = new DataView(data);
      // 解码前先限画布尺寸。GIF 逻辑屏和动态 WebP 的 VP8X 都有固定位置的宽高。
      const gif = type === 'image/gif';
      if (data.byteLength < 30 || (gif ? header.getUint32(0) !== 0x47494638 :
          header.getUint32(8) !== 0x57454250 || header.getUint32(12) !== 0x56503858)) {
        throw new Error('请选择完整的动态 GIF 或 WebP');
      }
      const w = gif ? header.getUint16(6,true) : 1 + (header.getUint32(24,true) & 0xffffff);
      const h = gif ? header.getUint16(8,true) : 1 + (header.getUint32(26,true) >>> 8);
      if (!w || !h || Math.max(w,h) > 4096) throw new Error('动图尺寸无效或过大');
      const decoder = new ImageDecoder({ type, data, preferAnimation: true });
      try {
        await decoder.tracks.ready;
        const track = decoder.tracks.selectedTrack;
        if (!track?.animated || track.frameCount < 2) throw new Error('图片只有一帧，请选择动态 GIF 或 WebP');
        originalCount = track.frameCount;
        if (originalCount > 180) throw new Error('动图超过 180 帧，请先截取较短的片段');
        if (w*h*originalCount > 48000000) throw new Error('动图解码量过大，请缩小尺寸或缩短片段');
        const count = Math.min(limit, originalCount);
        let duration = 0;
        for (let i = 0; i < count; i++) {
          const frameIndex = Math.round(i * (originalCount-1) / (count-1));
          const { image } = await decoder.decode({ frameIndex });
          try {
            append(image, image.displayWidth, image.displayHeight, count);
            duration += (image.duration || 100000) / 1000;
          } finally { image.close(); }
        }
        // 手环使用固定帧间隔。采样后尽量保留原片时长，局部 2–10 fps，背景 2–5 fps。
        period = clamp(duration * originalCount / (count*count), wall ? 200 : 100, 500);
      } finally { decoder.close(); }
    } else {
      files.sort((a,b) => a.name.localeCompare(b.name, 'zh-CN', { numeric:true }));
      for (const file of files) {
        if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('序列图片只支持 PNG、JPG 和 WebP');
        const url = URL.createObjectURL(file);
        try {
          const img = await loadImage(url);
          append(img, img.width, img.height, files.length);
        } finally { URL.revokeObjectURL(url); }
      }
    }
    return { frames, period, originalCount };
  }
  return { presets, poses, create, validate, validateWall, sequence, paint, effect, read, maxSide, maxFrames, wallLimit };
})();
