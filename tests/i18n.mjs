import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import '../lib/i18n-data.js';
const core=globalThis.__scrollshotI18n;
const root=resolve(import.meta.dirname,'..'),out=join(root,'test-results',`i18n-${Date.now()}`),extension=join(out,'extension');
await mkdir(extension,{recursive:true});for(const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons','_locales','support','support.html'])await cp(join(root,name),join(extension,name),{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));assert.equal(manifest.host_permissions,undefined);manifest.host_permissions=['<all_urls>'];await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
const fixture=await readFile(join(root,'tests','ranges.html'));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let context;
try{
 context=await chromium.launchPersistentContext(join(out,'profile'),{channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],viewport:{width:1100,height:820},deviceScaleFactor:1.25,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
 const errors=[];context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).host;
 const controller=await context.newPage();await controller.goto(`chrome-extension://${id}/popup.html`);const source=await context.newPage();
 await source.goto(`http://127.0.0.1:${server.address().port}/?nested`);await source.bringToFront();await controller.reload();await controller.waitForFunction(()=>!document.getElementById('start').disabled,null,{polling:100});
 const request=async(command,args={})=>{const r=await controller.evaluate(payload=>chrome.runtime.sendMessage({destination:'background',...payload}),{command,...args});if(!r?.ok)throw new Error(r?.error||'No reply');return r.data;};
 async function setLanguage(page,lang){await page.evaluate(lang=>{const el=document.getElementById('language');el.value=lang;el.dispatchEvent(new Event('change',{bubbles:true}));},lang);await page.waitForFunction(async lang=>(await chrome.storage.local.get('displayLanguage')).displayLanguage===lang,lang,{polling:100});}
 const browserLanguages=await controller.evaluate(()=>[chrome.i18n.getUILanguage(),...navigator.languages,navigator.language]);const automatic=core.resolveLanguage('auto',browserLanguages);
 assert.equal(await controller.locator('html').getAttribute('lang'),automatic);assert.equal(await controller.locator('#language').inputValue(),'auto');
 assert.equal(await controller.locator('.local-tag').count(),0);
 const tabId=await controller.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url).id,source.url());const scan=await request('scan',{tabId}),targetId=scan.targets.find(t=>t.kind==='main').id;
 await controller.evaluate(targetId=>{document.querySelector('details').open=true;document.getElementById('target').value=targetId;document.getElementById('target').dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('maxHeight').value='1234';document.getElementById('startOffset').value='100';document.getElementById('customHideEnabled').checked=true;document.getElementById('customHideSelectors').value='.mask-body';document.getElementById('customHideEnabled').dispatchEvent(new Event('input',{bubbles:true}));},targetId);
 for(const [lang] of core.languages){
  await setLanguage(controller,lang);assert.equal(await controller.locator('html').getAttribute('lang'),lang);
  const staticNodes=await controller.locator('[data-i18n]').evaluateAll(nodes=>nodes.filter(el=>!el.id||!['pageTitle','regionSummary','notice'].includes(el.id)).map(el=>({id:el.dataset.i18n,text:el.textContent})));
  for(const node of staticNodes)assert.equal(node.text,core.translate(lang,node.id),`${lang}:${node.id}`);
  assert.ok(!(await controller.locator('body').innerText()).includes('[object Object]'));
  assert.equal(await controller.locator('#target').inputValue(),targetId);assert.equal(await controller.locator('#maxHeight').inputValue(),'1234');assert.equal(await controller.locator('#customHideSelectors').inputValue(),'.mask-body');assert.equal(await controller.locator('#customHideEnabled').isChecked(),true);
  assert.ok((await controller.locator('#target option:checked').textContent()).includes(core.translate(lang,'main')));
  await controller.evaluate(()=>{document.getElementById('rangeMode').value='end';document.getElementById('endOffset').value='100';document.getElementById('rangeMode').dispatchEvent(new Event('input',{bubbles:true}));});assert.equal(await controller.locator('#rangeHint').innerText(),core.translate(lang,'error.rangeOrder'));
  await controller.evaluate(()=>{document.getElementById('rangeMode').value='length';document.getElementById('rangeMode').dispatchEvent(new Event('input',{bubbles:true}));});
  if(['en','ja','hi','fr'].includes(lang))await controller.screenshot({path:join(out,`popup-${lang}.png`),fullPage:true});
 }
 console.log('PASS all 9 popup languages, browser auto matching, localized validation/regions and unchanged unsaved fields');
 await setLanguage(controller,'en');await controller.evaluate(()=>{document.getElementById('customHideSelectors').value='div[';document.getElementById('start').click();});await controller.waitForFunction(()=>document.getElementById('notice').classList.contains('error'),null,{polling:100});assert.equal(await controller.locator('#notice').innerText(),core.translate('en','error.selectorSyntax',{rule:'div['}));
 await request('pick',{tabId});await source.waitForFunction(()=>!!document.querySelector('[data-scrollshot-ui="picker"]'),null,{polling:100});await source.screenshot({path:join(out,'picker-en.png')});
 await setLanguage(controller,'ja');await source.screenshot({path:join(out,'picker-ja.png')});await source.keyboard.press('Escape');await source.waitForFunction(()=>!document.querySelector('[data-scrollshot-ui="picker"]'),null,{polling:100});
 await controller.reload();await controller.waitForFunction(()=>!document.getElementById('start').disabled,null,{polling:100});assert.equal(await controller.locator('#language').inputValue(),'ja');assert.equal(await controller.locator('html').getAttribute('lang'),'ja');
 console.log('PASS persisted language, page picker language sync and localized CSS error');
 const options={delay:200,scale:1,startOffset:200,maxHeight:700,hideFloating:true,customHideEnabled:true,customHideSelectors:'.mask-body'};
 await source.locator('#pane').evaluate(el=>el.scrollTop=137);const event=context.waitForEvent('page'),job=await request('start',{tabId,targetId,options}),result=context.pages().find(p=>p.url().includes(job.id))||await event;
 await result.waitForFunction(()=>!document.getElementById('download')?.hidden||document.getElementById('status')?.classList.contains('error-text'),null,{polling:100,timeout:90000});assert.equal(await result.locator('#download').isVisible(),true,await result.locator('#status').innerText());await result.waitForFunction(async()=>(await chrome.storage.session.get('captureJob')).captureJob.status==='done',null,{polling:100});
 assert.equal(await result.locator('html').getAttribute('lang'),'ja');assert.equal(await result.locator('#heading').innerText(),core.translate('ja','rangeDone'));assert.equal(await result.locator('#canvas').evaluate(c=>c.height),700);assert.equal(await result.locator('#pageTitle').innerText(),'自定义范围与选择器测试');assert.equal(await source.locator('#pane').evaluate(el=>el.scrollTop),137);
 const pixels=await result.locator('#canvas').evaluate(c=>c.toDataURL());await setLanguage(result,'fr');await controller.waitForFunction(()=>document.documentElement.lang==='fr',null,{polling:100});assert.equal(await result.locator('#heading').innerText(),core.translate('fr','rangeDone'));assert.equal(await result.locator('#download').innerText(),core.translate('fr','save'));assert.ok((await result.locator('#metadata').innerText()).includes('Plage'));assert.ok((await result.locator('#note').innerText()).includes(core.translate('fr','lengthDone')));assert.equal(await result.locator('#canvas').evaluate(c=>c.toDataURL()),pixels);
 await result.screenshot({path:join(out,'result-fr.png')});await result.close();await source.bringToFront();await request('scan',{tabId});
 const errorEvent=context.waitForEvent('page'),badJob=await request('start',{tabId,targetId,options:{...options,startOffset:4000}}),bad=context.pages().find(p=>p.url().includes(badJob.id))||await errorEvent;
 await bad.waitForFunction(()=>document.getElementById('status')?.classList.contains('error-text'),null,{polling:100});assert.equal(await bad.locator('#status').innerText(),core.translate('fr','error.startBeyond',{start:'4,000',height:'3,000'}));await setLanguage(bad,'es');assert.equal(await bad.locator('#status').innerText(),core.translate('es','error.startBeyond',{start:'4,000',height:'3,000'}));await setLanguage(bad,'auto');assert.equal(await bad.locator('html').getAttribute('lang'),automatic);
 assert.deepEqual(errors,[]);console.log('PASS Japanese PNG capture, live result/error translation, shared selection, unchanged image bytes and auto fallback');console.log(`Artifacts: ${out}`);
}finally{if(context)await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
