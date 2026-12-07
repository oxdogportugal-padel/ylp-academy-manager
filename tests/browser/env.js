/* Which environment a page talks to: only the hosts listed in PROD_PAGES reach
   Production; any other address stays on Development and says so on screen. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const PORT=8960;
let PROD=[];   // what the served pages carry in PROD_PAGES
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url==='/'?'index.html':url.endsWith('/')?url+'index.html':url);
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nope');}
  let body=fs.readFileSync(f,'utf8');
  body=body.replace('var PROD_PAGES = [];','var PROD_PAGES = '+JSON.stringify(PROD)+';');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); res.end(body);
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const ok=(n,c,x)=>{ if(c){pass++;console.log('  ok   '+n);} else {fail++;console.log('  FAIL '+n+(x!==undefined?'  → '+JSON.stringify(x):''));} };
const RECORD=`(function(){ var f=window.fetch; window.__URLS=[]; window.fetch=function(u,o){ if(String(u).indexOf('/server/api/execute')>=0) window.__URLS.push(String(u).split('?')[0]); return f(u,o); }; })();`;
const DEV='https://ylp-academy-manager-20105401867.development.catalystserverless.eu/server/api/execute';
const LIVE='https://ylp-academy-manager-20105401867.catalystserverless.eu/server/api/execute';

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP *.test 127.0.0.1']});
  async function open(host,page='/'){
    const ctx=await browser.newContext({locale:'en-GB'}); const p=await ctx.newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
    await p.addInitScript({path:SCRATCH+'fakeapi.js'}); await p.addInitScript(RECORD);
    await p.goto(`http://${host}:${PORT}${page}`,{waitUntil:'load'}); await sleep(900);
    return p;
  }
  const urls=p=>p.evaluate(()=>[...new Set(window.__URLS)]);

  console.log('\nenvironments');
  PROD=['app.bandeja.test'];
  let p=await open('padel-planner.test');
  let u=await urls(p);
  ok('an address not listed for Production calls the Development API', u.length>0&&u.every(x=>x===DEV), u);
  ok('…and says it is a test environment', /Test environment · invented names only/.test(await p.locator('#envBadge').innerText().catch(()=>'')));
  ok('no page errors', p.errs.length===0, p.errs); await p.context().close();

  p=await open('app.bandeja.test');
  u=await urls(p);
  ok('the Production address calls the Production API', u.length>0&&u.every(x=>x===LIVE), u);
  ok('…with no test badge', await p.locator('#envBadge').count()===0);
  await p.context().close();

  p=await open('app.bandeja.test','/admin/');
  u=await urls(p);
  ok('the operator console follows the same rule', u.length>0&&u.every(x=>x===LIVE), u);
  await p.context().close();

  PROD=[];
  p=await open('app.bandeja.test');
  u=await urls(p);
  ok('with nothing listed, every address stays on Development', u.length>0&&u.every(x=>x===DEV), u);
  await p.context().close();

  p=await open('localhost');
  ok('no badge on localhost, where the suites and screenshots run', await p.locator('#envBadge').count()===0);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
