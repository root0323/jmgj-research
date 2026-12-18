// Exercise the Android UI with an isolated synthetic worker and no user profile.
const {chromium}=require("playwright-core");
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true,
   args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--ignore-gpu-blocklist']});
 try {
  const page=await browser.newPage({viewport:{width:1200,height:780},timezoneId:'Asia/Seoul',isMobile:true,hasTouch:true});
  page.setDefaultTimeout(30000);
  await page.clock.setFixedTime(new Date("2025-01-10T12:15:00Z"));
  await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8432/')?r.continue():r.abort());
  page.on('pageerror',e=>console.log("UI error",e.message.slice(0,140)));
  await page.addInitScript(()=>{
   window.requests=[];
   window.Worker=class {
    postMessage(q){
     const reply=value=>setTimeout(()=>this.onmessage({data:{id:q.id,value}}),10);
     if(q.action==='prepare') reply({ready:true,evicted:[]});
     if(q.action==='evaluate'){
       window.requests.push(q.payload);
       reply(window.missing ? {sqm:null,reason:"terrain",source:"unavailable"} :
        {sqm:16.40,source:'black-marble-dem',assetsReady:true,environment:{assumedClear:true,assumedAod:true}});
     }
    }
    terminate(){}
   };
   window.AstroSkyAndroid={postMessage:s=>{
    const q=JSON.parse(s);
    const val=q.action==='capabilities'?{android:true,compass:true,version:'0.9.8'}:
     q.action==='credential'?{key:null}:{error:'offline'};
    queueMicrotask(()=>window.__astroskyResult?.(q.id,val));
   }};
  });
  await page.goto('http://127.0.0.1:8432/index.html');
  try {
   await page.waitForFunction(()=>!!document.querySelector('.compass-button:not(:disabled)'));
   const open=page.locator('button[aria-label="관측 패널 열기"]');
   if(await open.count())await open.click();
   const input=page.locator('input:visible').first();
   async function choose(name){await input.fill(name);await input.press('Enter')}
   await choose('Polaris');
   const details=page.locator('aside[aria-label="계산 기준"] button').first();
   await details.waitFor();
   if(await details.getAttribute('aria-expanded')==='false') await details.click();
   await page.waitForFunction(()=>document.body.innerText.includes('16.40 mag') && /[1-5]단계/.test(document.body.innerText));
   const calls=await page.evaluate(()=>window.requests);
   assert(calls.at(-1)?.astronomy && calls.at(-1).altitude>0 && Number.isFinite(calls.at(-1).azimuth));
   const first=await page.locator('body').innerText();
   assert.match(first,/맑은 하늘 기준/);
   assert.doesNotMatch(first,/간이값|간이 참고값|단계 · 간이/);
   console.log('PASS physical brightness, Moon geometry, grade and assumptions');
   await page.evaluate(()=>{window.missing=true});
   await choose('Betelgeuse');
   await page.waitForFunction(()=>document.body.innerText.includes('지형·야간광 확인 필요'));
   const next=await page.locator('body').innerText();
   assert.match(next,/계산값 없음/);
   assert.doesNotMatch(next,/간이값|간이 참고값|[1-5]단계|16\.40 mag|21\.3 mag/);
   console.log('PASS missing inputs clear the grade and brightness');
  } catch(e) {
    console.log((await page.locator('body').innerText()).slice(-430));throw e;
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,300));process.exitCode=1});
