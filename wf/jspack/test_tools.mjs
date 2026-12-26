// 运行 bundle 后直接打开离线文件；字体真文件分支只使用测试者明确提供的已授权字体。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
const url = new URL('../../out/kebiao-app.html',import.meta.url).href;
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'});
const json = data => ({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
const font = process.env.STUDIO_TEST_FONT;
// 独立解出实际下载包的 BGRA 封面，对比页面里真正显示的画布，而不是再调用一次 compose。
function cover(bytes) {
  assert.equal(bytes.readUInt32LE(0x10),0x800);
  const start = bytes.readUInt32LE(0x20), end = start + 12 + bytes.readUInt32LE(start+8);
  const pixels = Buffer.alloc(336*480*4);
  let offset = 0;
  for (let p=start+20;p<end;p+=5) {
    const [n,b,g,r,a] = bytes.subarray(p,p+5);
    pixels.fill(Buffer.from([r,g,b,a]),offset,offset+n*4); offset+=n*4;
  }
  assert.equal(offset,pixels.length); return pixels;
}
try {
  for (const width of [1366,390]) {
    const mobile = width<800, errors = [];
    const page = await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
    await page.clock.setFixedTime(new Date('2026-12-24T20:08:00+08:00'));
    await page.goto(url); await page.waitForSelector('[data-key=clock]');
    const el = selector => page.locator(selector);
    const click = selector => mobile ? el(selector).tap() : el(selector).click();
    const pick = async (selector,file) => {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'),click(selector)]);
      await picker.setFiles(file);
    };
    const download = async selector => {
      const [file] = await Promise.all([page.waitForEvent('download'),click(selector)]);
      return readFile(await file.path());
    };
    const wait = fn => page.waitForFunction(fn);
    const prop = (k,v) => el('#edit-'+k).fill(String(v));
    const preview = () => page.evaluate(()=>{
      const pixels = document.querySelector('#pv').getContext('2d').getImageData(0,0,336,480).data;
      let s=''; for(let i=0;i<pixels.length;i+=8192) s+=String.fromCharCode(...pixels.subarray(i,i+8192));
      return btoa(s);
    });
    const checkCover = async () => {
      const bytes=await download('#gen'); assert(cover(bytes).equals(Buffer.from(await preview(),'base64')),'包内封面像素与网页不同');
      return bytes;
    };
    const snapshot = () => page.evaluate(()=>JSON.stringify(state));
    const pos = () => page.evaluate(()=>boxes.custom0.members.map(({x,y,width,height})=>[x,y,width,height]));
    const stamp = async color => ({name:'stamp.png',mimeType:'image/png',buffer:Buffer.from(await page.evaluate(color=>{
      const c = document.createElement('canvas'); c.width=200; c.height=100;
      const x = c.getContext('2d'); x.fillStyle=color; x.fillRect(0,0,200,100); x.fillStyle='#ffffff'; x.fillRect(0,0,100,50);
      return c.toDataURL().split(',')[1];
    },color),'base64')});
    const dragBy = async (target,dx,dy) => {
      const r = await el(target).boundingBox(), x=r.x+r.width/2, y=r.y+r.height/2;
      if (mobile) {
        const cdp=await page.context().newCDPSession(page);
        const send = (type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
        await send('touchStart',{x,y});
        for (let i=1;i<=6;i++) {
          await page.waitForTimeout(32); await send('touchMove',{x:x+i*dx/6,y:y+i*dy/6});
        }
        await page.waitForTimeout(125); await send('touchEnd'); await cdp.detach();
      } else {
        await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+dx,y+dy,{steps:5}); await page.mouse.up();
      }
    };
    await click('[data-tab=widgets]'); await pick('#addImage',await stamp('#ee4433')); await el('#imageCrop').waitFor();
    await prop('zoom',125); await prop('panX',41); await prop('opacity',81);
    const original=await checkCover();
    await click('[data-turn="90"]'); assert.equal(await el('#edit-angle').inputValue(),'90');
    assert.deepEqual(await page.evaluate(()=>[boxes.custom0.width,boxes.custom0.height,boxes.custom0.y]),[54,108,167]);
    const upright=await checkCover(); assert(!upright.equals(original));
    await click('[data-turn="0"]'); assert(original.equals(await checkCover()));
    await prop('angle',-32); const rotated=await checkCover(), projectBefore=await snapshot();
    const historyBefore=await page.evaluate(()=>past.length);
    await page.evaluate(()=>scrollTo(0,0));
    const fit=(await el('#handles').boundingBox()).width;
    await el('#viewZoom').selectOption('3');
    const mag=(await el('#handles').boundingBox()).width;
    assert(Math.abs(mag/fit-3)<.07,`缩放 ${fit} → ${mag}`);
    await click('#panMode'); const top=await el('#stageView').evaluate(view=>view.scrollTop);
    await dragBy('#stageView',-27,-41); await page.waitForFunction(v=>$('#stageView').scrollTop>v+5,top);
    await click('#panMode'); assert.equal(await snapshot(),projectBefore); assert.equal(await page.evaluate(()=>past.length),historyBefore);
    assert(rotated.equals(await download('#gen')),'缩放和平移不改变导出');
    await el('#viewZoom').selectOption('2'); await page.evaluate(()=>scrollTo(0,0));
    const unit=(await el('#handles').boundingBox()).width/336;
    await dragBy('[data-key=custom0]',28*unit,22*unit);
    await wait(()=>!drag && layer('custom0').x >= 195 && layer('custom0').x <= 197);
    await click('#undo'); await wait(()=>layer('custom0').x===168); assert.equal(await snapshot(),projectBefore);
    await el('#viewZoom').selectOption('1');
    await pick('#replaceImage',await stamp('#11bb66'));
    const item = JSON.parse(projectBefore).design.decor[0];
    await page.waitForFunction(src=>layer('custom0').data!==src,item.data);
    const replaced = JSON.parse(await snapshot()).design.decor[0];
    assert.deepEqual({...replaced,data:item.data},item); assert(!rotated.equals(await checkCover()));
    await click('#undo'); await page.waitForFunction(src=>layer('custom0').data===src,item.data);
    await click('#redo'); await page.waitForFunction(src=>layer('custom0').data===src,replaced.data);
    await click('#back'); await click('#addText'); await el('#caption').fill('Hello'); await prop('y',312);
    await click('#back'); await click('#addBadge'); await el('#badgeSource').selectOption('week'); await prop('y',346);
    await click('#back'); await click('#groupTools summary'); for (let i=0;i<3;i++) await click('#member'+i);
    await click('#makeGroup'); await click('[data-align=minY]'); await click('[data-align=maxX]');
    const fixed=await pos(), beforeEdit=await snapshot();
    await click('[data-member="1"]'); assert(await el('#collectPart').isHidden()); await click('#back');
    assert.equal(await snapshot(),beforeEdit,'只打开成员不能重写组合参考坐标');
    await click('[data-member="1"]'); await el('#caption').fill('Studio'); await prop('angle',22);
    assert.deepEqual((await pos())[0],fixed[0]); assert.deepEqual((await pos())[2],fixed[2]);
    await click('#undo'); await wait(()=>memberIndex===1 && !editItem().angle); await click('#redo'); await wait(()=>memberIndex===1 && editItem().angle===22);
    await click('#back'); await click('[data-member="0"]'); await prop('x',150); await prop('y',207);
    await page.evaluate(()=>scrollTo(0,0));
    const k=(await el('#handles').boundingBox()).width/336;
    await dragBy('[data-key=custom0]',-36*k,-22*k); await wait(()=>!drag && editItem().x<=115);
    assert.deepEqual((await pos())[2],fixed[2]);
    await pick('#replaceImage',await stamp('#3333ff')); await page.waitForFunction(src=>editItem().data!==src,replaced.data);
    assert.deepEqual((await pos())[2],fixed[2]); assert.equal(await el('#edit-angle').inputValue(),'-32');
    await click('#back'); await click('[data-member="2"]'); assert.equal(await el('#edit-angle').count(),0);
    await el('#badgeSource').selectOption('date'); await click('#back'); await click('[data-prop=locked]');
    assert(await el('[data-member="0"]').isDisabled()); await click('[data-prop=locked]');
    const groupPack=await checkCover(), groupJSON=JSON.parse(await download('#exportPart'));
    assert(groupJSON.component.parts[0].angle===-32 && groupJSON.component.parts[2].source==='date');
    await click('#collectPart'); await wait(()=>$('#assetCount').textContent==='1'); await click('#ungroup');
    assert(groupPack.equals(await checkCover()),'组内编辑后拆开不改变导出');
    await click('[data-tab=wall]'); await click('#collectBg'); await wait(()=>$('#assetCount').textContent==='2');
    await click('#library summary'); await click('.assetRow:last-child .assetEdit');
    await el('.assetName').fill('   '); await click('.assetSave'); assert.equal(await el('.assetName').getAttribute('aria-invalid'),'true');
    await el('.assetName').fill('收藏 <图文>'); await el('.assetCategory').selectOption('新建分类'); await el('.assetNewCategory').fill('星夜');
    await click('.assetSave'); await page.getByText('收藏 <图文>',{exact:true}).waitFor();
    await el('#assetFilter').selectOption('星夜'); assert.equal(await el('.assetUse').count(),1);
    await click('.assetEdit'); await el('.assetName').fill('撤掉'); await click('.assetEditCancel');
    assert.equal(await el('.assetTitle').innerText(),'收藏 <图文>');
    await page.reload(); await wait(()=>boxes.custom2); await click('#library summary'); await el('#assetFilter').selectOption('星夜');
    await click('.assetUse'); await wait(()=>layer('custom3')?.kind==='group'); await click('#delDecor');
    assert(groupPack.equals(await checkCover()));
    await click('#library summary'); await el('#assetFilter').selectOption('全部分类'); await click('.assetRow:first-child .assetEdit');
    await el('.assetCategory').selectOption('星夜'); await click('.assetSave'); await wait(()=>!$('.assetSave'));
    await el('#assetFilter').selectOption('星夜'); assert.equal(await el('.assetUse').count(),2);
    await click('.assetRow:first-child .assetEdit'); await el('.assetCategory').selectOption(''); await click('.assetSave');
    await wait(()=>!$('.assetSave')); assert.equal(await el('.assetUse').count(),1);
    await click('#library summary'); await click('[data-layer=clock]'); assert.equal(await el('#edit-angle').count(),0);
    await click('#fontTools summary'); assert(await el('#importFont').isDisabled()); await click('#fontRights');
    const prev=await snapshot(); await pick('#importFont',{name:'broken.ttf',mimeType:'font/ttf',buffer:Buffer.alloc(25)});
    await page.getByText(/请选择有效的 TTF/).waitFor(); assert.equal(await snapshot(),prev); assert(await el('#importFont').isDisabled());
    if (font) {
      const name='my-authorized-font.ttf',buffer=await readFile(font), faceFile={name,mimeType:'font/ttf',buffer};
      await click('#fontRights'); await pick('#importFont',faceFile); await wait(()=>!!state.design.clock.fontId);
      const custom=await checkCover(); assert(!custom.equals(groupPack));
      const part=await download('#exportPart'), cfg=await download('#exportCfg');
      assert.match(JSON.parse(part).component.fontId,/^[a-f0-9]{64}$/);
      for (const data of [custom,part,cfg]) assert(!data.includes(name) && !data.includes(buffer) && !data.includes(buffer.toString('base64')));
      // 另一份干净的浏览器存储只能读到标识，不能用默认字形偷偷生成。
      const fresh=await browser.newPage(); fresh.setDefaultTimeout(6000);
      await fresh.goto(url); await fresh.waitForSelector('[data-key=clock]');
      await fresh.locator('#cfgFile').setInputFiles(json(JSON.parse(cfg)));
      await fresh.locator('#fontAlert').waitFor(); await fresh.locator('#gen').click();
      await fresh.locator('#msg.error').filter({hasText:'缺少本机字体'}).waitFor();
      await fresh.locator('[data-layer=clock]').click(); await fresh.locator('#fontFace').selectOption('light');
      assert(await fresh.locator('#fontAlert').isHidden()); await fresh.close();
      await page.reload(); await wait(()=>boxes.clock && localFonts.size===1); assert(custom.equals(await checkCover()));
      await click('[data-tab=widgets]'); await click('[data-layer=clock]'); await click('#fontTools summary');
      await click('#removeFont'); await click('#removeFont'); await el('#fontAlert').waitFor();
      await click('#gen'); await page.locator('#msg.error').filter({hasText:'缺少本机字体'}).waitFor();
      await click('[data-prop=on]'); assert(await el('#fontAlert').isHidden()); await checkCover(); await click('[data-prop=on]');
      await click('#fontTools summary'); await click('#fontRights'); await pick('#importFont',faceFile);
      await wait(()=>localFonts.size===1 && $('#fontAlert').hidden); assert(custom.equals(await checkCover()));
      await el('#fontFace').selectOption('bold'); assert(groupPack.equals(await checkCover()));
      await el('#fontFace').selectOption('local:'+JSON.parse(part).component.fontId);
      await wait(()=>!!state.design.clock.fontId); assert(custom.equals(await checkCover()));
    }
    for (const patch of [{angle:181},{angle:1.2},{angle:'45'},{fontId:'other-font'}]) {
      const invalid = structuredClone(groupJSON); Object.assign(invalid.component.parts[1],patch);
      const saved=await snapshot(); await el('#partFile').setInputFiles(json(invalid)); await page.getByText(/导入失败/).waitFor();
      assert.equal(await snapshot(),saved); await page.evaluate(()=>{ $('#msg').textContent=''; });
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]); await page.close();
    console.log(`✓ ${width}px：缩放与平移、旋转、换图、组内编辑、素材分类、字体校验${font ? '及本机字体导入与重连' : '（未提供授权字体，跳过真文件）'}`);
  }
} finally { await browser.close(); }
