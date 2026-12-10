import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'..'),out=join(root,'test-results',`ranges-${Date.now()}`),extension=join(out,'extension');
await mkdir(extension,{recursive:true});for(const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html'])await cp(join(root,name),join(extension,name),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));manifest.host_permissions=['<all_urls>'];await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','ranges.html'));const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let context;
try{
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],viewport:{width:1100,height:820},deviceScaleFactor:1.25,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).host;
 let controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));const source=await context.newPage();
 const request=async(command,args={})=>{const r=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!r?.ok)throw new Error(r?.error||'No reply');return r.data;};
 const selectors=':is(.mask-a, .mask-b)\n[data-ui="widget"], .late-mask\n.mask-body\n.mask-shadow';
 async function prepare(nested=false){await source.goto(`http://127.0.0.1:${server.address().port}/?${nested?'nested':''}`);await source.bringToFront();const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url).id,source.url()),scan=await request('scan',{tabId});return{tabId,targetId:nested?scan.targets.find(t=>t.label.includes('范围正文')).id:'document'};}
 async function capture(args,options={},errorPattern){
  const event=context.waitForEvent('page'),job=await request('start',{...args,options:{delay:200,scale:1,maxHeight:30000,hideFloating:false,customHideEnabled:true,customHideSelectors:selectors,...options}}),result=context.pages().find(p=>p.url().includes(job.id))||await event;
  await result.waitForFunction(()=>!document.getElementById('download')?.hidden||document.getElementById('status')?.classList.contains('error-text'),null,{polling:100,timeout:90000});
  if(errorPattern){assert.match(await result.locator('#status').innerText(),errorPattern);await result.waitForFunction(async()=>(await chrome.storage.session.get('captureJob')).captureJob.status==='error');await result.close();return;}
  assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());await result.waitForFunction(async()=>(await chrome.storage.session.get('captureJob')).captureJob.status==='done');
  const pixels=await result.locator('#canvas').evaluate(c=>{const ctx=c.getContext('2d'),data=ctx.getImageData(0,0,c.width,c.height).data;let magenta=0;for(let i=0;i<data.length;i+=4)if(data[i]>245&&data[i+1]<10&&data[i+2]>245)magenta++;const samples=[];for(let y=10;y<c.height;y+=31)samples.push({y,rgb:[...ctx.getImageData(5,y,1,1).data].slice(0,3)});return{height:c.height,width:c.width,magenta,samples};});
  return{result,pixels};
 }
 function continuity(image,origin){for(const s of image.samples){const y=s.y+origin;if(y%100<3||y%100>96)continue;assert.deepEqual(s.rgb,Math.floor(y/100)%2?[213,243,215]:[213,232,255],`CSS row ${y}`);}}
 if(!process.argv.includes('--ui-only')){
 {
  const args=await prepare();await source.evaluate(()=>scrollTo(0,127));const original=await source.locator('.mask-a').evaluate(el=>Object.fromEntries([...el.style].map(p=>[p,[el.style.getPropertyValue(p),el.style.getPropertyPriority(p)]])));
  const {result,pixels}=await capture(args,{startOffset:350,maxHeight:825});assert.equal(pixels.height,825);continuity(pixels,350);assert.equal(pixels.magenta,0);assert.match(await result.locator('#metadata').innerText(),/350～1,175/);
  assert.deepEqual(await source.locator('.mask-a').evaluate(el=>Object.fromEntries([...el.style].map(p=>[p,[el.style.getPropertyValue(p),el.style.getPropertyPriority(p)]]))),original);assert.equal(await source.locator('textarea').inputValue(),'保留草稿');assert.equal(await source.evaluate(()=>scrollY),127);assert.equal(await source.locator('.keep').evaluate(el=>el.style.opacity),'');await result.close();
  console.log('PASS nonzero document range, multiline CSS/:is/comma selectors, dynamic controls, open Shadow DOM, exact style/draft/scroll restoration');
 }
 {
  const args=await prepare(true);await source.locator('#pane').evaluate(el=>el.scrollTop=137);
  const {result,pixels}=await capture(args,{startOffset:1777,rangeMode:'end',endOffset:2456,preload:true});assert.equal(pixels.height,679);continuity(pixels,1777);assert.equal(pixels.magenta,0);assert.equal(await source.locator('#pane').evaluate(el=>el.scrollTop),137);await result.close();
  console.log('PASS independent container start/end positions with preloading and exact content continuity');
 }
 {
  const args=await prepare(true);const {result,pixels}=await capture(args,{startOffset:2750,rangeMode:'end',endOffset:2900});assert.equal(pixels.height,150);continuity(pixels,2750);await result.close();
  const tail=await capture(args,{startOffset:2750,rangeMode:'end',endOffset:3500});assert.ok(Math.abs(tail.pixels.height-250)<=1);assert.match(await tail.result.locator('#note').innerText(),/实际高度/);await tail.result.close();
  await capture(args,{startOffset:4000},/起始位置.*超出/);assert.equal(await source.locator('#pane').evaluate(el=>el.style.height),'');
  console.log('PASS bottom-clamped short ranges, end beyond page height and start beyond page rejection');
 }
 {
  const args=await prepare(true);
  await assert.rejects(request('start',{tabId:args.tabId,targetId:'document',options:{customHideEnabled:true,customHideSelectors:'body'}}),/根节点/);
  for(const options of [{customHideSelectors:'div['},{customHideSelectors:'#pane'},{rangeMode:'end',startOffset:400,endOffset:400}])await assert.rejects(request('start',{...args,options:{customHideEnabled:true,customHideSelectors:selectors,...options}}),/选择器|祖先|大于/);
  const {result,pixels}=await capture(args,{startOffset:0,maxHeight:600,customHideEnabled:false,customHideSelectors:'div['});assert.ok(pixels.magenta>0,'disabled custom hiding does not validate or hide elements');await result.close();
  console.log('PASS invalid syntax, protected target and reversed/empty ranges fail before capture; disabled option leaves blocks visible');
 }
 }
 // The actual popup modules exercise controls and per-site persistence without
 // invoking a toolbar click or navigating any user browser profile.
 {
  const args=await prepare(true);await controller.reload();await controller.waitForFunction(()=>!document.getElementById('start').disabled,null,{polling:100});
  console.log('UI: popup ready');
  await controller.locator('#target').selectOption(args.targetId);
  await controller.locator('details.advanced').evaluate(el=>el.open=true);assert.equal(await controller.locator('#customHideEnabled').isChecked(),false);
  await controller.locator('#rangeMode').selectOption('end');await controller.locator('#startOffset').fill('200');await controller.locator('#endOffset').fill('200');assert.match(await controller.locator('#rangeHint').innerText(),/大于/);
  await controller.locator('#endOffset').fill('500');await controller.locator('#customHideEnabled').check();await controller.locator('#customHideSelectors').fill(selectors);await controller.locator('#checkSelectors').click();await controller.waitForFunction(()=>!!document.getElementById('selectorStatus').textContent,null,{polling:100});assert.match(await controller.locator('#selectorStatus').innerText(),/匹配 [1-9]/);
  await controller.screenshot({path:join(out,'advanced-settings.png'),fullPage:true});
  const event=context.waitForEvent('page');await controller.locator('#start').click();const result=await event;
  await result.waitForFunction(()=>!document.getElementById('download')?.hidden||document.getElementById('status')?.classList.contains('error-text'),null,{polling:100,timeout:60000});assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());
  await result.waitForFunction(async()=>(await chrome.storage.session.get('captureJob')).captureJob.status==='done');assert.equal(await result.locator('#canvas').evaluate(c=>c.height),300);
  console.log('UI: PNG completed');
  const storage=await result.evaluate(()=>chrome.storage.local.get(null));const site=`customHide:http://127.0.0.1:${server.address().port}`;assert.equal(storage[site].customHideEnabled,true);assert.equal(storage[site].customHideSelectors,selectors);assert.equal(storage.options.customHideEnabled,undefined);
  await result.close();if(controller.isClosed())controller=await context.newPage();await source.bringToFront();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));await controller.waitForFunction(()=>!document.getElementById('start').disabled,null,{polling:100});assert.equal(await controller.locator('#customHideEnabled').isChecked(),true);assert.equal(await controller.locator('#customHideSelectors').inputValue(),selectors);
  console.log('UI: saved site restored');
  const otherServer=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});await new Promise(resolve=>otherServer.listen(0,'127.0.0.1',resolve));
  try{await source.goto(`http://127.0.0.1:${otherServer.address().port}/?nested`);await source.bringToFront();await controller.reload();await controller.waitForFunction(()=>!document.getElementById('start').disabled,null,{polling:100});assert.equal(await controller.locator('#customHideEnabled').isChecked(),false);assert.equal(await controller.locator('#customHideSelectors').inputValue(),'');}finally{otherServer.closeAllConnections();await new Promise(resolve=>otherServer.close(resolve));}
  console.log('PASS popup range controls, validation, selector match preview, UI-triggered PNG, saved options and per-site isolation');
 }
 console.log(`Artifacts: ${out}`);
}finally{if(context)await context.close();await new Promise(resolve=>server.close(resolve));}
