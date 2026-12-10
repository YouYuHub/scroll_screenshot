import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'..'),out=join(root,'test-results',`sites-${Date.now()}`),extension=join(out,'extension');
await mkdir(extension,{recursive:true});for(const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html'])await cp(join(root,name),join(extension,name),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));manifest.host_permissions=['<all_urls>'];await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','sites.html'));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let context;
try{
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],viewport:{width:1120,height:820},deviceScaleFactor:1.25,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run']});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).host;
 const controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));const source=await context.newPage();
 const request=async(command,args={})=>{const reply=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!reply?.ok)throw new Error(reply?.error||'No response');return reply.data;};
 async function prepare(mode){await source.goto(`http://127.0.0.1:${server.address().port}/?mode=${mode}&lateclip`);await source.bringToFront();const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,source.url());const scan=await request('scan',{tabId});return{tabId,targetId:scan.targets.find(t=>t.label.includes(mode==='github'?'Files':'聊天正文')).id};}
 async function begin(args){const event=context.waitForEvent('page'),job=await request('start',{...args,options:{delay:250,scale:1,maxHeight:30000,hideFloating:true}}),result=context.pages().find(page=>page.url().includes(job.id))||await event;return result;}
 async function complete(result,name){
  await result.waitForFunction(()=>{const link=document.getElementById('download');return link&&(!link.hidden||document.getElementById('status')?.classList.contains('error-text'));},null,{polling:100,timeout:90000});assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());
  await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='done',null,{polling:100});
  const pixels=await result.locator('#canvas').evaluate(canvas=>{const ctx=canvas.getContext('2d'),data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let magenta=0;for(let i=0;i<data.length;i+=4)if(data[i]>245&&data[i+1]<10&&data[i+2]>245)magenta++;const samples=[];for(let y=8;y<canvas.height-8;y+=17)samples.push({y,rgb:[...ctx.getImageData(5,y,1,1).data].slice(0,3)});return{width:canvas.width,height:canvas.height,magenta,samples};});
  const bytes=await result.evaluate(async()=>Array.from(new Uint8Array(await(await fetch(document.getElementById('download').href)).arrayBuffer())));await writeFile(join(out,`${name}.png`),Buffer.from(bytes));return pixels;
 }
 for(const mode of process.argv.includes('--github-only')?[]:['local','qwen']){
  const args=await prepare(mode);await source.locator('#chat').evaluate(el=>{el.scrollTop=137;});
  const originalDraft=await source.locator('#composer-root').locator('textarea,[contenteditable=true]').inputValue().catch(()=>source.locator('#composer-root [contenteditable=true]').textContent());
  const result=await begin(args),pixels=await complete(result,`${mode}-clean`);
  assert.equal(pixels.height,2400);assert.equal(pixels.magenta,0,'full input background, metadata, outline and dynamic unlabelled arrows are absent');
  for(const sample of pixels.samples){if(sample.y%120<3||sample.y%120>116)continue;assert.deepEqual(sample.rgb,Math.floor(sample.y/120)%2?[213,243,215]:[213,232,255]);}
  assert.equal(await source.locator('#chat').evaluate(el=>el.scrollTop),137);assert.equal(await source.locator('#composer-root').evaluate(el=>el.style.opacity),'');assert.equal(await source.locator('#inline-editor').inputValue(),'正文里的示例草稿');assert.equal(await source.locator('#inline-editor').evaluate(el=>el.style.opacity),'');
  const draft=await source.locator('#composer-root').locator('textarea,[contenteditable=true]').inputValue().catch(()=>source.locator('#composer-root [contenteditable=true]').textContent());assert.equal(draft,originalDraft);await result.close();
  console.log(`PASS ${mode} composer wrappers, negative overhang, unlabelled arrows, ordinary form preservation, draft and scroll restoration`);
 }
 {
  const args=await prepare('github');await source.mouse.move(1050,30);await source.locator('#tree').evaluate(el=>{el.scrollTop=127;});await source.locator('#pane').evaluate(el=>{el.scrollTop=13;el.scrollLeft=7;});
  const before=await source.evaluate(()=>['tree','pane'].map(id=>{const el=document.getElementById(id);return{id,style:el.getAttribute('style')||'',top:el.scrollTop,left:el.scrollLeft};}));
  const result=await begin(args);await source.waitForFunction(()=>document.getElementById('tree').style.getPropertyPriority('height')==='important',null,{polling:100});
  await source.mouse.move(240,250);await source.waitForTimeout(150);await source.mouse.move(1050,30);
  const pixels=await complete(result,'github-sidebar');assert.ok(Math.abs(pixels.height-2100)<=1,'fractional native scale may round the terminal CSS pixel');assert.ok(pixels.width>=180&&pixels.width<=256);
  assert.equal(await source.locator('#pane').getAttribute('data-lateclip'),'1','ancestor clipping must change after preparation');
  for(const sample of pixels.samples){if(sample.y%60<3||sample.y%60>56)continue;assert.deepEqual(sample.rgb,Math.floor(sample.y/60)%2?[195,212,251]:[218,228,255]);}
  const after=await source.evaluate(()=>['tree','pane'].map(id=>{const el=document.getElementById(id);return{id,style:el.getAttribute('style')||'',top:el.scrollTop,left:el.scrollLeft};}));assert.deepEqual(after,before,'box styles, ancestor scrollbar state and clamped parent scroll offsets restore exactly');await result.close();
  console.log('PASS clipped nested GitHub-style sidebar, real scrollbar gutters, hover changes, all rows and exact ancestor restoration');
 }
 console.log(`Artifacts: ${out}`);
}finally{if(context)await context.close();await new Promise(resolve=>server.close(resolve));}
