// 从离线 HTML 实际入口操作，文件和 IndexedDB 都在独立的浏览器上下文中。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});
const file = data => ({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
try {
  for (const width of [1366,390]) {
    const mobile = width < 800, errors = [];
    const page = await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    page.setDefaultTimeout(5500);
    page.on('pageerror',e => errors.push(e.message));
    page.on('request',r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.clock.setFixedTime(new Date('2026-12-24T20:08:00+08:00'));
    await page.goto(url);
    const el = selector => page.locator(selector);
    const click = selector => mobile ? el(selector).tap() : el(selector).click();
    const wait = fn => page.waitForFunction(fn);
    const prop = (name,value) => el('#edit-'+name).fill(String(value));
    const download = async selector => {
      const [result] = await Promise.all([page.waitForEvent('download'),click(selector)]);
      return readFile(await result.path());
    };
    const project = async () => JSON.parse(await download('#exportCfg'));
    const importProject = async data => {
      await el('#cfgFile').setInputFiles(file(data));
      await click('#discardDraft'); await page.getByText(/已导入工程/).waitFor();
    };
    const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const initial = await project();
    const photo = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 240; c.height = 120;
      const x = c.getContext('2d'); x.fillStyle = 'red'; x.fillRect(0,0,120,120); x.fillStyle = '#00ff00'; x.fillRect(120,0,120,120);
      return c.toDataURL('image/png');
    });
    const addImage = async btn => {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'),click(btn)]);
      await picker.setFiles({name:'stamp.png',mimeType:'image/png',buffer:Buffer.from(photo.split(',')[1],'base64')});
    };
    await click('[data-tab=wall]'); await addImage('#uploadBg'); await wait(() => state.design.bg.id === 'photo');
    await click('[data-bg=moon]'); await click('#collectBg');
    await wait(() => $('#assetCount').textContent === '1');
    await click('[data-tab=widgets]'); await click('[data-layer=clock]');
    await el('#fontFace').selectOption('mono'); await prop('opacity',82);
    const clock = JSON.parse(await download('#exportPart')).component;
    assert.equal(clock.face,'mono'); assert.equal(clock.opacity,82);
    await click('#back'); await click('#addShape');
    await click('#shape-line'); await prop('height',6); await click('#shape-ellipse'); await click('#shape-rect');
    await el('#shape-rect').press('ArrowRight'); await el('#edit-radius').waitFor();
    await prop('size',217); await prop('height',94); await prop('radius',26); await prop('opacity',51);
    await noOverflow(); await click('#back'); await click('#addText');
    await el('#caption').fill('今天 · Hello'); await el('#fontFace').selectOption('serif'); await prop('opacity',70);
    await click('#back'); await addImage('#addImage'); await el('#imageCrop').waitFor();
    assert(await el('#edit-panX').isDisabled() && await el('#edit-panY').isDisabled());
    await el('#imageCrop').selectOption('circle'); assert(await el('#edit-panY').isDisabled());
    await prop('zoom',200); await prop('panX',100); await prop('panY',25); await prop('opacity',60); await noOverflow();
    const withCrop = await project(), image = withCrop.design.decor[2];
    assert.equal(image.data,photo); assert.equal(image.crop,'circle');
    const shared = JSON.parse(await download('#exportPart')).component;
    assert(!('crop' in shared) && shared.data !== photo && shared.opacity === 60);
    // 检查实际下载的单组件 PNG，而非只比较配置：裁去的红色半边不能留在分享文件中。
    assert.deepEqual(await page.evaluate(async src => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img,0,0);
      const px = x.getImageData(0,0,c.width,c.height).data;
      return [c.width,c.height,px[3],px.some((v,i) => i%4 === 0 && v !== 0),...x.getImageData(54,54,1,1).data];
    },shared.data),[108,108,0,false,0,255,0,255]);
    await click('#resetCrop'); assert.equal(await el('#imageCrop').inputValue(),'original');
    await click('#undo'); await wait(() => $('#imageCrop')?.value === 'circle');
    await click('#animateImage'); await el('#splitPose').waitFor();
    assert(await page.evaluate(() => playing.item.opacity === 60 && playing.data.count === 12 && boxes.custom2.height === 108));
    const moving = await download('#gen'); await click('#splitPose');
    await page.waitForSelector('#frameEdit [data-frame="11"]');
    assert(moving.equals(await download('#gen')),'带透明度拆帧不能重复压低透明度');
    await importProject(withCrop); await click('#addBadge'); await el('#badgeSource').selectOption('week');
    await el('#fontFace').selectOption('light'); await prop('opacity',64); await click('#back');
    const flat = await download('#gen');
    await click('[data-lock=custom0]'); await click('[data-toggle=custom1]'); await click('#groupTools summary');
    assert(await el('#member0').isDisabled() && await el('#member1').isDisabled());
    await click('[data-lock=custom0]'); await click('[data-toggle=custom1]');
    for (const i of [0,1,2,3]) await click('#member'+i);
    assert.equal(await el('.groupMember').count(),4);
    await click('#makeGroup'); await el('#ungroup').waitFor();
    assert.equal(await el('.groupMember').count(),0);
    assert(await el('#copyDecor').isDisabled()); assert(await el('#semester').isVisible());
    assert(flat.equals(await download('#gen')), '原地组合不能改变封面、读数或静态层');
    await page.evaluate(() => scrollTo(0,0));
    const box = await el('[data-key=custom0]').boundingBox();
    const start = {x:box.x + box.width/2, y:box.y + box.height/2}, end = {x:start.x+14,y:start.y-24};
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      const touch = (type,...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      // 模拟连续拖动；直接瞬移再松手会让 Chrome 抑制下一次 tap 的 click。
      await touch('touchStart',start);
      for (let i=1; i<=5; i++) {
        await page.waitForTimeout(30);
        await touch('touchMove',{x:start.x+(end.x-start.x)*i/5,y:start.y+(end.y-start.y)*i/5});
      }
      // 到达目标后停稳再抬手，避免合成的快速甩动吞掉后续「撤销」的 click。
      await page.waitForTimeout(125);
      await touch('touchEnd');
      await cdp.detach();
    } else {
      await page.mouse.move(start.x,start.y); await page.mouse.down(); await page.mouse.move(end.x,end.y); await page.mouse.up();
    }
    await wait(() => !drag && layer('custom0').x > 168 && layer('custom0').y < 190);
    await click('#undo'); await wait(() => layer('custom0').y === 190 && !drag);
    assert(flat.equals(await download('#gen')),'拖动组合再撤销应恢复原始包');
    await click('[data-align=maxX]'); await click('[data-align=maxY]');
    const grouped = await project(), group = grouped.design.decor[0];
    assert.equal(group.parts.length,4); assert.equal(grouped.design.decor.length,1);
    const moved = await download('#gen'); assert(!flat.equals(moved));
    const part = await download('#exportPart');
    assert(!part.includes(photo) && !part.includes('image/jpeg') && !part.includes('semesterStart'));
    await click('#collectPart'); await wait(() => $('#assetCount').textContent === '2');
    await click('#collectPart'); await page.getByText(/无需重复添加/).waitFor();
    await click('[data-prop=locked]'); assert(await el('#ungroup').isDisabled());
    await click('[data-prop=on]'); assert(!(await download('#gen')).includes('lua/b1_1.png'));
    await click('[data-prop=on]'); await click('[data-prop=locked]'); await click('#ungroup');
    assert(moved.equals(await download('#gen')), '靠边对齐后拆开不应偏移');
    await click('#undo'); await wait(() => state.design.decor[0].kind === 'group');
    await page.reload(); await wait(() => boxes.custom0 && $('#assetCount').textContent === '2');
    assert.deepEqual((await project()).design.decor,[{...group,locked:false,on:true}]);
    await click('[data-tab=widgets]'); await click('[data-layer=custom0]'); await click('#delDecor');
    await el('#partFile').setInputFiles(file(JSON.parse(part))); await el('#ungroup').waitFor();
    assert(moved.equals(await download('#gen')), '分享组件重新导入后可见像素和读数一致');
    await click('#delDecor'); await click('#library summary'); await page.waitForSelector('.assetUse');
    await click('.assetRow:first-child .assetUse'); await el('#ungroup').waitFor();
    // 素材和单个组件不带原来各项的显示、锁定开关，本机收藏仍能重新取景。
    const reusable = {...group,parts:group.parts.map(({on,locked,...part}) => part)};
    assert.deepEqual((await project()).design.decor,[reusable]);
    await click('#library summary'); await click('.assetRow:first-child .assetUse');
    await page.getByText(/最多添加 6 个自制组件/).waitFor();
    assert.equal((await project()).design.decor.length,1); await click('#library summary');
    await importProject(initial); await click('#library summary'); await click('.assetRow:last-child .assetUse');
    await wait(() => state.design.bg.id === 'moon');
    const clean = await project(); assert(!clean.design.bg.photo && !clean.design.decor.length && !JSON.stringify(clean).includes('今天'));
    await click('#library summary'); await click('.assetRow:first-child .assetRemove'); await noOverflow();
    await click('.assetRow:first-child .assetCancel'); assert.equal(await el('.assetUse').count(),2);
    await click('.assetRow:first-child .assetRemove'); await click('.assetRow:first-child .assetRemove');
    await wait(() => $('#assetCount').textContent === '1');
    await page.reload(); await wait(() => $('#assetCount').textContent === '1');
    // 用完整工程和组件文件分别尝试错误参数。失败不改变当前设计和素材库。
    for (const [i,patch] of [[0,{radius:161}],[0,{opacity:101}],[1,{face:'bogus'}],[2,{zoom:99}],[2,{crop:'unknown'}],[3,{kind:'group',parts:[]}],[1,{on:false}]]) {
      const invalid = JSON.parse(JSON.stringify(grouped)); Object.assign(invalid.design.decor[0].parts[i],patch);
      await el('#cfgFile').setInputFiles(file(invalid));
      await page.getByText(/导入失败/).waitFor();
      assert.deepEqual(await page.evaluate(() => state),clean);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem(STORAGE))),clean);
      await page.evaluate(() => { $('#msg').textContent = ''; });
    }
    await el('#partFile').setInputFiles(file({kind:'group',component:{...group,parts:[group,group]}}));
    await page.getByText(/组合只能包含/).waitFor(); assert.deepEqual(await project(),clean);
    // 复制两项组合后拆开副本，不能改变原组的坐标、成员或层级。
    const pair = {...group,parts:group.parts.slice(0,2)};
    await el('#partFile').setInputFiles(file({kind:'group',component:pair})); await el('#ungroup').waitFor();
    const source = (await project()).design.decor[0];
    await click('#copyDecor'); await click('[data-align=minY]'); await click('#ungroup');
    const copied = (await project()).design.decor;
    assert.deepEqual(copied[0],source); assert.deepEqual(copied.slice(1).map(i => i.kind),['shape','text']);
    assert.equal(copied[1].y,12); await click('[data-tab=wall]');
    await page.evaluate(() => { Object.defineProperty(window,'indexedDB',{value:undefined}); });
    await click('#collectBg'); await page.getByText(/本机素材库不可用/).waitFor();
    assert.equal((await download('#gen')).readUInt32LE(0x10),0x800);
    assert.deepEqual(errors,[]); await page.close();
    console.log(`✓ ${width}px：字体、裁剪分享与还原、动图透明度、基础图形、组合与拆开、素材库跨工程复用、删除与异常隔离`);
  }
} finally { await browser.close(); }
