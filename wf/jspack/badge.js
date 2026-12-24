// 自制数据组件只绘制静态底图；动态值由预览和手环按 value 定位。
const Badge = {
  sources: { clock: '时间（HH:MM）', date: '日期（MM/DD）', week: '教学周（数字）', weekday: '星期（周几）' },
  shapes: { round: '圆角矩形', pill: '胶囊', transparent: '透明' },
  titleLimit: 12,

  create() {
    return { kind: 'badge', size: 220, source: 'clock', text: '北京时间', color: '#ffffff',
      fill: '#192237', shape: 'round', data: '' };
  },

  validate(item) {
    const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    if (!item || item.kind !== 'badge' || !Number.isInteger(item.size) || item.size < 150 || item.size > 300 ||
        !Object.keys(Badge.sources).includes(item.source) || !Object.keys(Badge.shapes).includes(item.shape) ||
        typeof item.text !== 'string' || item.text.length > Badge.titleLimit || /[\r\n]/.test(item.text) ||
        !color(item.color) || !color(item.fill) || typeof item.data !== 'string') {
      throw new Error('自制数据组件的参数无效');
    }
  },

  art(item) {
    const w = item.size, c = canvas(w, w / 2), ctx = ctxOf(c);
    if (item.shape !== 'transparent') {
      const radius = item.shape === 'pill' ? c.height / 2 : Math.round(w * .09);
      roundRect(ctx, 0, 0, w, c.height, radius, item.fill);
    }

    const title = item.text.trim(), size = Math.round(w * .23);
    const y = title || item.data ? Math.round(w * .18) : Math.floor((c.height - size * 1.2) / 2);
    const value = { x: Math.round(w / 2), y, size };
    // 图标与标题作为一行居中，保留胶囊两端的弧边，长标题只在水平方向收窄。
    const mid = Math.round(w * .11), img = item.data && images.get(item.data);
    if (item.data && !img) throw new Error('自制数据组件的图标未加载');
    const scale = img ? Math.round(w * .12) / Math.max(img.width, img.height) : 0;
    const iw = img ? img.width * scale : 0, gap = img && title ? Math.round(w * .03) : 0;
    ctx.font = `600 ${Math.round(w * .09)}px ${FONT}`;
    const max = w * (item.shape === 'pill' ? .74 : .86) - iw - gap;
    const left = (w - iw - gap - Math.min(max, ctx.measureText(title).width)) / 2;
    if (img) {
      const ih = img.height * scale;
      ctx.drawImage(img, left, mid - ih / 2, iw, ih);
    }
    if (title) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, w, y); ctx.clip();
      ctx.fillStyle = item.color; ctx.textBaseline = 'middle';
      ctx.fillText(title, left + iw + gap, mid, max);
      ctx.restore();
    }
    return { canvas: c, value };
  },

  fields(item) {
    const options = (choices, selected) => Object.entries(choices).map(([id, label]) =>
      `<option value="${id}"${id === selected ? ' selected' : ''}>${label}</option>`).join('');
    return `<label class="field" for="badgeTitle">标题（最多 ${Badge.titleLimit} 字）
      <input id="badgeTitle" type="text" data-prop="text" maxlength="${Badge.titleLimit}" value="${esc(item.text)}"></label>
    <label class="field" for="badgeSource">数据源
      <select id="badgeSource" data-prop="source">${options(Badge.sources, item.source)}</select></label>
    <div class="pair" style="margin-top:0;align-items:end">
      <label class="field" for="badgeShape">形状
        <select id="badgeShape" data-prop="shape">${options(Badge.shapes, item.shape)}</select></label>
      <label class="choice" for="badgeFill"><input id="badgeFill" type="color" data-prop="fill" value="${esc(item.fill)}">底色</label>
    </div>
    <div class="flex">
      <button type="button" id="badgeImage">${item.data ? '更换图标' : '上传图标'}</button>
      <button type="button" id="clearBadgeImage" class="plain danger"${item.data ? '' : ' hidden'}>删除图标</button>
    </div>`;
  },
};
