import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const out=join(root,'test-results',`layouts-${Date.now()}`),extension=join(out,'extension');
await mkdir(extension,{recursive:true});
for(const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html'])await cp(join(root,name),join(extension,name),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));manifest.host_permissions=['<all_urls>'];
await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','layouts.html'));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let context;
try{
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],viewport:{width:1120,height:820},deviceScaleFactor:1.25,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run']});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).host;
 const controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));const source=await context.newPage();
 const request=async(command,args={})=>{const response=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!response?.ok)throw new Error(response?.error||'No response');return response.data;};
 async function prepare(query=''){await source.goto(`http://127.0.0.1:${server.address().port}/${query}`);await source.bringToFront();const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,source.url());return{tabId,scan:await request('scan',{tabId})};}
 async function capture(tabId,targetId,name){
  const event=context.waitForEvent('page');const job=await request('start',{tabId,targetId,options:{delay:200,scale:1,maxHeight:30000,hideFloating:true}}),result=context.pages().find(page=>page.url().includes(job.id))||await event;
  await result.waitForFunction(()=>{const link=document.getElementById('download');return link&&(!link.hidden||document.getElementById('status')?.classList.contains('error-text'));},null,{polling:100,timeout:90000});
  assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());
  await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='done',null,{polling:100});
  const info=await result.locator('#canvas').evaluate(canvas=>{const ctx=canvas.getContext('2d'),samples=[];for(let y=10;y<canvas.height;y+=37)samples.push({y,rgb:[...ctx.getImageData(5,y,1,1).data].slice(0,3)});return{width:canvas.width,height:canvas.height,samples};});
  const bytes=await result.evaluate(async()=>Array.from(new Uint8Array(await(await fetch(document.getElementById('download').href)).arrayBuffer())));await writeFile(join(out,`${name}.png`),Buffer.from(bytes));await result.close();await source.bringToFront();return info;
 }
 const failures=[];
 for(const name of ['root','sidebar','resize'])try{
  if(name==='root'){
   const {tabId,scan}=await prepare();assert.equal(await source.locator('body').evaluate(el=>el.clientHeight),0,'fixture reproduces the zero-height body with overflow propagated to viewport');
   const chat=scan.targets.find(t=>t.label.includes('聊天正文')),history=scan.targets.find(t=>t.label.includes('历史列表'));
   assert.ok(chat&&history,'both DeepSeek-style regions must survive root and display:contents clipping');
   assert.equal(history.kind,'sidebar','a wide sidebar is recognized through navigation ancestors');assert.equal(chat.kind,'main');assert.equal(scan.recommended,chat.id);
   await request('pick',{tabId});await source.locator('#chat article').first().click({position:{x:20,y:25}});
   await controller.waitForFunction(async target=>(await chrome.storage.session.get('regionSelection')).regionSelection?.targetId===target,chat.id,{polling:100});
   const image=await capture(tabId,chat.id,'deepseek-chat');assert.equal(image.height,3600);
   for(const sample of image.samples)assert.deepEqual(sample.rgb,Math.floor(sample.y/120)%2?[213,243,215]:[213,232,255]);
   const side=await capture(tabId,history.id,'deepseek-sidebar');assert.equal(side.height,2800);
   console.log('PASS zero-height body, viewport overflow propagation, display:contents, visual picker and independent chat/sidebar PNGs');
  }else if(name==='sidebar'){
   const {tabId,scan}=await prepare('?sidebar');const history=scan.targets.find(t=>t.label.includes('历史列表'));assert.ok(history);
   await source.locator('#history').evaluate(el=>{el.scrollTop=117;el.style.setProperty('flex-grow','1','important');});
   const before=await source.locator('#history').evaluate(el=>({style:el.getAttribute('style')||'',width:el.clientWidth,box:el.getBoundingClientRect().width,top:el.scrollTop}));
   assert.ok(before.box-before.width>0,'fixture uses a real scrollbar gutter, not hidden headless scrollbars');
   const image=await capture(tabId,history.id,'resizable-sidebar');assert.equal(image.height,2800);assert.equal(image.width,before.width);
   for(const sample of image.samples)assert.deepEqual(sample.rgb,Math.floor(sample.y/80)%2?[195,212,251]:[218,228,255]);
   const after=await source.locator('#history').evaluate(el=>({style:el.getAttribute('style')||'',box:el.getBoundingClientRect().width,top:el.scrollTop}));
   assert.equal(after.style,before.style,'all geometry and scrollbar overrides restored');assert.equal(after.box,before.box);assert.equal(after.top,before.top);
   assert.equal(await source.locator('#history').evaluate(el=>getComputedStyle(el).scrollbarWidth),'none','the original webpage scrollbar rule becomes active again after capture');
   assert.equal(await source.locator('#side-shell').evaluate(el=>getComputedStyle(el).resize),'horizontal');
   console.log('PASS resizable sidebar, dynamic scrollbar width, pixel continuity, size/scroll/style restoration');
  }else{
   const {tabId,scan}=await prepare('?sidebar');const history=scan.targets.find(t=>t.label.includes('历史列表'));
   await source.locator('#history').evaluate(el=>{el.scrollTop=119;});
   const event=context.waitForEvent('page');const job=await request('start',{tabId,targetId:history.id,options:{delay:1000}}),result=context.pages().find(page=>page.url().includes(job.id))||await event;
   await source.waitForFunction(()=>document.getElementById('history').style.getPropertyPriority('width')==='important',null,{polling:100});
   await source.setViewportSize({width:1000,height:760});
   await result.waitForFunction(()=>document.getElementById('status').classList.contains('error-text'),null,{polling:100,timeout:15000});
   assert.match(await result.locator('#status').innerText(),/视口|完整显示|布局发生变化|尺寸/);
   await source.waitForFunction(()=>!document.getElementById('history').style.width&&document.getElementById('history').scrollTop===119,null,{polling:100});
   await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='error',null,{polling:100});
   await result.close();await source.setViewportSize({width:1120,height:820});
   console.log('PASS genuine viewport resize still aborts and restores original geometry and scroll');
  }
 }catch(error){console.error(`FAIL ${name}: ${error.message}`);failures.push(error);const job=await request('status');if(job?.status==='running')await request('cancel',{jobId:job.id});for(const page of context.pages())if(page.url().includes('/result.html'))await page.close();}
 console.log(`Artifacts: ${out}`);if(failures.length)throw new AggregateError(failures,'layout regressions failed');
}finally{if(context)await context.close();await new Promise(resolve=>server.close(resolve));}
