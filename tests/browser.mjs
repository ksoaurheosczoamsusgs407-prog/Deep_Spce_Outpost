// Optional browser acceptance harness; runtime and npm test need no dependencies.
// npm install --no-save playwright ; npm run test:browser (installed Chrome).
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createServer } from '../server/index.js';
const moduleName = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(moduleName ? pathToFileURL(moduleName).href : 'playwright');
const output = process.env.QA_OUTPUT || path.join(os.tmpdir(),'deep-space-outpost-qa');
await mkdir(output,{recursive:true});
let wallTime = 0;
const server = createServer({now:()=>wallTime,scenarioOptions:{targetPosition:[800,600,200]}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({headless:true,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{channel:'chrome'})});
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(url);await page.waitForFunction(()=>document.querySelector('#connection').textContent.includes('运行中'));
  assert.match(await page.title(),/深空前哨/);
  assert.equal(await page.locator('h1').textContent(),'深空前哨');
  const read=()=>page.evaluate(async()=>await(await fetch('/api/state')).json());
  const waitPaused=()=>page.waitForFunction(()=>document.querySelector('#pause').textContent==='恢复');
  await page.locator('#guide-close').click();
  await page.locator('#guide-action').click();await waitPaused();
  await page.waitForFunction(()=>document.querySelector('#guide-title').textContent.startsWith('1 / 6'));
  await page.screenshot({path:path.join(output,'desktop-observation.png'),fullPage:true});
  await page.locator('#map-tab').click();assert.equal(await page.locator('#prediction-time').isDisabled(),true);
  assert.equal(await page.locator('.record-row').count(),0);
  await page.locator('#observe-tab').click();
  // Recover an aim direction solely from the same visible optical projection the player sees.
  async function aimVisibleTarget(tab=page){
    const s=await tab.evaluate(async()=>await(await fetch('/api/state')).json()),a=s.aim.azimuth*Math.PI/180,e=s.aim.elevation*Math.PI/180;
    assert.ok(s.view.visible,'target is visually discoverable');
    const f=[Math.cos(e)*Math.cos(a),Math.cos(e)*Math.sin(a),Math.sin(e)],r=[-Math.sin(a),Math.cos(a),0],u=[-Math.sin(e)*Math.cos(a),-Math.sin(e)*Math.sin(a),Math.cos(e)];
    const d=f.map((v,i)=>v+s.view.target.x*Math.tan(Math.PI/6)*r[i]-s.view.target.y*Math.tan(Math.PI/6)*u[i]);
    const yaw=((Math.atan2(d[1],d[0])*180/Math.PI)%360+360)%360,pitch=Math.atan2(d[2],Math.hypot(d[0],d[1]))*180/Math.PI;
    await tab.locator('#aim-azimuth').fill(String(yaw));
    await tab.waitForTimeout(200); // Allow a poll while the second field is still being edited.
    await tab.locator('#aim-elevation').fill(String(pitch));
    assert.equal(await tab.locator('#aim-azimuth').inputValue(),String(yaw));
    await tab.locator('#aim-form button').click();
    await tab.waitForFunction(()=>document.querySelector('#aim-status').textContent.includes('已对准'));
  }
  async function command(value){
    const count=await page.locator('#terminal-output>div').count();
    await page.locator('#terminal-input').fill(value);await page.locator('#terminal-form button').click();
    await page.waitForFunction(n=>document.querySelector('#terminal-output').children.length>=n+2,count);
    assert.notEqual(await page.locator('#terminal-output>div').last().getAttribute('class'),'terminal-error',value);
    return await page.locator('#terminal-output>div').last().textContent();
  }
  async function measurePoint(n){
    await aimVisibleTarget();await page.locator(n===1?'#guide-action':'#measure').click();
    await page.waitForFunction(n=>document.querySelector('#measurement-select').options.length===n,n);
    await page.locator('#load-measurement').click();
    await command(`x${n} = d*cos(phi)*cos(theta)`);await command(`y${n} = d*cos(phi)*sin(theta)`);await command(`z${n} = d*sin(phi)`);await command(`t${n} = tObs`);
    await command(`map add OBJ-001 x${n} y${n} z${n}`);
    assert.equal(await page.locator('.record-row').count(),n);
  }
  await aimVisibleTarget();await page.locator('#zero-azimuth').click();await page.locator('#zero-elevation').click();
  await page.waitForFunction(()=>document.querySelector('#azimuth-reading').textContent==='0'&&document.querySelector('#elevation-reading').textContent==='0');
  await measurePoint(1);
  assert.match(await page.locator('#guide-title').textContent(),/换算 X/);
  await page.locator('#guide-close').click();
  assert.match(await page.locator('.record-row').textContent(),/800, 600, 200/);
  async function advanceTo(ms){await page.locator('#pause').click();await page.waitForFunction(()=>document.querySelector('#pause').textContent==='暂停');wallTime=ms;await read();await page.locator('#pause').click();await waitPaused();}
  await advanceTo(10000);await measurePoint(2);
  assert.match(await page.locator('.record-row').nth(1).textContent(),/600, 500, 150/);
  for(const axis of ['x','y','z'])await command(`v${axis} = (${axis}2-${axis}1)/(t2-t1)`);
  assert.equal(await command('vx'),'-20');assert.equal(await command('vy'),'-10');assert.equal(await command('vz'),'-5');
  for(const axis of ['x','y','z'])await command(`${axis}(t) = ${axis}2 + v${axis}*(t-t2)`);
  await command('map bind OBJ-001 x y z');await page.locator('#map-tab').click();
  const beforePrediction=await read();await page.locator('#prediction-time').fill('20');
  assert.match(await page.locator('#prediction-result').textContent(),/400, 400, 100/);
  assert.equal((await read()).time,beforePrediction.time,'prediction never advances real time');
  await page.locator('#connect-points').check();
  await page.screenshot({path:path.join(output,'desktop-prediction.png'),fullPage:true});
  // Orbit and zoom are camera-only actions.
  const canvas=page.locator('#starmap'),box=await canvas.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+45,box.y+box.height/2+25);await page.mouse.up();await page.mouse.wheel(0,-150);
  assert.equal((await read()).time,10);
  await page.locator('#observe-tab').click();await advanceTo(20000);await measurePoint(3);
  assert.match(await page.locator('.record-row').nth(2).textContent(),/400, 400, 100/);
  await command('x(t) = 999');await page.locator('#map-tab').click();
  assert.match(await page.locator('#prediction-result').textContent(),/999, 400, 100/);
  const unchanged=await read();assert.equal(unchanged.time,20);assert.deepEqual(unchanged.stationVelocity,[5,3,0]);
  await command('x(t) = x2 + vx*(t-t2)');
  // Form import/edit/delete is independent from terminal import.
  await page.locator('#record-target').fill('MANUAL');await page.locator('#record-x').fill('12');await page.locator('#record-y').fill('34');await page.locator('#record-z').fill('56');await page.locator('#record-time').fill('7');await page.locator('#save-record').click();
  assert.equal(await page.locator('.record-row').count(),4);
  await page.locator('.record-row').last().getByRole('button',{name:/编辑/}).click();await page.locator('#record-x').fill('13');await page.locator('#save-record').click();assert.match(await page.locator('.record-row').last().textContent(),/13, 34, 56/);
  await page.locator('.record-row').last().getByRole('button',{name:/删除/}).click();assert.equal(await page.locator('.record-row').count(),3);
  await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.record-row').length===3);
  await page.locator('#map-tab').click();await page.locator('#map-target').selectOption('OBJ-001');assert.match(await page.locator('#prediction-result').textContent(),/400, 400, 100/);
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(output,'mobile-map.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'mobile layout has no horizontal overflow');
  await page.locator('#observe-tab').click();await page.screenshot({path:path.join(output,'mobile-observation.png'),fullPage:true});
  await page.locator('#help').click();assert.equal(await page.locator('#help-dialog').isVisible(),true);await page.locator('#close-help').click();
  await page.locator('.record-row').first().getByRole('button',{name:/编辑/}).click();
  await page.locator('#reset').click();await page.locator('#confirm-reset').click();await page.waitForFunction(()=>document.querySelectorAll('.record-row').length===0);
  assert.equal(await page.locator('#record-target').isDisabled(),false);
  assert.equal(await page.locator('#save-record').textContent(),'保存观测点');
  await page.locator('#rate').selectOption('5');
  await page.waitForFunction(async()=> (await(await fetch('/api/state')).json()).rate===5);
  wallTime=21000;assert.equal((await read()).time,5);
  await page.locator('#map-tab').click();wallTime=22000;assert.equal((await read()).time,10,'switching views does not stop the universe');
  await page.locator('#pause').click();await waitPaused();wallTime=23000;assert.equal((await read()).time,10,'pause stops all simulated time');
  await page.locator('#rate').selectOption('20');
  await page.waitForFunction(async()=> (await(await fetch('/api/state')).json()).rate===20);
  wallTime=24000;assert.equal((await read()).time,10,'rate change while paused stays paused');
  assert.deepEqual(errors,[],'no browser runtime or console errors');
  // Also render the shipping scenario, separately from the compact design-document fixture.
  let realMs=0;
  const normalServer=createServer({now:()=>realMs});
  await new Promise(resolve=>normalServer.listen(0,'127.0.0.1',resolve));
  try {
    const normalPage=await browser.newPage({viewport:{width:1440,height:1000}});
    normalPage.on('pageerror',e=>errors.push(e.message));
    await normalPage.goto(`http://127.0.0.1:${normalServer.address().port}`);
    await normalPage.waitForFunction(()=>document.querySelector('#connection').textContent.includes('运行中'));
    assert.equal(await normalPage.locator('.record-row').count(),0);
    await normalPage.screenshot({path:path.join(output,'desktop-observation.png'),fullPage:true});
    const step=async(label)=>{
      await normalPage.locator('#guide-action').filter({hasText:label}).click({timeout:4000});
    };
    await step('暂停并开始');
    for(let n=1;n<=3;n++){
      await aimVisibleTarget(normalPage);
      await step('测量中心距离');
      for(const axis of ['X','Y','Z']) await step('计算 '+axis);
      await step('记录到星图');
      if(n===2){
        for(let axis=0;axis<3;axis++)await step('采用这组公式');
        await step('绑定并查看预测');
        assert.equal(await normalPage.locator('#map-panel').isVisible(),true);
      }
      if(n<3){
        await step(n===1?'恢复，观察运动':'返回舷窗并恢复');
        await normalPage.waitForFunction(()=>document.querySelector('#pause').textContent==='暂停');
        realMs+=20000;
        await step('暂停并瞄准');
      }
    }
    assert.match(await normalPage.locator('#guide-title').textContent(),/相差 0 m/);
    await step('以 20× 接近');
    await normalPage.waitForFunction(()=>document.querySelector('#rate').value==='20');
    realMs+=20000; // T=440 s on the physical clock, inside the predicted window.
    await step('启动站载捕获器');
    await normalPage.waitForFunction(()=>document.querySelector('#guide-title').textContent==='首次捕获完成');
    assert.match(await normalPage.locator('#capture-status').textContent(),/已固定目标/);
    await normalPage.close();
  } finally { await new Promise(resolve=>normalServer.close(resolve)); }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:true,url,checks:['identity/render','optical aim','zeroing','three measurements','calculator/manual imports','relative velocity','player prediction','prediction clock isolation','wrong formula','3D rotate/zoom','edit/delete','reload persistence','reset during edit','mobile overflow','console health'],screenshots:output},null,2));
} finally { if(browser)await browser.close();await new Promise(resolve=>server.close(resolve)); }
