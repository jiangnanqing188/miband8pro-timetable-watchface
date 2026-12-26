// 手绘只编辑临时笔迹，应用时才把底图和笔迹合为一张普通背景照片。
(() => {
  const dialog = $('#paintDialog'), view = $('#paintCanvas'), error = $('#paintError');
  const base = $('#paintBase'), paper = $('#paintPaper'), color = $('#paintColor'), size = $('#paintSize');
  const pen = $('#paintPen'), eraser = $('#paintEraser'), apply = $('#paintApply');
  const undo = $('#paintUndo'), redo = $('#paintRedo'), clear = $('#paintClear');
  // 只在一笔结束时记录透明层。含当前状态最多 9 张，336 × 480 × 4 × 9 < 5.6 MiB。
  const steps = [];
  let session, sheet, ink, stroke, erasing, index, pending;

  function controls() {
    const busy = !!stroke || session.busy, locked = busy || !sheet;
    base.disabled = busy || session.source.id === 'motion';
    paper.disabled = busy;
    color.disabled = size.disabled = pen.disabled = eraser.disabled = locked;
    pen.setAttribute('aria-pressed', !erasing);
    eraser.setAttribute('aria-pressed', erasing);
    undo.disabled = locked || !index;
    redo.disabled = locked || index === steps.length - 1;
    clear.disabled = locked || !steps[index];
    // 没有新笔迹时不把原照片无意压成取景后的尺寸；纯色底本身就是新背景。
    apply.disabled = locked || (base.value === 'current' && !steps[index]);
  }
  function render() {
    if (pending) cancelAnimationFrame(pending);
    pending = 0;
    const x = ctxOf(view);
    if (!x || !ink) throw new Error('画布不可用，请关闭后重新打开手绘。');
    x.clearRect(0,0,W,H);
    x.drawImage(sheet,0,0);
    x.drawImage(ink.canvas,0,0);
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
      const bg = solid ? {id:'gradient',top:paper.value,bottom:paper.value,dim:0} : session.source;
      if (sheet) sheet.width = 0;
      sheet = background(bg,images);
      render();
    } catch (err) {
      sheet = null; view.width = W;
      error.textContent = '无法绘制底图：' + err.message;
    }
    controls();
  }
  base.onchange = paper.oninput = changeBase;
  size.oninput = () => { $('#paintWidth').textContent = size.value + ' px'; };
  pen.onclick = color.oninput = () => { erasing = false; controls(); };
  eraser.onclick = () => { erasing = true; controls(); };

  function restoreStep(next) {
    index = next;
    if (steps[index]) ink.putImageData(steps[index],0,0);
    else ink.clearRect(0,0,W,H);
    render(); controls();
  }
  function commitStep(data) {
    steps.length = index + 1;
    steps.push(data);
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
    if (!dialog.open || !sheet || session.busy || stroke || !e.isPrimary || e.button !== 0) return;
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
    try { commitStep(ink.getImageData(0,0,W,H)); }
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
    session = {owner:state, design:state.design, bg, source:{...bg}, frames:bg.wall?.frames, busy:false};
    ink = canvas(W,H).getContext('2d',{willReadFrequently:true});
    steps.push(null); index = 0; erasing = false;
    base.querySelector('[value="current"]').disabled = moving;
    base.value = moving ? 'solid' : 'current';
    size.oninput(); changeBase(); dialog.showModal();
  };
  $('#paintCancel').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!dialog.open) dispose(); });

  apply.onclick = async () => {
    if (!dialog.open || !sheet || session.busy || stroke) return;
    // 不锁住对话框本身：解码期间取消、Esc 和 App 返回仍可放弃本次操作。
    const job = session;
    job.busy = true; controls(); error.textContent = '';
    try {
      checkOwner(); render();
      const photo = view.toDataURL('image/png');
      if (!photo.startsWith('data:image/png;base64,')) throw new Error('无法生成背景图片');
      const img = await loadImage(photo);
      if (!dialog.open || session !== job) return;
      checkOwner();
      if (img.width !== W || img.height !== H) throw new Error('背景图片尺寸不正确');
      if (saveTimer) persist(); // 先收好上一笔取景或调色，再单独记录手绘。
      if (invalidEdit) throw new Error($('#warning').textContent);
      const bg = job.bg;
      images.set(photo,img);
      state.design.bg = {...bg, id:'photo', photo, dim:0, zoom:100, panX:50, panY:50};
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
