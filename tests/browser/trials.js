/* Trial classes, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8967, BASE=`http://localhost:${PORT}`;
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url.endsWith('/')?url+'index.html':url);
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nope');}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); 
  /* the planner keeps its functions to itself: open a door for this test only */
  const page=String(fs.readFileSync(f)), end=page.lastIndexOf('})();');
  res.end(url==='/'?page.slice(0,end)+';window.__in=function(code){return eval(code);};\n'+page.slice(end):page);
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
  const two=x=>('0'+x).slice(-2), n0=new Date(), D=k=>{ const d=new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()+k); return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate()); };
  const wd=(new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()+1).getDay()+6)%7;   /* the class runs tomorrow */
  const SEED=`var D=window.__API.db;
    D.venues.push({id:'1',name:'Riverside',courts:3});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'});
    D.players.push({id:'10',name:'Ana Lima',level:3},{id:'11',name:'Tom Reis',level:3,contact:'912000111'},{id:'12',name:'Eva Dias',level:3,contact:'912000222'});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:${wd},start:'18:00',duration:90,level:3,capacity:3,playerIds:['10']});
    D.trials.push({id:'60',playerId:'11',classId:'20',date:'${D(-6)}',outcome:''},{id:'61',playerId:'12',classId:'20',date:'${D(-6)}',outcome:''});
    D.attendance.push({id:'80',classId:'20',date:'${D(-6)}',playerId:'11',status:'present'},{id:'81',classId:'20',date:'${D(-6)}',playerId:'12',status:'absent'},{id:'82',classId:'20',date:'${D(-6)}',playerId:'10',status:'present'});`;
  const db=(p,f)=>p.evaluate(f), row=(p,n)=>p.locator('.trow',{hasText:n}), modal=p=>p.locator('#modalBox');
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);

  console.log('\nwhat needs an answer');
  ok('Home says so', /2 trial classes waiting for an answer/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
  await p.locator('#tabs [data-id="waitlist"]').click(); await sleep(250);
  ok('who came is asked about, who did not is offered another session', /Did they join/.test(await row(p,'Tom Reis').innerText())&&/Did not come/.test(await row(p,'Eva').innerText())&&await row(p,'Eva').locator('[data-act="findTrial"]').count()===1);
  await p.screenshot({path:`${OUT}/trials.png`});

  console.log('\nbooking someone new');
  await p.locator('[data-act="newTrial"]').click(); await sleep(200);
  await p.fill('#tName','Leo Pinto'); await p.fill('#tContact','912345678'); await p.$eval('#tLevel',e=>{e.value='3';e.dispatchEvent(new Event('input'));});
  await p.locator('#tMinor').check();
  await modal(p).locator('.mfoot .primary').click(); await sleep(200);
  ok('under 18 needs a guardian', await p.locator('#tGName').isVisible()&&await db(p,()=>window.__API.db.players.length)===3);
  await p.fill('#tGName','Rita Pinto'); await p.fill('#tGContact','913333333');
  await modal(p).locator('.mfoot .primary').click(); await sleep(300);
  ok('sessions with a free seat are offered', await modal(p).locator('[data-act="bookTrial"]').count()===4, await modal(p).innerText());
  ok('nothing is saved before one is chosen', await db(p,()=>window.__API.db.players.length)===3);
  await p.screenshot({path:`${OUT}/trial-pick.png`});
  await modal(p).locator('[data-act="bookTrial"]').first().click(); await sleep(700);
  let t=await db(p,()=>window.__API.db.trials.slice(-1)[0]), leo=await db(p,()=>window.__API.db.players.slice(-1)[0]);
  ok('the player is saved and booked', leo.name==='Leo Pinto'&&leo.guardianName==='Rita Pinto'&&t.playerId===leo.id&&t.date===D(1), {t,leo});
  ok('a message to the guardian is ready', /Rita/.test(await modal(p).innerText())&&/Leo Pinto's trial class is booked/.test(await modal(p).innerText())&&/351913333333/.test(await modal(p).innerHTML()), await modal(p).innerText());
  await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);

  console.log('\nin the class');
  await p.evaluate(()=>{}); await p.locator('#tabs [data-id="calendar"]').click(); await sleep(300);
  if(!await p.locator('.ev[data-id="20"]').count()){ await p.locator('[data-act="weekNext"]').click(); await sleep(300); }
  await p.locator('.ev[data-id="20"]').first().click(); await sleep(300);
  const next=()=>modal(p).innerText();
  if(!/Leo Pinto/.test(await next())){ await modal(p).locator('[data-act="sessNext"]').click(); await sleep(250); }
  ok('the session shows them as a trial', /Leo Pinto/.test(await next())&&/1 trial\b/.test(await next())&&/2 of 3/.test(await next()), await next());
  await p.screenshot({path:`${OUT}/trial-session.png`});
  await modal(p).locator('[data-act="trialHere"]').click(); await sleep(200);
  await p.fill('#tName','Ana Lima'); await modal(p).locator('.mfoot .primary').click(); await sleep(250);
  ok('a name already on file is asked about', /same person/i.test(await next()));
  await modal(p).locator('[data-act="whoSame"]').click(); await sleep(600);
  ok('someone with a weekly class is refused, in words', /already has a weekly class/.test(await p.locator('body').innerText())&&await db(p,()=>window.__API.db.trials.length)===3);

  console.log('\nanswers');
  await p.locator('#tabs [data-id="waitlist"]').click(); await sleep(250);
  await row(p,'Tom Reis').locator('[data-act="msgTrial"]').click(); await sleep(250);
  ok('a message asks how it went', /Did you enjoy the trial class/.test(await next()), await next());
  await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await row(p,'Tom Reis').locator('[data-act="joinTrial"]').click(); await sleep(250);
  await p.screenshot({path:`${OUT}/trial-join.png`});
  await modal(p).locator('[data-act="enrolTrial"]').click(); await sleep(700);
  ok('joining gives the weekly seat', await db(p,()=>window.__API.db.classes[0].playerIds.indexOf('11')>=0&&window.__API.db.trials[0].outcome==='joined'));
  ok('and is counted', /1 tried, 1 joined/.test(await p.locator('#trialRate').innerText()), await p.locator('#trials').innerText());
  await row(p,'Eva').locator('[data-act="noTrial"]').click(); await sleep(250);
  await p.locator('#tForget').check(); await modal(p).locator('.mfoot .primary').click(); await sleep(900);
  ok('someone who will not join can be forgotten, and still counts', await db(p,()=>!window.__API.db.players.some(x=>x.id==='12')&&window.__API.db.trials[1].playerId===null)&&/2 tried, 1 joined/.test(await p.locator('#trialRate').innerText()), await p.locator('#trials').innerText());

  console.log('\na cancelled session');
  await p.context().close();
  p=await page(SEED+`D.trials=[{id:'62',playerId:'11',classId:'20',date:'${D(1)}',outcome:''}]; D.closures.push({id:'50',classId:'20',venueId:null,from:'${D(1)}',to:'${D(1)}',reason:'rain',makeup:true});`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="waitlist"]').click(); await sleep(250);
  ok('the trial needs a new session', /Needs a new session/.test(await row(p,'Tom Reis').innerText()));
  await row(p,'Tom Reis').locator('[data-act="msgTrial"]').click(); await sleep(250);
  ok('they are told, and promised no make-up', /is cancelled/.test(await next())&&/rain/.test(await next())&&!/make-up/i.test(await next()), await next());
  await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await row(p,'Tom Reis').locator('[data-act="findTrial"]').click(); await sleep(250);
  await modal(p).locator('[data-act="bookTrial"]').first().click(); await sleep(700);
  ok('the same trial moves', await db(p,()=>window.__API.db.trials.length)===1&&await db(p,()=>window.__API.db.trials[0].date)===D(8));
  await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.evaluate(()=>{ window.__API.mode.trialFull=true; });
  await p.locator('[data-act="newTrial"]').click(); await sleep(200);
  await p.fill('#tName','Eva Dias'); await modal(p).locator('.mfoot .primary').click(); await sleep(200);
  await modal(p).locator('[data-act="whoSame"]').click(); await sleep(250);
  await modal(p).locator('[data-act="bookTrial"]').first().click(); await sleep(600);
  ok('a seat taken meanwhile is said, not hidden', /No seat left/.test(await p.locator('body').innerText())&&await db(p,()=>window.__API.db.trials.length)===1);
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\non a phone, in Portuguese; and who sees it');
  p=await page(SEED+`window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('[data-act="tab"][data-id="waitlist"]').locator('visible=true').first().click(); await sleep(300);
  ok('it fits', /Aulas experimentais/i.test(await p.locator('main').innerText())&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), await p.locator('main').innerText());
  await p.screenshot({path:`${OUT}/trials-phone.png`});
  await p.context().close();
  p=await page(SEED+`window.__API.mode.role='viewer';`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('a viewer is not asked to answer', !/waiting for an answer/.test(await p.locator('main').innerText()));
  await p.locator('#tabs [data-id="waitlist"]').click(); await sleep(250);
  ok('and has no buttons', await p.locator('#trials button:visible:not(.plink)').count()===0);
  await p.context().close();
  p=await page(SEED+`window.__API.mode.role='coach'; window.__API.mode.coachId='2'; D.trials.push({id:'63',playerId:'11',classId:'20',date:'${D(1)}',outcome:''});`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('a coach is not either', !/waiting for an answer/.test(await p.locator('main').innerText()));
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(300);
  if(!await p.locator('.ev[data-id="20"]').count()){ await p.locator('[data-act="weekNext"]').click(); await sleep(300); }
  await p.locator('.ev[data-id="20"]').first().click(); await sleep(300);
  if(!/Tom Reis/.test(await modal(p).innerText())){ await modal(p).locator('[data-act="sessNext"]').click(); await sleep(250); }
  ok('but sees who is trying their class', /Tom Reis/.test(await modal(p).innerText())&&await modal(p).locator('[data-act="trialHere"]:visible, [data-act="delTrial"]:visible').count()===0, await modal(p).innerText());
  ok('no errors for them', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
