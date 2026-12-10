import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test-results', `cleanup-${Date.now()}`);
const extension = join(out, 'extension');
await mkdir(extension, { recursive: true });
for (const file of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html']) await cp(join(root,file),join(extension,file),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));
manifest.host_permissions=['<all_urls>']; // automation copy only
await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','cleanup.html'));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let context;
try {
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,viewport:{width:1100,height:820},deviceScaleFactor:1.25,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run']});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
 const id=new URL(worker.url()).host;
 const controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
 const source=await context.newPage();
 const request=async(command,args={})=>{const reply=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!reply?.ok)throw new Error(reply?.error||'No response');return reply.data;};
 async function prepare(){await source.goto(`http://127.0.0.1:${server.address().port}/`);await source.bringToFront();const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,source.url());const scan=await request('scan',{tabId});return {tabId,targetId:scan.targets.find(item=>item.label.includes('聊天正文')).id};}
 async function begin(args,options={}){const event=context.waitForEvent('page');const job=await request('start',{...args,options:{delay:250,scale:1,maxHeight:30000,hideFloating:true,...options}});const result=context.pages().find(page=>page.url().includes(job.id))||await event;return {job,result};}
 async function complete(result,name){await result.waitForFunction(()=>{const link=document.getElementById('download');return link&&(!link.hidden||document.getElementById('status')?.classList.contains('error-text'));},null,{polling:100,timeout:90000});assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());const bytes=await result.evaluate(async()=>Array.from(new Uint8Array(await(await fetch(document.getElementById('download').href)).arrayBuffer())));await writeFile(join(out,`${name}.png`),Buffer.from(bytes));await result.screenshot({path:join(out,`${name}-preview.png`)});await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='done',null,{polling:100});}
 const props=()=>{const el=document.getElementById('composer-wrap');return ['opacity','visibility','pointer-events'].map(key=>[key,el.style.getPropertyValue(key),el.style.getPropertyPriority(key)]);};
 {
  const args=await prepare();await source.locator('#chat').evaluate(el=>{el.scrollTop=193;});
  const before=await source.evaluate(props);
  const {result}=await begin(args);
  await source.waitForFunction(()=>document.getElementById('composer-wrap').style.opacity==='0',null,{polling:100});
  assert.equal(await source.locator('[contenteditable]').textContent(),'未发送的草稿');
  assert.equal(await source.locator('article').first().evaluate(el=>el.style.visibility),'');
  await complete(result,'clean-chat');
  const pixels=await result.locator('#canvas').evaluate(canvas=>{const context=canvas.getContext('2d');const data=context.getImageData(0,0,canvas.width,canvas.height).data;let magenta=0;for(let i=0;i<data.length;i+=4)if(data[i]>245&&data[i+1]<10&&data[i+2]>245)magenta++;const samples=[];for(let y=8;y<canvas.height-8;y+=13){if(y%120>114||y%120<5)continue;samples.push({y,rgb:[...context.getImageData(10,y,1,1).data].slice(0,3)});}return{magenta,samples,height:canvas.height};});
  assert.equal(pixels.height,3600);
  assert.equal(pixels.magenta,0,'composer, fixed tool and initial/dynamic navigation controls are absent in the exported PNG');
  const colors=[[213,232,255],[249,218,193],[213,243,215],[245,210,231],[220,214,251],[245,237,189]];
  for(const {y,rgb} of pixels.samples)assert.deepEqual(rgb,colors[Math.floor(y/120)%6],`content under former overlays is preserved at y=${y}`);
  assert.deepEqual(await source.evaluate(props),before,'exact inline style values and !important priorities restored');
  assert.equal(await source.locator('#chat').evaluate(el=>el.scrollTop),193);
  assert.equal(await source.locator('#inline-select').evaluate(el=>el.style.visibility),'');
  assert.equal(await source.locator('#inline-button').evaluate(el=>el.style.visibility),'');
  assert.equal(await source.locator('#absolute-content').evaluate(el=>el.style.visibility),'');
  assert.equal(await source.locator('[contenteditable]').textContent(),'未发送的草稿');
  await result.close();
  console.log('PASS absolute composer, explicit visible descendants, initial/code/dynamic jump buttons, framework style resets, preserved text, normal controls and exact restoration');
 }
 {
  const args=await prepare();const {result}=await begin(args,{hideFloating:false,maxHeight:1000});await complete(result,'unclean-chat');
  const magenta=await result.locator('#canvas').evaluate(canvas=>{const d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]>245&&d[i+1]<10&&d[i+2]>245)n++;return n;});
  assert.ok(magenta>100,'turning cleanup off intentionally keeps UI pixels');await result.close();console.log('PASS cleanup-off option preserves webpage controls');
 }
 {
  const args=await prepare();await source.locator('#chat').evaluate(el=>{el.scrollTop=173;});const before=await source.evaluate(props);const {job,result}=await begin(args,{delay:1000});
  await source.waitForFunction(()=>document.getElementById('composer-wrap').style.opacity==='0',null,{polling:100});await source.keyboard.press('Escape');
  await source.waitForFunction(()=>document.getElementById('composer-wrap').style.opacity!=='0'&&document.getElementById('chat').scrollTop===173,null,{polling:100});assert.deepEqual(await source.evaluate(props),before);
  await source.locator('#composer-wrap').evaluate(el=>el.style.setProperty('opacity','0.5','important'));
  await source.waitForTimeout(120);assert.equal(await source.locator('#composer-wrap').evaluate(el=>el.style.opacity),'0.5','cleanup observers stop after cancellation');
  await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='cancelled',null,{polling:100});
  assert.equal((await request('status')).status,'cancelled');await result.close();console.log('PASS Escape restores controls, draft and scroll, then disconnects cleanup observers');
 }
 console.log(`Artifacts: ${out}`);
}finally{if(context)await context.close();await new Promise(resolve=>server.close(resolve));}
