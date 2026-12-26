/* Changes made by two people at once, saves the server refuses, and two players
   with the same name, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8961, BASE=`http://localhost:${PORT}`;
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url==='/'?'index.html':url);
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


const SEED=`const D=window.__API.db;
  D.venues.push({id:'1',name:'Riverside',courts:3});
  D.coaches.push({id:'2',name:'Alex Reed',certLevel:3,venueIds:['1'],email:''});
  for(let i=0;i<6;i++) D.players.push({id:String(10+i),name:'Player '+i,level:3,contact:i===0?'912 000 111':''});
  D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,field:null,playerIds:['10']});`;
const WAITING=`D.requests.push({id:'30',name:'player 0',level:3,venueId:'1',sessions:1,windows:[{day:1,from:'18:00',to:'21:00'}],placed:[]},
  {id:'31',name:'Marta N',level:3,venueId:'1',sessions:2,windows:[{day:1,from:'18:00',to:'21:00'}],placed:[]});`;
const roster=p=>p.evaluate(()=>window.__API.db.classes.find(k=>k.id==='20').playerIds.join());
const toastText=p=>p.evaluate(()=>{const e=document.getElementById('toastEl');return e&&e.style.display!=='none'?e.innerText:'';});
const bannerOn=p=>p.evaluate(()=>document.getElementById('banner').className==='on');
async function open(setup,opts,q){ const p=await page(setup,opts); await p.goto(BASE+'/'+(q||''),{waitUntil:'load'}); await sleep(900); return p; }
const tab=async(p,id)=>{ await p.locator(`#tabs [data-id="${id}"]`).click(); await sleep(250); };
const place=async(p,name)=>{ await tab(p,'place'); await p.fill('#ppName',name);
  await p.evaluate(()=>{const l=document.getElementById('ppLevel');l.value=3;}); await p.locator('[data-act="ppSearch"]').click(); await sleep(250); };

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\ntwo people, one class');
  let p=await open(SEED);
  await tab(p,'calendar'); await p.locator('.ev[data-id="20"]').click(); await sleep(200);
  await p.locator('[data-act="addToClass"]').click(); await sleep(200);
  /* a colleague adds Player 1 and moves the class while this list is open */
  await p.evaluate(()=>{const k=window.__API.db.classes[0]; k.playerIds.push('11'); k.start='19:00';});
  await p.locator('[data-act="enrol"][data-p="12"]').click(); await sleep(500);
  ok('the colleague’s player and mine are both in', await roster(p)==='10,11,12', await roster(p));
  ok('and their new time stands', await p.evaluate(()=>window.__API.db.classes[0].start)==='19:00');
  ok('the open dialog shows it straight away', /19:00/.test(await p.locator('#modalBody h3').first().innerText())&&/Player 1/.test(await p.locator('#modalBody').innerText()));
  /* the edit form was opened before the change */
  await closeDlg(p); await p.locator('.ev[data-id="20"]').click(); await sleep(200);
  await p.locator('[data-act="editClass"]').click(); await sleep(200);
  await p.evaluate(()=>{window.__API.db.classes[0].playerIds=['10','12','13'];});
  await p.selectOption('#kDur','90'); await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('an edit form left open does not undo the roster', await roster(p)==='10,12,13', await roster(p));
  ok('and its own change is saved', await p.evaluate(()=>window.__API.db.classes[0].duration)===90);
  ok('nothing failed on the page', p.errs.length===0, p.errs);

  console.log('\nrefused saves');
  await p.locator('.ev[data-id="20"]').click(); await sleep(200);
  await p.locator('[data-act="addToClass"]').click(); await sleep(200);
  await p.evaluate(()=>{window.__API.db.classes[0].playerIds.push('15');});
  await p.locator('[data-act="enrol"][data-p="11"]').click(); await sleep(500);
  ok('a seat just taken by a colleague: "Class is full."', /Class is full/.test(await toastText(p)), await toastText(p));
  ok('without the "not saved" banner', !(await bannerOn(p)));
  ok('and the screen shows who has it', /Player 5/.test(await p.locator('#modalBody').innerText()));
  await closeDlg(p);
  await p.evaluate(()=>{window.__API.mode.refuseSave={classes:{code:'gone',status:404}};});
  await p.locator('.ev[data-id="20"]').click(); await sleep(200);
  await p.locator('[data-act="moveClass"]').click(); await sleep(200);
  await p.locator('[data-act="moveDay"][data-id="2"]').click(); await sleep(150);
  if(!await p.locator('[data-act="moveTo"]').count()){ await p.locator('[data-act="moveAll"]').click(); await sleep(150); }
  await p.locator('[data-act="moveTo"]').first().click({timeout:5000}); await sleep(500);
  ok('a move that is refused never says "Moved"', /already deleted/.test(await toastText(p)), await toastText(p));
  await p.context().close();

  console.log('\nopening a class from the waiting list');
  p=await open(SEED+WAITING+`window.__API.mode.refuseSave={classes:{code:'boom',status:500}};`);
  await tab(p,'waitlist'); await p.locator('[data-act="openFormable"]').click(); await sleep(300);
  ok('a name already on the list is asked about', /Is this the same person\?/.test(await p.locator('.mhead').innerText()));
  ok('with what tells them apart', /912 000 111/.test(await p.locator('#modalBody').innerText())&&/Mon 18:00/.test(await p.locator('#modalBody').innerText()));
  await p.screenshot({path:`${OUT}/same-name.png`});
  await p.locator('.mfoot [data-act="closeModal"]').click(); await sleep(400);
  ok('cancelling changes nothing', await p.evaluate(()=>window.__API.db.classes.length===1&&window.__API.db.players.length===6));
  await p.locator('[data-act="openFormable"]').click(); await sleep(300);
  await p.locator('[data-act="whoSame"]').click(); await sleep(700);
  ok('if the class is not saved nobody is marked placed', await p.evaluate(()=>window.__API.db.requests.every(q=>!q.placed.length)));
  ok('and it does not say "Class opened."', !/Class opened/.test(await toastText(p))&&await bannerOn(p));
  await p.context().close();

  p=await open(SEED+WAITING);
  await tab(p,'waitlist'); await p.locator('[data-act="openFormable"]').click(); await sleep(300);
  await p.locator('[data-act="whoNew"]').click(); await sleep(900);
  let d=await p.evaluate(()=>{const D=window.__API.db;return {k:D.classes[1],n:D.players.filter(x=>x.name.toLowerCase()==='player 0').map(x=>x.id),q:D.requests};});
  ok('"someone else" makes a second player with that name', d.n.length===2&&d.k&&d.k.playerIds.length===2&&!d.k.playerIds.includes('10'), d);
  ok('both are marked placed', d.q.every(q=>q.placed.length===1));
  ok('and the request remembers which player it was', d.q[0].playerId===d.n[1]&&!!d.q[1].playerId, d.q);
  ok('nothing failed on the page', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nplace a player');
  p=await open(SEED);
  await place(p,'Player 1');
  await p.locator('[data-act="ppBook"]').first().click(); await sleep(300);
  await p.locator('[data-act="whoSame"]').click(); await sleep(500);
  ok('"same person" books the player already there', await roster(p)==='10,11'&&await p.evaluate(()=>window.__API.db.players.length)===6, await roster(p));
  await place(p,'Rita Q');
  await p.evaluate(()=>{window.__API.db.classes[0].playerIds=['10','11','12','13'];});
  await p.locator('[data-act="ppBook"]').first().click(); await sleep(600);
  ok('a refused booking is not counted as booked', /0 of 1 booked/.test(await p.locator('#app, main, body').first().innerText()));
  await p.locator('[data-act="ppWait"]').click(); await sleep(500);
  ok('and the rest waits, linked to the player just made', await p.evaluate(()=>{const D=window.__API.db,q=D.requests[0];return !!q&&q.placed.length===0&&q.playerId===D.players[6].id;}));
  await p.context().close();

  console.log('\nadding a list, removing a player');
  p=await open(SEED);
  await tab(p,'manage'); await p.locator('[data-act="sub"][data-id="players"]').first().click(); await sleep(200);
  await p.locator('[data-act="importPlayers"]').first().click(); await sleep(200);
  await p.fill('#impText','Nova Um, 3\nNova Dois, 4');
  await p.evaluate(()=>{window.__API.mode.failSave=true;});
  await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('a list that was not saved says so', /0 of 2 were saved/.test(await p.locator('#modalRoot').innerText()), await p.locator('#modalRoot').innerText());
  await p.evaluate(()=>{window.__API.mode.failSave=false; window.__API.calls.length=0;});
  await closeDlg(p);
  await p.locator('[data-act="delPlayer"][data-id="10"]').first().click(); await sleep(200);
  await p.locator('[data-act="saveModal"]').click(); await sleep(200);
  await p.evaluate(()=>dispatchEvent(new Event('pagehide'))); await sleep(400);   /* the wait for an undo is over */
  ok('deleting a player frees the seat with one request', await roster(p)===''&&await p.evaluate(()=>window.__API.calls.filter(c=>c==='save').length)===0);
  await p.context().close();

  console.log('\non a phone, in Portuguese');
  p=await open(SEED+WAITING+`window.__API.academy.language='pt';`,{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  await p.locator('#bnav [data-id="waitlist"]').click(); await sleep(250);
  await p.locator('[data-act="openFormable"]').click(); await sleep(300);
  ok('the question is in Portuguese', /É a mesma pessoa\?/.test(await p.locator('.mhead').innerText()));
  ok('and fits the screen', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.mfoot .btn')].every(b=>b.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0)));
  await p.screenshot({path:`${OUT}/same-name-phone-pt.png`});

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
