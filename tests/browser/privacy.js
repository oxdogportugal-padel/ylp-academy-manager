/* The privacy settings and the console's "delete an academy", through the real
   screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8962, BASE=`http://localhost:${PORT}`;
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

  console.log('\nhow long history is kept');
  let p=await page(`window.__API.academy.rules={classCapacity:4,feeByWeekly:{1:45}};`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(250);
  ok('an academy that never chose shows 24 months', /Old history kept\s*24 months/.test(await p.locator('.gset').innerText()));
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  ok('the form starts there', await p.inputValue('#acKeep')==='24');
  await p.locator('#acKeep').scrollIntoViewIfNeeded(); await p.screenshot({path:`${OUT}/keep-history.png`});
  ok('fees are made by hand unless asked for', await p.inputValue('#acFeeAuto')==='');
  ok('and it says when nothing runs by itself', /has not run in the last hours/.test(await p.locator('#autoNote').innerText()));
  await p.selectOption('#acFeeAuto','1');
  await p.locator('#acFeeAuto').scrollIntoViewIfNeeded(); await p.screenshot({path:`${OUT}/fee-auto.png`});
  await p.selectOption('#acKeep','0'); await p.locator('[data-act="saveModal"]').click(); await sleep(400);
  ok('"for good" is saved as 0, prices kept', await p.evaluate(()=>{const r=window.__API.academy.rules;return r.keepMonths===0&&r.feeByWeekly[1]===45;}));
  ok('and the fees on the 1st', await p.evaluate(()=>window.__API.academy.rules.feeAuto===true));
  ok('and shown', /Old history kept\s*For good/.test(await p.locator('.gset').innerText()));
  await p.context().close();
  p=await page(`window.__API.academy.rules={classCapacity:4,feeByWeekly:{1:45},feeAuto:true}; window.__API.db.autoAt=Date.now()-60000;`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(250);
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  ok('it says when it last ran', /last ran on \d/.test(await p.locator('#autoNote').innerText())&&await p.inputValue('#acFeeAuto')==='1', await p.locator('#autoNote').innerText());
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  for(const role of ['viewer','coach']){
    p=await page(`window.__API.mode.role='${role}'; window.__API.mode.coachId='2'; delete window.__API.academy.ownerEmail;
      window.__API.db.venues.push({id:'1',name:'R',courts:1}); window.__API.db.coaches.push({id:'2',name:'Nina',certLevel:3,venueIds:['1'],email:''});
      window.__API.db.players.push({id:'10',name:'P',level:3}); window.__API.db.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10']});`);
    await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
    for(const id of ['calendar','manage']){ await p.locator(`#tabs [data-id="${id}"]`).click(); await sleep(200); }
    ok(`the planner works for a ${role} without prices or emails`, p.errs.length===0&&/Level scale/.test(await p.locator('.gset').innerText()), p.errs);
    await p.context().close();
  }

  console.log('\nconsole: deleting an academy');
  p=await page(()=>{ window.__API.mode.operator=true; window.__API.mode.noAcademy=true; window.__del=[]; let there=true;
    window.__API.mode.admin=function(path,body,respond){
      if(path==='admin/academies') return respond(200,{academies:there?[{id:'777',name:'Test Club',plan:'TRIAL',maxClubs:1,maxUsers:3,clubsUsed:0,language:'pt',ownerEmail:'ana@hyve.pt'}]:[],users:[]});
      if(path==='admin/feedback') return respond(200,{feedback:[]});
      if(path==='admin/academy/delete'){ window.__del.push(body.confirm); if(window.__del.length<3) return respond(200,{ok:false,more:true}); there=false; return respond(200,{ok:true}); }
      return respond(404,{error:'?'}); }; });
  await p.goto(BASE+'/admin/',{waitUntil:'load'}); await sleep(900);
  await p.locator('[data-act="delAcademy"]').click(); await sleep(200);
  ok('it says guardian details, notes and payments go too', /guardian details, notes, attendance, payments/.test(await p.locator('#modalRoot').innerText()));
  await p.screenshot({path:`${OUT}/admin-delete.png`});
  await p.fill('#delName','test'); await p.locator('[data-act="saveModal"]').click(); await sleep(200);
  ok('the wrong name deletes nothing', await p.evaluate(()=>window.__del.length)===0&&await p.locator('#delName').count()===1);
  await p.fill('#delName','Test Club'); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('the right name deletes it, going back until it is finished', JSON.stringify(await p.evaluate(()=>window.__del))==='["Test Club","Test Club","Test Club"]');
  ok('and it leaves the list', /No academies yet/.test(await p.locator('main').innerText()));
  ok('no errors in the console', p.errs.length===0, p.errs);

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
