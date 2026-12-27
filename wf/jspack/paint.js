// 工程保留独立底图和透明笔迹，表盘预览与打包仍只使用合成后的 photo。
(() => {
  const dialog = $('#paintDialog'), view = $('#paintCanvas'), error = $('#paintError');
  const base = $('#paintBase'), paper = $('#paintPaper'), color = $('#paintColor'), size = $('#paintSize');
  const pen = $('#paintPen'), eraser = $('#paintEraser'), apply = $('#paintApply');
  const undo = $('#paintUndo'), redo = $('#paintRedo'), clear = $('#paintClear');
  const showInk = $('#paintShowInk'), hint = $('#paintLayerHint'), guard = $('#paintGuard');
  // 只在一笔结束时记录透明层。最多 9 个步骤，另保留打开时的状态用于判断是否有修改。
  const steps = [];
  let session, sheet, ink, stroke, erasing, index, pending;

  function controls() {
    const busy = !!stroke || session.busy, locked = busy || !sheet || !showInk.checked;
    base.disabled = busy || session.source.id === 'motion';
    paper.disabled = showInk.disabled = busy;
    color.disabled = size.disabled = pen.disabled = eraser.disabled = locked;
    pen.setAttribute('aria-pressed', !erasing);
    eraser.setAttribute('aria-pressed', erasing);
    undo.disabled = locked || !index;
    redo.disabled = locked || index === steps.length - 1;
    clear.disabled = locked || !steps[index];
    // 清空已保存的笔迹也是一次修改；撤销回打开时的画面则不应再次合成。
    apply.disabled = locked || (!session.baseChanged && steps[index] === session.initial);
  }
  function describeLayer() {
    if (!showInk.checked) hint.textContent = '仅查看底图，笔迹已保留。重新勾选「显示笔迹」即可继续绘制或应用。';
    else if (session.drawing) hint.textContent = '正在编辑原画板。橡皮只擦笔迹，应用后保留取景和压暗设置。';
    else if (base.value === 'solid') hint.textContent = '更换底色不会清空笔迹。应用后将替换工程中的照片。';
    else if (session.source.id === 'photo') hint.textContent = '照片和旧版手绘无法拆分。应用后只保留当前取景，新笔迹可单独擦除。';
    else hint.textContent = '笔迹可再次编辑，不含时间等组件。应用后将替换工程中的照片。';
  }
  function render() {
    if (pending) cancelAnimationFrame(pending);
    pending = 0;
    const x = ctxOf(view);
    if (!x || !ink) throw new Error('画布不可用，请关闭后重新打开手绘。');
    x.clearRect(0,0,W,H);
    x.drawImage(sheet,0,0);
    if (showInk.checked) x.drawImage(ink.canvas,0,0);
  }
  function checkOwner() {
    const {owner, design, bg, source, frames} = session;
    // 导入图片可能原地替换背景字段，并不总会换掉工程对象。
    if (state !== owner || state.design !== design || design.bg !== bg || bg.wall?.frames !== frames ||
        Object.keys(source).some(k => source[k] !== bg[k])) {
      throw new Error('工程或背景已更换，请关闭后重新打开手绘。');
    }
  }
  function changeBase() {
    if (!session || session.busy || stroke) return;
    if (session.source.id === 'motion') base.value = 'solid';
    const solid = base.value === 'solid';
    $('#paintPaperField').hidden = !solid;
    error.textContent = '';
    try {
      checkOwner();
      if (sheet) sheet.width = 0;
      if (!solid && session.drawing) {
        // 续画使用原画板，不在底图上重复叠加外侧取景、压暗或旧笔迹。
        sheet = canvas(W,H);
        ctxOf(sheet).drawImage(images.get(session.drawing.base),0,0);
      } else {
        const bg = solid ? {id:'gradient',top:paper.value,bottom:paper.value,dim:0} : session.source;
        sheet = background(bg,images);
      }
      session.baseChanged = solid && (!session.drawing || sheet.toDataURL() !== session.drawing.base);
      render();
    } catch (err) {
      sheet = null; view.width = W;
      error.textContent = '无法绘制底图：' + err.message;
    }
    describeLayer(); controls();
  }
  base.onchange = paper.oninput = changeBase;
  showInk.onchange = () => {
    if (sheet) render();
    describeLayer(); controls();
  };
  size.oninput = () => { $('#paintWidth').textContent = size.value + ' px'; };
  pen.onclick = color.oninput = () => { erasing = false; controls(); };
  eraser.onclick = () => { erasing = true; controls(); };

  function readInk() {
    const data = ink.getImageData(0,0,W,H);
    for (let i = 3; i < data.data.length; i += 4) if (data.data[i]) return data;
    return null; // 橡皮擦完和点「清空笔迹」是同一种状态。
  }
  function sameInk(a,b) {
    if (a === b) return true;
    if (!a || !b) return false;
    const x = new Uint32Array(a.data.buffer), y = new Uint32Array(b.data.buffer);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }
  function restoreStep(next) {
    index = next;
    if (steps[index]) ink.putImageData(steps[index],0,0);
    else ink.clearRect(0,0,W,H);
    render(); controls();
  }
  function commitStep(data) {
    // 擦到空白处不占撤销名额，也不截断重做。
    if (sameInk(data,steps[index])) { render(); controls(); return; }
    steps.length = index + 1;
    steps.push(sameInk(data,session.initial) ? session.initial : data);
    if (steps.length > 9) steps.shift();
    index = steps.length - 1;
    render(); controls();
  }
  undo.onclick = () => restoreStep(index - 1);
  redo.onclick = () => restoreStep(index + 1);
  clear.onclick = () => { ink.clearRect(0,0,W,H); commitStep(null); };

  function point(e) {
    const r = view.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // 捕获后允许坐标落在画外，由画布裁切，避免沿边缘拖出多余的线。
    const x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
    if (x === stroke.x && y === stroke.y) return;
    ink.beginPath();
    if (stroke.x === undefined) {
      ink.arc(x,y,ink.lineWidth/2,0,2*Math.PI); ink.fill();
    } else {
      ink.moveTo(stroke.x,stroke.y); ink.lineTo(x,y); ink.stroke();
    }
    stroke.x = x; stroke.y = y;
    if (!pending) pending = requestAnimationFrame(render);
  }
  view.onpointerdown = e => {
    if (!dialog.open || !sheet || !showInk.checked || session.busy || stroke || !e.isPrimary || e.button !== 0) return;
    if (erasing && !steps[index]) return;
    try { view.setPointerCapture(e.pointerId); }
    catch (err) { error.textContent = '无法开始绘制：' + err.message; return; }
    stroke = {id:e.pointerId};
    ink.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
    ink.lineWidth = +size.value; ink.lineCap = 'round';
    ink.strokeStyle = ink.fillStyle = color.value;
    point(e); controls();
  };
  view.onpointermove = e => { if (e.pointerId === stroke?.id) point(e); };
  view.onpointerup = e => {
    if (e.pointerId !== stroke?.id) return;
    point(e); stroke = null;
    try { commitStep(readInk()); }
    catch (err) { restoreStep(index); error.textContent = '无法记录笔迹：' + err.message; }
  };
  view.onpointercancel = view.onlostpointercapture = e => {
    if (e.pointerId !== stroke?.id) return;
    stroke = null; restoreStep(index);
  };

  function dispose() {
    const id = stroke?.id;
    session = stroke = null;
    if (id !== undefined && view.hasPointerCapture(id)) view.releasePointerCapture(id);
    if (pending) cancelAnimationFrame(pending);
    pending = 0; steps.length = 0;
    if (sheet) sheet.width = 0;
    if (ink) ink.canvas.width = 0;
    sheet = ink = null;
    view.width = W; error.textContent = '';
  }
  $('#drawBg').onclick = () => {
    if (dialog.open) return;
    if (session) dispose(); // 上次 close 事件可能还在排队。
    const bg = state.design.bg, moving = bg.id === 'motion';
    const drawing = bg.id === 'photo' ? bg.drawing : null;
    session = {owner:state, design:state.design, bg, source:{...bg}, drawing, frames:bg.wall?.frames, busy:false, initialPaper:paper.value};
    ink = canvas(W,H).getContext('2d',{willReadFrequently:true});
    try {
      if (drawing) ink.drawImage(images.get(drawing.ink),0,0);
      session.initial = drawing ? readInk() : null;
    } catch (err) { dispose(); tell('无法读取笔迹：' + err.message, true); return; }
    steps.push(session.initial); index = 0; erasing = false; showInk.checked = true;
    base.querySelector('[value="current"]').disabled = moving;
    base.value = moving ? 'solid' : 'current';
    size.oninput(); changeBase(); dialog.showModal();
  };
  function requestExit(e) {
    if (!dialog.open || !session) return;
    e?.preventDefault();
    if (stroke || guard.open) return;
    // 确认期间不能让刚才的异步解码提交。留在画板时仍保留底图、笔迹和撤销步骤。
    if (session.busy) { session = {...session, busy:false}; controls(); }
    // 动态背景打开画板时默认就是纯色。只看过底图、撤销回原样都可直接离开。
    const changedBase = session.source.id === 'motion' ? paper.value !== session.initialPaper : session.baseChanged;
    if (changedBase || steps[index] !== session.initial) guard.showModal();
    else dialog.close();
  }
  dialog.oncancel = requestExit;
  $('#paintCancel').onclick = () => dialog.requestClose ? dialog.requestClose() : requestExit();
  $('#discardPaint').onclick = () => { guard.close(); dialog.close(); };
  dialog.addEventListener('close', () => { if (!dialog.open) dispose(); });

  apply.onclick = async () => {
    if (!dialog.open || apply.disabled) return;
    // 不锁住对话框本身：解码期间取消、Esc 和 App 返回仍可放弃本次操作。
    const job = session;
    job.busy = true; controls(); error.textContent = '';
    try {
      checkOwner(); render();
      // 首次只存取景范围，不保留原照片。清空后保留透明空层，下次仍能在原画板续画。
      const drawing = {
        base: job.drawing && !job.baseChanged ? job.drawing.base : sheet.toDataURL('image/png'),
        ink: job.drawing && steps[index] === job.initial ? job.drawing.ink : ink.canvas.toDataURL('image/png'),
      };
      const photo = steps[index] ? view.toDataURL('image/png') : drawing.base;
      const sources = [photo,drawing.base,drawing.ink];
      if (!sources.every(src => src.startsWith('data:image/png;base64,'))) throw new Error('无法生成背景图片');
      const loaded = await decodeImages(sources.filter(src => !images.has(src)));
      if (!dialog.open || session !== job) return;
      checkOwner();
      for (const img of loaded.values()) if (img.width !== W || img.height !== H) throw new Error('背景图片尺寸不正确');
      if (saveTimer) persist(); // 先收好上一笔取景或调色，再单独记录手绘。
      if (invalidEdit) throw new Error($('#warning').textContent);
      const bg = job.bg;
      loaded.forEach((img,src) => images.set(src,img));
      state.design.bg = {...bg, id:'photo', photo, drawing};
      if (!job.drawing) Object.assign(state.design.bg, {dim:0, zoom:100, panX:50, panY:50});
      try { showBackground(); changed(); }
      catch (err) {
        state.design.bg = bg; pruneImages(); showBackground(); draw();
        throw err;
      }
      pruneImages(); dialog.close(); tell('已应用手绘背景。点「收藏当前背景」可在其他表盘复用。');
    } catch (err) {
      if (dialog.open && session === job) error.textContent = '无法应用手绘：' + err.message;
    } finally {
      if (dialog.open && session === job) { job.busy = false; controls(); }
    }
  };
})();
