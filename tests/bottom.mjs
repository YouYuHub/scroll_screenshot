import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'..'),out=join(root,'test-results',`bottom-${Date.now()}`),extension=join(out,'extension');
await mkdir(extension,{recursive:true});
for(const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html'])await cp(join(root,name),join(extension,name),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));manifest.host_permissions=['<all_urls>'];await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','bottom.html'));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let context;
try{
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,viewport:{width:1280,height:820},deviceScaleFactor:2,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run']});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).host;
 const controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));const source=await context.newPage();
 const request=async(command,args={})=>{const reply=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!reply?.ok)throw new Error(reply?.error||'No response');return reply.data;};
 async function prepare(query=''){
  await source.goto(`http://127.0.0.1:${server.address().port}/${query}`);await source.bringToFront();
  const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,source.url());
  await controller.evaluate(async tabId=>chrome.tabs.setZoom(tabId,1.2),tabId);
  const scan=await request('scan',{tabId});return{tabId,targetId:scan.targets.find(t=>t.label.includes('历史记录')).id};
 }
 async function capture(args,name){
  const event=context.waitForEvent('page');const job=await request('start',{...args,options:{delay:250,scale:1.5,maxHeight:30000,hideFloating:true}}),result=context.pages().find(page=>page.url().includes(job.id))||await event;
  await result.waitForFunction(()=>{const link=document.getElementById('download');return link&&(!link.hidden||document.getElementById('status')?.classList.contains('error-text'));},null,{polling:100,timeout:90000});
  assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());
  await result.waitForFunction(async()=> (await chrome.storage.session.get('captureJob')).captureJob?.status==='done',null,{polling:100});
  const pixels=await result.locator('#canvas').evaluate(canvas=>{const ctx=canvas.getContext('2d'),tail=[...ctx.getImageData(5,canvas.height-4,1,1).data].slice(0,3);return{width:canvas.width,height:canvas.height,tail};});
  const bytes=await result.evaluate(async()=>Array.from(new Uint8Array(await(await fetch(document.getElementById('download').href)).arrayBuffer())));await writeFile(join(out,`${name}.png`),Buffer.from(bytes));
  return{result,pixels};
 }
 const args=await prepare();
 const end=await source.locator('#pane').evaluate(el=>{el.scrollTop=1e7;const visible=Math.min(el.clientHeight,el.parentElement.clientHeight),metrics={top:el.scrollTop,height:el.clientHeight,visible,total:el.scrollHeight,dpr:devicePixelRatio,gap:el.scrollHeight-visible-el.scrollTop};el.scrollTop=117;return metrics;});
 console.log('Native 120% browser zoom, 200% device scale:',end);
 assert.ok(end.gap>0.5&&end.gap<=2,'fixture reproduces a rounded/clipped bottom beyond the old 0.5px threshold');
 const image=await capture(args,'rounded-bottom');
 assert.ok(Math.abs(image.pixels.height-Math.floor((end.top+end.visible)*1.5))<=1);assert.deepEqual(image.pixels.tail,[255,0,255],'the actual bottom marker survives stitching');
 assert.match(await image.result.locator('#heading').innerText(),/整个页面/);assert.equal(await source.locator('#pane').evaluate(el=>Math.round(el.scrollTop)),117);await image.result.close();
 console.log('PASS fractional bottom completes with the tail marker and original scroll position');
 if(!process.argv.includes('--rounded-only')){
  const growth=await prepare('?growth'),grown=await capture(growth,'delayed-bottom-growth');
  assert.equal(await source.locator('#late').count(),1);
  const grownEnd=await source.locator('#pane').evaluate(el=>{const original=el.scrollTop;el.scrollTop=1e7;const end=el.scrollTop+Math.min(el.clientHeight,el.parentElement.clientHeight);el.scrollTop=original;return end;});
  assert.ok(Math.abs(grown.pixels.height-Math.floor(grownEnd*1.5))<=1);assert.deepEqual(grown.pixels.tail,[255,0,255]);assert.match(await grown.result.locator('#heading').innerText(),/整个页面/);await grown.result.close();
  console.log('PASS bottom confirmation captures delayed appended content');
  const stuck=await prepare('?stuck'),partial=await capture(stuck,'stalled-partial');
  assert.ok(partial.pixels.height<end.total*1.5);assert.match(await partial.result.locator('#heading').innerText(),/部分/);assert.match(await partial.result.locator('#note').innerText(),/滚动|部分/);assert.equal(await source.locator('#pane').evaluate(el=>el.style.width),'');await partial.result.close();
  console.log('PASS genuine mid-page stall exports explicitly marked partial content and restores styles');
 }
 console.log(`Artifacts: ${out}`);
}finally{if(context)await context.close();await new Promise(resolve=>server.close(resolve));}
