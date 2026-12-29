// 可选浏览器回归：先 bundle，再用装有 Playwright 和 Chrome 的环境运行。
// 仅打开本地生成物；使用独立浏览器上下文、合成课表和临时下载目录。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html', import.meta.url).href;
// 同一段合成动画：4×2 像素，红、绿、蓝各 200ms，用浏览器真解码而非模拟 ImageDecoder。
const gif = Buffer.from('R0lGODlhBAACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAABAACAAACA4RvBQAh+QQAFAAAACwAAAAABAACAIAA/wAAAAACA4RvBQAh+QQAFAAAACwAAAAABAACAIAAAP8AAAACA4RvBQA7','base64');
const webp = Buffer.from('UklGRrQAAABXRUJQVlA4WAoAAAACAAAAAwAAAQAAQU5JTQYAAAD/////AABBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAAJWUDhMDwAAAC8DQAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAABWUDhMDwAAAC8DQAAAB9D/iP4HIqL/AQBBTk1GKAAAAAAAAAAAAAMAAAEAAMgAAABWUDhMDwAAAC8DQAAABxDR//4HIqL/AQA=','base64');
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
try {
  for (const width of [1366, 375]) {
    const mobile = width < 800;
    const page = await browser.newPage({ viewport: { width, height: 812 }, isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    const click = sel => page.locator(sel).click();
    const replaceDraft = async data => {
      await page.locator('#cfgFile').setInputFiles(jsonFile(data));
      await click('#discardDraft'); await page.getByText(/已导入工程/).waitFor();
    };
    const download = async sel => {
      const [file] = await Promise.all([page.waitForEvent('download'), click(sel)]);
      return readFile(await file.path());
    };
    // 跨分钟时封面会自然变化，固定时钟再比较拆帧前后的完整文件。
    await page.clock.setFixedTime(new Date('2026-11-08T23:59:00+08:00'));
    await page.goto(url);
    await page.waitForSelector('[data-key=clock]');
    assert.equal((await download('#gen')).readUInt32LE(0x10), 0x800);
    assert.equal(await page.locator('[data-key=cards]').count(), 0);
    await page.waitForSelector('[data-template=dusk][aria-pressed=true]');
    await click('[data-template=minimal]');
    await click('#undo');
    await page.waitForSelector('[data-template=dusk][aria-pressed=true]');
    assert.equal(await page.getAttribute('[data-bg=dusk]','aria-pressed'),'true');
    await click('#redo');
    await page.waitForSelector('[data-template=minimal][aria-pressed=true]');
    assert.equal(await page.getAttribute('[data-bg=black]','aria-pressed'),'true');

    await click('[data-tab=widgets]');
    await click('#addText');
    await page.locator('#caption').fill('刚刚输入');
    await click('#delDecor');
    await click('#undo');
    await click('[data-layer=custom0]');
    assert.equal(await page.locator('#caption').inputValue(), '刚刚输入');
    await click('[data-tab=templates]');
    await click('[data-template=study]');
    await click('#addCourse');
    await page.locator('[data-field=name]').fill('示例课');
    await page.locator('[data-field=weeks]').fill('1-100');
    await page.waitForSelector('#warning');
    assert.equal(await page.locator('.handle').count(), 0);
    await click('#undo');
    assert.equal(await page.locator('[data-field=weeks]').inputValue(), '1-16');
    assert.equal(await page.locator('[data-field=name]').inputValue(), '示例课');
    const part = JSON.parse(await download('#exportPart'));
    assert.equal(part.kind, 'cards');
    assert(!JSON.stringify(part).includes('示例课'));
    // 修正输入后立即操作开关，提示收起不能改变鼠标按下与松开之间的目标。
    await page.locator('[data-field=weeks]').fill('1-100');
    await page.waitForSelector('#warning');
    await page.locator('[data-field=weeks]').fill('1-16');
    await click('[data-prop=on]');
    assert.equal(await page.locator('[data-prop=on]').isChecked(), false);
    assert(!(await download('#gen')).includes('示例课'));
    await page.reload();
    await click('[data-tab=widgets]');
    await click('[data-layer=cards]');
    assert.equal(await page.locator('[data-field=name]').inputValue(), '示例课');
    assert.equal(await page.locator('[data-prop=on]').isChecked(), false);
    await click('#back');
    await page.emulateMedia({ reducedMotion:'reduce' });
    await click('#addMotion');
    assert.equal(await page.locator('#playMotion').innerText(), '播放动图');
    await click('[data-effect=meteor]');
    await click('#playMotion');
    await page.waitForFunction(() => frame > 0);
    await click('#playMotion');
    const motionFile = async files => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#loadMotion')]);
      assert(chooser.isMultiple());
      await chooser.setFiles(files);
      await page.waitForFunction(() => !document.querySelector('#loadMotion').disabled);
    };
    const jsonFile = buffer => ({name:'sample.json',mimeType:'application/json',buffer});
    const rgb = () => page.evaluate(() => {
      const {x,y} = playing.data;
      return [...ctxOf($('#pv')).getImageData(x+10,y+10,1,1).data].slice(0,3);
    });
    // 超过 16 帧时均匀取样。保留首尾，不把未选帧或 GIF 原件写进工程。
    const long = Buffer.concat([gif.subarray(0,38), ...Array(6).fill(gif.subarray(38,-1)), gif.subarray(-1)]);
    await motionFile({name:'long.gif', mimeType:'image/gif', buffer:long});
    await page.waitForSelector('[data-frame="15"]');
    await click('[data-frame="15"]');
    for (const edit of ['next','copy','insert']) assert.equal(await page.locator(`[data-edit=${edit}]`).getAttribute('aria-disabled'),'true');
    assert.deepEqual(await rgb(), [0,0,255]);
    for (const [ext,buffer] of [['gif',gif],['webp',webp]]) {
      await motionFile({name:`test.${ext}`,mimeType:`image/${ext}`,buffer});
      await page.waitForFunction(() => playing.data.count === 3 && paused && frame === 0);
      assert.equal(await page.locator('#motionSpeed').inputValue(), '200');
      assert.deepEqual(await rgb(), [255,0,0]);
      await click('[data-frame="1"]');
      assert.deepEqual(await rgb(), [0,255,0]);
    }
    await page.locator('#motionMode').selectOption('loop');
    await page.locator('#motionSpeed').selectOption('125');
    await click('#playMotion');
    await page.waitForFunction(() => frame === 2);
    await page.waitForFunction(() => frame === 0 && !paused);
    await click('[data-frame="2"]');
    const handle = page.locator('[data-key=custom1]'), box = await handle.boundingBox();
    await page.mouse.move(box.x+box.width/2, box.y+box.height/2);
    await page.mouse.down(); await page.mouse.move(box.x+box.width*.75, box.y+box.height*.75, {steps:4}); await page.mouse.up();
    assert.deepEqual(await rgb(), [0,0,255]);
    const bytes = await download('#exportPart'), partMotion = JSON.parse(bytes);
    assert.equal(partMotion.kind,'motion');
    const m = partMotion.component;
    assert(m.loop && m.period === 125 && m.x > 168 && m.y > 226 && m.frames.length === 3);
    assert(!bytes.includes('示例课') && !bytes.includes('刚刚输入') && !bytes.includes('semesterStart') && !bytes.includes('image/webp'));
    const packed = await download('#gen');
    assert(packed.includes('lua/m3.png') && !packed.includes('lua/m4.png') && !packed.includes('示例课'));
    assert.equal(packed.toString('ascii',0x28,0x31),'167200917');
    const project = await download('#exportCfg');
    // 静态单图、伪造尺寸的 GIF、过多的序列帧均不得覆盖现有工程。
    const png = (name, i) => ({name, mimeType:'image/png', buffer:Buffer.from(m.frames[i].split(',')[1],'base64')});
    await motionFile(png('alone.png',0));
    await page.getByText(/同时选择 2–16 张静态图片/).waitFor();
    const huge = Buffer.from(gif); huge.writeUInt16LE(65535,6);
    await motionFile({name:'huge.gif', mimeType:'image/gif', buffer:huge});
    await page.getByText(/动图尺寸无效或过大/).waitFor();
    await motionFile(Array.from({length:17},(_,i) => png(`${i}.png`, i%3)));
    await page.getByText(/一次最多选择 16 张图片/).waitFor();
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(project));
    await click('#delDecor'); await click('#undo');
    await page.waitForSelector('[data-layer=custom1]');
    await page.reload(); await click('[data-tab=widgets]'); await click('[data-layer=custom1]');
    assert.deepEqual(JSON.parse(await download('#exportPart')),partMotion);
    // 帧编辑：排序保留按钮节点，选中帧、实际图像和保存的资源顺序一致。
    const pick = async (sel, files) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(sel)]);
      assert.equal(chooser.isMultiple(),sel === '#uploadWall');
      await chooser.setFiles(files);
    };
    const edit = action => click(`#frameEdit [data-edit=${action}]`);
    const order = () => page.evaluate(() => playing.item.frames);
    await click('[data-frame="1"]');
    const green = await page.locator('[data-frame="1"]').elementHandle();
    await edit('prev');
    assert(await green.evaluate(el => el === document.querySelector('[data-frame="0"][aria-current]')));
    assert.equal(await page.evaluate(() => document.activeElement.dataset.edit),'prev');
    assert.deepEqual(await order(),[m.frames[1],m.frames[0],m.frames[2]]);
    assert.deepEqual(await rgb(),[0,255,0]);
    if (mobile) await page.evaluate(() => { document.querySelector('#frameEdit .frameStrip').moveBefore = undefined; });
    await edit('next'); assert.deepEqual(await order(),m.frames);
    await edit('copy'); assert.deepEqual(await order(),[m.frames[0],m.frames[1],m.frames[1],m.frames[2]]);
    await edit('remove'); await edit('remove');
    assert.deepEqual(await order(),m.frames.slice(0,2));
    assert.equal(await page.locator('[data-edit=remove]').getAttribute('aria-disabled'),'true');
    await pick('[data-edit=insert]',png('blue.png',2));
    await page.waitForFunction(() => playing.data.count === 3 && frame === 2);
    assert.deepEqual(await order(),m.frames);
    await click('#undo'); await page.waitForFunction(() => playing.data.count === 2);
    await click('#redo'); await page.waitForFunction(() => playing.data.count === 3);
    assert.deepEqual(JSON.parse(await download('#exportPart')),partMotion);

    // 照片和动图分别取景；导出背景首帧不能含前景。两层可以各自单播和循环。
    await click('[data-tab=wall]'); await pick('#uploadBg',png('photo.png',0));
    await page.locator('#zoom').fill('173');
    await click('#browseMoving'); await click('[data-wall=snowfall]');
    await page.waitForFunction(() => wallPlaying.data.count === 6 && paused);
    const snow = await download('#gen');
    assert.equal(snow.toString('ascii',0x28,0x31),'167200918');
    assert(snow.includes('lua/bg6.png') && snow.includes('lua/m3.png') && !snow.includes('示例课'));
    const snowFile = JSON.parse(await download('#exportWall'));
    assert.deepEqual(snowFile,{kind:'wall',wall:{preset:'snowfall',frames:[],period:333,loop:false},dim:0});
    await click('[data-wall=starfall]');
    await pick('#uploadWall',{name:'long.gif',mimeType:'image/gif',buffer:long});
    await page.getByText(/从 18 帧中抽取 6 帧背景/).waitFor();
    assert.equal(await page.locator('#zoom').inputValue(),'100');
    assert.equal(await page.locator('#wallEdit [data-edit=copy]').getAttribute('aria-disabled'),'true');
    await page.locator('#zoom').fill('211');
    await click('#browseStill'); await click('#reusePhoto');
    assert.equal(await page.locator('#zoom').inputValue(),'173');
    const stillPack = await download('#gen');
    assert(!stillPack.includes('lua/bg2.png') && stillPack.includes('167200917'));
    await click('#browseMoving'); await click('#reuseWall');
    assert.equal(await page.locator('#zoom').inputValue(),'211');
    await pick('#uploadWall',{name:'bg.webp',mimeType:'image/webp',buffer:webp});
    await page.waitForFunction(() => wallPlaying?.data.count === 3);
    const walls = () => page.evaluate(() => wallPlaying.item.frames);
    const [redBg,greenBg,blueBg] = await walls();
    await click('#wallEdit [data-frame="1"]'); await click('#wallEdit [data-edit=prev]');
    assert.deepEqual(await walls(),[greenBg,redBg,blueBg]);
    await click('#wallEdit [data-edit=remove]');
    assert.deepEqual(await walls(),[redBg,blueBg]);
    await pick('#wallEdit [data-edit=insert]',png('new.png',1));
    await page.waitForFunction(() => wallFrame === 1 && wallPlaying.data.count === 3);
    assert.deepEqual(await walls(),[redBg,greenBg,blueBg]);
    assert.deepEqual(await order(),m.frames);
    const wallPixels = () => page.evaluate(() => [...ctxOf($('#pv')).getImageData(10,10,1,1).data]);
    assert((await wallPixels())[1] >= 250);
    await click('[data-tab=widgets]'); await click('[data-layer=custom1]'); await click('#frameEdit [data-frame="2"]');
    assert((await wallPixels())[1] >= 250); assert.deepEqual(await rgb(),[0,0,255]);
    await click('[data-tab=wall]');
    await page.locator('#wallSpeed').selectOption('250'); await page.locator('#wallMode').selectOption('loop');
    await page.locator('#dim').fill('15');
    const bg = await download('#exportBg');
    assert.deepEqual([bg.readUInt32BE(16),bg.readUInt32BE(20)],[336,480]);
    const raw = await page.evaluate(() => background(state.design.bg,images).toDataURL().split(',')[1]);
    assert(bg.equals(Buffer.from(raw,'base64')));
    const combo = await download('#exportCfg');
    const wallFile = await download('#exportWall'), wallData = JSON.parse(wallFile);
    assert.deepEqual(wallData,{kind:'wall',wall:JSON.parse(combo).design.bg.wall,dim:15});
    assert(!wallFile.includes('示例课') && !wallFile.includes('image/png') && !wallFile.includes('semesterStart'));
    assert(!wallFile.includes(JSON.parse(combo).design.bg.photo));
    await click('#clearWall'); await click('#browseMoving');
    await pick('#importWall',jsonFile(bytes));
    await page.getByText(/背景包导入失败/).waitFor();
    assert(await page.evaluate(() => !wallPlaying));
    // 背景包无需 ImageDecoder，白名单以外的附加内容不会传给下一位使用者。
    await page.evaluate(() => { window.ImageDecoder = undefined; });
    wallData.wall.hiddenPhoto = 'private';
    await pick('#importWall',jsonFile(Buffer.from(JSON.stringify(wallData))));
    await page.getByText(/已导入动态背景/).waitFor();
    assert((await download('#exportWall')).equals(wallFile));
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(combo));
    await pick('#uploadWall',Array.from({length:7},(_,i) => png(`${i}.png`,i%3)));
    await page.getByText(/一次最多选择 6 张图片/).waitFor();
    for (const change of [{period:199},{panX:-1},{frames:[m.frames[1],m.frames[2]]}]) {
      const bad = JSON.parse(combo); Object.assign(bad.design.bg.wall,change);
      await page.evaluate(() => { document.querySelector('#msg').textContent = ''; });
      await page.locator('#cfgFile').setInputFiles(jsonFile(Buffer.from(JSON.stringify(bad))));
      await page.getByText(/导入失败：/).waitFor();
    }
    await page.reload(); await page.waitForFunction(() => wallPlaying?.data.count === 3 && playing?.data.count === 3);
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(combo));
    await click('[data-tab=widgets]'); await click('[data-layer=custom1]');
    assert.deepEqual(JSON.parse(await download('#exportPart')),partMotion);
    await page.locator('#motionMode').selectOption('once'); await click('#playMotion');
    await page.waitForFunction(() => motionDone && wallFrame !== 0 && !paused);
    await click('#playMotion'); await click('#playMotion');
    await page.waitForFunction(() => wallFrame === 0);
    assert(await page.evaluate(() => motionDone && frame === 0 && !paused));

    // 单图做动作、组件往返、拆成透明帧、原地转换普通贴纸。
    await pick('#loadPerson',png('person.png',0));
    await page.waitForSelector('#splitPose');
    assert.equal(await page.locator('#pose').inputValue(),'breathe');
    await page.locator('#pose').selectOption('jump'); await click('#flip');
    const person = await download('#exportPart'), single = JSON.parse(person).component;
    assert(single.frames.length === 1 && single.flip && single.pose === 'jump' && !person.includes('image/jpeg') && !person.includes('示例课'));
    await click('#delDecor'); await page.locator('#partFile').setInputFiles(jsonFile(person));
    await page.waitForFunction(() => playing?.item.pose === 'jump' && playing.data.count === 12);
    const jumping = await download('#gen'); assert(jumping.includes('lua/m12.png') && jumping.includes('lua/bg3.png'));
    await click('#splitPose'); await page.waitForSelector('#frameEdit [data-frame="11"]');
    assert(await page.evaluate(() => paused && playing.item.pose === 'natural' && !playing.item.flip));
    assert(jumping.equals(await download('#gen')), '拆帧前后导出应逐字节不变');
    await edit('remove'); assert.equal((await order()).length,11);
    await click('#undo'); await page.waitForSelector('#frameEdit [data-frame="11"]');
    await click('#back'); await pick('#addImage',png('picture.png',2)); await click('#animateImage');
    await page.getByText(/已有动图贴纸/).waitFor();
    await click('#back'); await click('[data-layer=custom1]'); await click('#delDecor');
    assert((await download('#gen')).includes('lua/bg3.png'));
    await click('[data-layer=custom1]'); await click('#animateImage'); await page.waitForSelector('#splitPose');
    assert.equal(await page.locator('#pose').inputValue(),'breathe');
    await page.locator('#pose').selectOption('sway'); await click('[data-effect=fireflies]');
    await click('#splitPose'); await page.waitForSelector('#frameEdit [data-frame="11"]');
    await click('[data-tab=wall]'); await click('#clearWall');
    assert(await page.evaluate(() => !state.design.bg.wall && !wallPlaying && playing.data.count === 12));
    await replaceDraft(project);
    await click('[data-layer=custom1]');
    // 无原生解码器也能加载已拆帧组件、自己制作序列；导入失败不改变当前动图。
    await page.evaluate(() => { window.ImageDecoder = undefined; });
    await motionFile({name:'test.gif',mimeType:'image/gif',buffer:gif});
    await page.getByText(/当前浏览器无法拆分动图/).waitFor();
    await motionFile([png('10.png',2),png('2.png',1)]);
    await page.waitForFunction(() => playing.data.count === 2);
    assert.deepEqual(await rgb(), [0,255,0]);
    await click('#delDecor');
    await page.locator('#partFile').setInputFiles(jsonFile(bytes));
    await page.waitForSelector('[data-frame="2"]');
    await click('#back'); await page.locator('#partFile').setInputFiles(jsonFile(bytes));
    await page.getByText(/导入失败：每张表盘只能/).waitFor();
    const bad = JSON.parse(project); bad.design.decor[1].period = '100; return M';
    await page.locator('#cfgFile').setInputFiles(jsonFile(Buffer.from(JSON.stringify(bad))));
    await page.getByText(/导入失败：动图参数/).waitFor();
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(project));
    await replaceDraft(project);
    await page.emulateMedia({ reducedMotion:'no-preference' });
    await click('[data-layer=custom1]'); await page.locator('#motionMode').selectOption('once');
    await page.waitForFunction(() => frame > 0);
    await page.waitForFunction(() => paused && !frame);
    assert.deepEqual(await rgb(), [255,0,0]);

    // 用旧工程继续编辑。隐藏动图仍占一个名额，但不播放、不打包，恢复后保留原帧。
    assert.equal(await page.locator('#copyDecor').count(), 0);
    await click('[data-prop=on]');
    assert(await page.locator('#playMotion').isHidden() && !await page.locator('#frameEdit').count());
    const hidden = await download('#gen');
    assert(!hidden.includes('lua/m1.png') && hidden.toString('ascii',0x28,0x31) === '167200916');
    await click('#back'); assert(await page.locator('#addMotion').isHidden());
    await click('[data-toggle=custom1]'); await page.waitForSelector('[data-key=custom1]');
    assert((await download('#gen')).includes('lua/m3.png'));
    await click('[data-toggle=custom1]');
    await click('[data-layer=custom0]');
    await click('[data-align=maxX]'); await click('[data-align=maxY]');
    const pos = key => page.evaluate(k => [layer(k).x,layer(k).y], key);
    const original = await pos('custom0');
    await click('[data-prop=locked]'); await click('[data-prop=on]');
    const singleText = JSON.parse(await download('#exportPart')).component;
    assert(!('locked' in singleText) && !('on' in singleText) && singleText.text === '刚刚输入');
    await click('#copyDecor');
    assert(await page.evaluate(() => selected === 'custom2' && boxes.custom2 && !boxes.custom0 && !layer(selected).locked));
    await page.locator('#caption').fill('副本');
    for (const id of ['minX','minY','maxX','maxY','centerX','centerY']) {
      await click(`[data-align=${id}]`);
      assert(await page.evaluate(id => {
        const b = boxes.custom2, horizontal = id.endsWith('X');
        const value = id === 'centerX' ? 168 : id === 'centerY' ? Math.round((480-b.height)/2) : b[id];
        return layer('custom2')[horizontal ? 'x' : 'y'] === value;
      }, id), id);
    }
    const center = await pos('custom2');
    await page.locator('[data-prop=x]').fill('108'); await page.locator('[data-prop=y]').fill('308');
    await page.evaluate(() => scrollTo(0,0));
    const copyHandle = page.locator('[data-key=custom2]'), area = await page.locator('#handles').boundingBox();
    const copyBox = await copyHandle.boundingBox();
    const start = {x:copyBox.x+copyBox.width/2, y:copyBox.y+copyBox.height/2};
    const end = {x:area.x+area.width*.505, y:area.y+area.height*.505};
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', {type,touchPoints:point ? [point] : []});
    if (mobile) { await touch('touchStart', start); await touch('touchMove', end); }
    else { await page.mouse.move(start.x,start.y); await page.mouse.down(); await page.mouse.move(end.x,end.y); }
    await page.waitForSelector('#handles.snapX.snapY');
    if (mobile) await touch('touchEnd'); else await page.mouse.up();
    await page.waitForFunction(() => !drag && !$('#handles').className);
    assert.deepEqual(await pos('custom2'),center);
    await click('#undo'); await page.waitForFunction(() => layer('custom2').y === 308);
    assert.deepEqual(await pos('custom2'),[108,308]);
    await click('#redo'); await page.waitForFunction(() => layer('custom2').x === 168);
    await copyHandle.press('ArrowRight');
    const fixed = [169,center[1]]; assert.deepEqual(await pos('custom2'),fixed);
    await click('[data-prop=locked]');
    assert(await page.locator('[data-prop=x]').isDisabled() && await page.locator('[data-align=minX]').isDisabled());
    await click('#undo'); await page.waitForFunction(() => !layer('custom2').locked);
    assert.deepEqual(await pos('custom2'),fixed, '撤销锁定不能丢失上一笔键盘微调');
    await click('#redo'); await page.waitForFunction(() => layer('custom2').locked);
    await copyHandle.press('ArrowDown'); await page.mouse.move(end.x,end.y); await page.mouse.down();
    await page.mouse.move(start.x,start.y); await page.mouse.up();
    assert.deepEqual(await pos('custom2'),fixed);
    await click('#back'); await click('[data-layer=clock]'); await click('[data-align=minY]');
    await click('#back'); await click('[data-lock=clock]');
    await click('#resetLayout'); await click('[data-tab=templates]');
    await click('[data-template=minimal]');
    assert.deepEqual(await pos('clock'),[168,12]); assert.deepEqual(await pos('custom2'),fixed);
    assert.deepEqual(await pos('custom0'),original);

    // 移动原节点，跳过动图；手机路径另测没有 moveBefore 的旧浏览器。
    await click('[data-tab=widgets]');
    if (mobile) await page.evaluate(() => { $('#artLayers').moveBefore = undefined; });
    const top = await page.locator('[data-layer=custom2]').elementHandle();
    const moveDown = '#artLayers .layer:first-child [data-shift=down]';
    await click(moveDown);
    assert(await top.evaluate(el => el === document.querySelector('[data-layer=custom0]') &&
      el.parentElement.querySelector('[data-shift=down][aria-disabled=true]') === document.activeElement));
    assert(await page.evaluate(() => layer('custom0').text === '副本' && layer('custom1').kind === 'motion' &&
      layer('custom2').text === '刚刚输入' && !boxes.custom2 && boxes.custom0));
    await click('[data-layer=custom0]'); await click('#undo');
    await page.waitForFunction(() => selected === 'custom2' && $('#caption').value === '副本');
    await click('#redo'); await page.waitForFunction(() => selected === 'custom0' && $('#caption').value === '副本');
    await click('#back'); await click('#artLayers .layer:last-child [data-shift=up]');
    assert(await page.evaluate(() => layer('custom2').text === '副本' && layer('custom2').locked));
    await click(moveDown);
    const saved = await download('#exportCfg');
    await page.reload(); await page.waitForSelector('[data-key=custom0]');
    assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(saved));
    await replaceDraft(saved);
    await click('[data-layer=custom0]'); await click('[data-prop=locked]'); await click('#undo');
    await page.waitForFunction(() => selected === 'custom0' && $('#caption').value === '副本' && layer(selected).locked);
    await click('[data-tab=widgets]'); await click('[data-lock=custom0]');
    assert(!await page.evaluate(() => layer('custom0').locked));
    await replaceDraft(saved);
    for (const prop of ['on','locked']) {
      const bad = JSON.parse(saved); bad.design.decor[0][prop] = 'false';
      await page.locator('#cfgFile').setInputFiles(jsonFile(Buffer.from(JSON.stringify(bad))));
      await page.getByText(/导入失败：工程中的背景或组件参数无效/).waitFor();
      assert.deepEqual(JSON.parse(await download('#exportCfg')),JSON.parse(saved));
    }
    await click('[data-layer=custom1]'); await click('#delDecor');
    await pick('#addImage',png('copy.png',1)); await click('#copyDecor');
    assert(await page.evaluate(() => selected === 'custom3' && layer(selected).data === layer('custom2').data));
    await click('[data-prop=locked]'); await click('[data-prop=on]'); await click('#animateImage');
    await page.waitForFunction(() => layer('custom3').kind === 'motion' && !playing);
    await click('[data-prop=on]'); await page.waitForSelector('#splitPose');
    assert(await page.locator('[data-prop=locked]').isChecked());
    await click('#back'); await click('#addBadge'); await click('#copyDecor');
    await page.locator('#badgeSource').selectOption('weekday');
    assert(await page.evaluate(() => layer('custom4').source === 'clock' && layer('custom5').source === 'weekday'));
    assert(await page.locator('#copyDecor').isDisabled());
    await click('#back');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => { window.KebiaoApp = { saveFile: () => 'ERR:无法写入' }; });
    await click('#gen');
    await page.getByText('保存失败：无法写入', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`✓ ${width}px：离线生成、模板、撤销、校验、组件隐私、草稿恢复、保存失败、动图与双层播放、帧编辑、隐藏、锁定、复制、排序、对齐、拖动吸附与导出`);
  }
} finally { await browser.close(); }
