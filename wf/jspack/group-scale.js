// 本次选中时的参考坐标用于还原；缩放只用已包含整组位移的屏幕外框。
function createGroupScale(group, box) {
  const {x,y} = group, original = group.parts.map(o => ({...o}));
  const cx = box.x + Math.ceil(box.width/2), top = box.y;
  let min = 1, max = Math.floor(Math.min((W-16)*100/box.width, (H-24)*100/box.height));
  function limit(value, low, high) {
    min = Math.max(min, Math.min(100,Math.ceil(low*100/value)));
    max = Math.min(max, Math.floor(high*100/value));
  }
  const offsets = original.map((o,i) => {
    const b = box.members[i];
    // decoration 会把超宽的旋转图预先缩小。以实际显示尺寸起算，避免缩小时仍顶满屏幕。
    let fit = 1;
    if (o.angle && (b.width === W-16 || b.height === H-24)) {
      const {width,height} = flatDecoration(o), rad = o.angle*Math.PI/180;
      const c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
      fit = Math.min(1,(W-16)/(width*c+height*s),(H-24)/(width*s+height*c));
    }
    limit(o.size*fit, ...sizes[o.kind]);
    if (o.kind === 'shape') limit(o.height*fit, 1, o.shape === 'line' ? 24 : 320);
    return {x:b.x+Math.ceil(b.width/2)-cx, y:b.y-top, fit};
  });

  function layout(percent) {
    const scale = n => Math.round(n*percent/100);
    const parts = original.map((o,i) => {
      const {x,y,fit} = offsets[i];
      const part = {...o, x:scale(x), y:scale(y), size:scale(o.size*fit)};
      if (o.kind === 'shape') {
        part.height = scale(o.height*fit);
        if (o.shape === 'round') part.radius = Math.min(radiusLimit(part),scale((o.radius ?? styleDefaults.radius)*fit));
      }
      return part;
    });
    // 仅取原排版器测得的实际像素宽高（含裁剪、字体和旋转），不用它逐项夹紧的坐标。
    const {layers} = measureArt({kind:'group',parts});
    let left = Infinity, right = -Infinity, safeRight = -Infinity, bottom = 0;
    parts.forEach((part,i) => {
      const {width,height} = layers[i].canvas, half = Math.ceil(width/2);
      left = Math.min(left, part.x-half);
      right = Math.max(right, part.x-half+width);
      // 奇数宽度的右边界须多留一像素，否则拆开时会被单项安全区推回。
      safeRight = Math.max(safeRight, part.x+half);
      bottom = Math.max(bottom, part.y+height);
    });
    if (safeRight-left > W-16 || bottom > H-24) return null;
    const center = Math.ceil((left+right)/2);
    const dx = clamp(cx-center, 8-left, W-8-safeRight), dy = clamp(top, 12, H-12-bottom);
    for (const part of parts) { part.x += dx; part.y += dy; }
    return {x:dx+center, y:dy, parts};
  }

  function write(snapshot) {
    group.x = snapshot.x; group.y = snapshot.y;
    group.parts.forEach((part,i) => {
      const o = snapshot.parts[i];
      part.x = o.x; part.y = o.y; part.size = o.size;
      if (o.kind !== 'shape') return;
      part.height = o.height;
      if (o.shape === 'round') {
        if ('radius' in o) part.radius = o.radius; else delete part.radius;
      }
    });
  }
  function reset() { write({x,y,parts:original}); return 100; }
  // 取整可能多出一列或一行。端点和实际输入均校验，放不下时只回退比例。
  while (max > 100 && !layout(max)) max--;
  while (min < 100 && !layout(min)) min++;
  function apply(value) {
    let percent = clamp(value,min,max);
    while (percent < 100 || percent > 100) {
      const next = layout(percent);
      if (next) { write(next); return percent; }
      percent += percent < 100 ? 1 : -1;
    }
    return reset();
  }
  return {min,max,apply,reset};
}
