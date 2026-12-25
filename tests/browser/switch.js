/* Switching between two academies, old late fees, and "Undo" in the academy's
   language, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8963, BASE=`http://localhost:${PORT}`;
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url.endsWith('/')?url+'index.html':url);
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nope');}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); res.end(fs.readFileSync(f));
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const ok=(n,c,x)=>{ if(c){pass++;console.log('  ok   '+n);} else {fail++;console.log('  FAIL '+n+(x!==undefined?'  → '+JSON.stringify(x):''));} };
let browser;
async function page(setup,opts={}){
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'en-GB'},opts));
  const p=await ctx.newPage(); p.setDefaultTimeout(6000); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(setup||'');
  return p;
}
const db=(p,f)=>p.evaluate(f);
const closeDlg=async p=>{ if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200); };


(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());
  const TWO=`window.__API.mode.academies=[{id:'777',name:'The Hyve'},{id:'888',name:'Gaia Padel'}];`;

  console.log('\ntwo academies');
  let p=await page(TWO);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('the name becomes a list of both', await p.locator('#acadPick').isVisible()&&!await p.locator('#acadName').isVisible()&&(await p.locator('#acadPick option').allInnerTexts()).join()==='The Hyve,Gaia Padel');
  await p.screenshot({path:`${OUT}/two-academies.png`});
  await Promise.all([p.waitForNavigation(),p.locator('#acadPick').selectOption('888')]); await sleep(900);
  ok('choosing the other opens it', await p.inputValue('#acadPick')==='888'&&await p.evaluate(()=>window.__API.academy.name)==='Gaia Padel');
  ok('every request says which one', await p.evaluate(()=>window.__API.mode.inSeen.every(x=>/:888$/.test(x))), await p.evaluate(()=>window.__API.mode.inSeen));
  await p.reload({waitUntil:'load'}); await sleep(900);
  ok('it is remembered', await p.inputValue('#acadPick')==='888');
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();
  p=await page(TWO,{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('it fits a phone', await p.locator('#acadPick').isVisible()&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await p.screenshot({path:`${OUT}/two-academies-phone.png`});
  await p.context().close();

  p=await page(`window.__API.academy.language='pt';
    window.__API.db.venues.push({id:'1',name:'R',courts:2}); window.__API.db.coaches.push({id:'2',name:'Nina',certLevel:3,venueIds:['1']});
    window.__API.db.players.push({id:'10',name:'P',level:3}); window.__API.db.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10']});
    window.__API.db.charges.push({id:'60',playerId:'10',playerName:'P',period:'2024-03',kind:'monthly',description:'',amount:45,status:'due',dueOn:'2024-03-08'});`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('one academy: just its name', await p.locator('#acadName').isVisible()&&!await p.locator('#acadPick').isVisible());

  console.log('\nold late fees, and Undo in Portuguese');
  await p.locator('#tabs [data-id="payments"]').click(); await sleep(250);
  ok('Payments points at the old month', /1 em atraso noutros meses:/.test(await p.locator('#feeOlder').innerText()), await p.locator('main').innerText());
  await p.locator('[data-act="payMonth"]').click(); await sleep(200);
  ok('one tap opens it', await p.locator('.payrow').count()===1&&/2024/.test(await p.locator('.wklabel').innerText())&&await p.locator('#feeOlder').count()===0);
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(250);
  await p.locator('.ev').first().click(); await sleep(250);
  await p.locator('[data-act="moveClass"]').click(); await sleep(250);
  await p.locator('#modalRoot [data-act="moveDay"]').nth(2).click(); await sleep(250);
  await p.locator('#modalRoot [data-act="moveTo"]').first().click(); await sleep(600);
  ok('the toast says Anular', await p.locator('.tundo').innerText()==='Anular');
  ok('no errors here either', p.errs.length===0, p.errs);

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
