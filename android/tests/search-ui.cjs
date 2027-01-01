// Exercise the packaged Android WebView UI without GPS, sensor or external network access.
const {chromium}=require("playwright");
const fs=require('node:fs'), http=require('node:http'),path=require('node:path');
const log=console.log;
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.svg':'image/svg+xml'};
const bridge= `<script>
window.AstroSkyAndroid={postMessage(s){const {id,action}=JSON.parse(s);setTimeout(()=>window.__astroskyResult(id,action==='capabilities'?{android:true,compass:false,version:'1.0.1'}:action==='credential'?{}:{error:'offline test'}),1)}};
window.issues=[];window.onerror=(e)=>issues.push(String(e));
</script>`;
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 const p=path.join(process.cwd(),'web',u.pathname==='/'?'index.html':u.pathname);
 if(!p.startsWith(path.join(process.cwd(),'web')+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404).end();return;}
 res.setHeader('Content-Type',types[path.extname(p)]||'application/octet-stream');res.end(p.endsWith('index.html')?fs.readFileSync(p,'utf8').replace('<head>','<head>'+bridge):fs.readFileSync(p));
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1200,height:820},timezoneId:'Asia/Seoul'});
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 page.on('pageerror',err=>log('pageerror',err.message.slice(0,170)));
 const js=s=>page.evaluate(s);
 await page.goto(origin+'/');
 for(let i=0;i<75;i++){if(await js("!!document.querySelector('[aria-label=\"관측 패널 열기\"]')"))break;await delay(220)}
 await js("document.querySelector('[aria-label=\"관측 패널 열기\"]')?.click()");
 await delay(800);log(await js("document.body.innerText.slice(0,220)"));
 for(let i=0;i<50;i++){if(await js("!!document.querySelector('[aria-label=\"천체 검색\"]') && !document.querySelector('form button[type=submit]')?.disabled"))break;await delay(300);}
 const cases=[["캘리포니아 성운","캘리포니아 성운"],["California Nebula","캘리포니아 성운"],["장미성운","장미 성운"],["Rosette Nebula","장미 성운"],["Caldwell 49","장미 성운"],["NGC 2244","장미 성운"],["NGC 7840","NGC7840"],["IC 5386","NGC7832"],["M1","게 성운"],["NGC 1976","오리온 성운"],["말머리성운","말머리 성운"],["IC2118","마녀 머리 성운"],["IC 1064","위치 자료"],["북극성","북극성"],["베가","베가"],["Sirius","시리우스"],["시리우스","시리우스"],["메시에 42","오리온 성운"],["M 31","안드로메다 은하"],["NGC2244","장미 성운"],["C50","장미 성운"],["NGC2237","장미 성운"],["NGC2246","장미 성운"],["NGC 1499","캘리포니아 성운"]];
 let failures=0;
 for(const [i,[q,want]] of cases.entries()){
  // A previous alias selection may already have filled the exact next query.
  // Clear the input like a user so React sees a new search in that case.
  if((await page.locator('[aria-label="천체 검색"]').inputValue())===q)
   await page.locator('[aria-label="천체 검색"]').fill('');
  await js(`{const el=document.querySelector('[aria-label="천체 검색"]');el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(q)});el.dispatchEvent(new Event('input',{bubbles:true}));true}`);
  await delay(330);
  const first=await js("document.querySelector('#sky-suggestion-0')?.innerText||''");
  if(q==='IC 1064'?!first.includes(want):first.trim()!==want){log("mismatch candidate",q);failures++;}
  if(q==='장미성운'||q==='캘리포니아 성운')fs.writeFileSync('search-'+i+'.png',await page.screenshot());
  if(i%2===0)await js("document.querySelector('#sky-suggestion-0')?.click()");
  else await js("document.querySelector('[aria-label=\"천체 검색\"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
  await delay(380);
  const value=await js("document.querySelector('[aria-label=\"천체 검색\"]').value");
  log(q,first.replaceAll('\n',' / '),value);
  if(q!=='IC 1064'&&value!==want){log('wrong value',q);failures++;}
  if(q==='IC 1064'&&q!==value)failures++;
  if(i===2||i===6||i===19){await delay(1000);log(await js("document.body.innerText.slice(-520)"));fs.writeFileSync('selected-'+i+'.png',await page.screenshot())}
 }
 const panel=page.locator('[aria-label="호핑 안내"]');
 const route=page.locator('svg[aria-label="호핑 경로"]');
 const click=async label=>page.locator('button[aria-label="'+label+'"]').first().click({timeout:6000});
 const openHops=async()=>{
  await click("별자리선");
  await page.getByLabel('호핑',{exact:true}).click({timeout:6000});
  await panel.waitFor({timeout:4000});
  await delay(900);
  log("Hop guide",await panel.innerText());
  if(await panel.getByText("지면 끄기").count())await panel.getByText("지면 끄기").click();
 };
 const search=async q=>{
  await click("관측 패널 열기");
  await page.locator('[aria-label="천체 검색"]').fill(q);
  await delay(450);
  await page.locator('#sky-suggestion-0').click({timeout:5000});
  await delay(1500);
 };
 await openHops();
 await delay(650);
 log('California circles',await route.locator('circle').count());
 if(await route.locator('circle').count()<2)failures++;
 await click('다음 호핑');
 if(!(await panel.innerText()).includes('단계'))failures++;
 await panel.getByText('이전',{exact:true}).click();
 if(!(await panel.innerText()).includes('전체 경로'))failures++;
 await click('호핑 닫기');
 await search("NGC2244");
 await openHops();
 await delay(2150);
 log("Failures before Rosette",failures);
 const pt=await route.locator('circle').evaluateAll(ns=>ns.map(n=>[n.getBoundingClientRect().x,n.getBoundingClientRect().y]));
 log("Rosette route",await panel.innerText(),pt);
 if(!((await panel.innerText()).includes('1/3 지점'))||await route.locator('[aria-label="호핑 기준점"]').count()!==1||pt.length!==3||pt.some(([x,y])=>x<0||y<0||x>1200||y>820))failures++;
 fs.writeFileSync('rosette.png',await page.screenshot());
 if(process.env.HOP_PREVIEW==='1'){
  const shot=(await page.screenshot({type:'jpeg',quality:94})).toString('base64');
  for(let n=0;n<shot.length;n+=1800)log('HOPIMG '+shot.slice(n,n+1800));
 }
 for(let i=1;i<=3;i++){
  await click('다음 호핑');
  await delay(930);
  log("Rosette step",i,await panel.innerText(),await route.locator('circle').evaluateAll(ns=>ns.map(n=>[n.getBoundingClientRect().x,n.getBoundingClientRect().y])));
  if(!(await panel.innerText()).includes(i+' / 3단계'))failures++;
 }
 await click('다음 호핑');
 if(!(await panel.innerText()).includes('목표 도착'))failures++;
 await click("호핑 닫기");
 for(const [target,method] of [["M31","1배 더 연장"],["M42","중점"],["M101","정삼각형"],["M57","3/5 지점"]]){
  await search(target);
  await openHops();
  await click('다음 호핑');
  await click('다음 호핑');
  await delay(800);
  const stepText=await panel.innerText();
  log('Geometry guide',target,stepText.replaceAll('\n',' / '));
  if(!stepText.includes(method)||await route.locator('[aria-label="호핑 기준점"]').count()!==1)failures++;
  await click("호핑 닫기");
 }
 await search("북극성");
 await openHops();
 if(!(await panel.innerText()).includes('호핑법이 없습니다.')||await route.count())failures++;
 await click("호핑 닫기");
 if(await panel.count())failures++;
 const issues=await js('window.issues');log({failures,issues});await browser.close();server.close();
 if(failures||issues.length)process.exit(1);
})().catch(e=>{console.error(e);process.exit(1)});
