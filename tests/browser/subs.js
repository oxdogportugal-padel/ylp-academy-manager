/* Another coach for one session, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8965, BASE=`http://localhost:${PORT}`;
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
  /* the class runs today, so today is "that day"; Rui is busy then, Sara is free */
  const SEED=`var D=window.__API.db, wd=(new Date().getDay()+6)%7;
    D.venues.push({id:'1',name:'Riverside',courts:3});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'},{id:'3',name:'Rui Costa',certLevel:3,venueIds:['1'],email:'r@x.pt'},
      {id:'4',name:'Sara Melo',certLevel:3,venueIds:['1'],email:'s@x.pt'},{id:'5',name:'Abel Dias',certLevel:1,venueIds:[],email:'',hours:[{day:(wd+1)%7,from:'09:00',to:'10:00'}]});
    window.__API.academy.rules.coachCertification={1:2,2:7,3:10};
    D.players.push({id:'10',name:'Ana Lima',level:3,contact:'912345678'},{id:'11',name:'Bea Reis',level:3,contact:'913345678'});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:wd,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10']},
      {id:'21',venueId:'1',coachId:'3',day:wd,start:'18:30',duration:60,level:3,capacity:null,playerIds:['11']});`;
  const dlg=p=>p.locator('#modalBox').innerText(), main=p=>p.locator('main').innerText();
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);

  console.log('\nchoosing');
  await p.locator('.hrow[data-id="20"]').click(); await sleep(250);
  await p.locator('[data-act="pickSub"]').click(); await sleep(250);
  const rows=await p.locator('#modalBox .listrow').allInnerTexts();
  ok('whoever is free comes first', /Sara Melo/.test(rows[0])&&/Free at that time/.test(rows[0])&&rows.length===3, rows);
  ok('a busy coach says so', /Already teaches/.test(rows.find(r=>/Rui/.test(r))));
  ok('level and hours too', /Certified up to level 2/.test(rows.find(r=>/Abel/.test(r)))&&/Does not work/.test(rows.find(r=>/Abel/.test(r))), rows);
  await p.screenshot({path:`${OUT}/sub-pick.png`});
  await p.locator('[data-act="setSub"]').first().click(); await sleep(600);
  ok('the session says who gives it', /Sara Melo gives this session instead of Nina Hart/.test(await dlg(p)), await dlg(p));
  await p.screenshot({path:`${OUT}/sub-session.png`});
  ok('the weekly class keeps its coach', await db(p,()=>window.__API.db.classes[0].coachId==='2'&&window.__API.db.substitutes.length===1));
  await p.locator('[data-act="msgSession"]').click(); await sleep(300);
  ok('the message names the substitute', /your class will be given by Sara Melo/.test(await dlg(p)), await dlg(p));
  await closeDlg(p);
  ok('Home shows it today', /⇄ Sara Melo/.test(await p.locator('.hrow[data-id="20"]').innerText()));
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(250);
  ok('so does the calendar', /⇄ Sara/.test(await p.locator('.ev[data-id="20"]').innerText()));
  await p.screenshot({path:`${OUT}/sub-calendar.png`});
  await p.locator('[data-act="weekNext"]').click(); await sleep(250);
  ok('only that day', /Nina/.test(await p.locator('.ev[data-id="20"]').innerText())&&!/⇄/.test(await main(p)));
  await p.locator('[data-act="weekNow"]').click(); await sleep(200);
  await p.locator('[data-act="toggleFilters"]').click(); await p.locator('[data-bind="coachId"]').selectOption('4'); await sleep(250);
  ok('filtering by Sara finds it', await p.locator('.ev').count()===1);
  await p.locator('[data-act="clearFilters"]').click(); await sleep(200);
  await p.locator('.ev[data-id="21"]').click(); await sleep(250);
  await p.locator('[data-act="pickSub"]').click(); await sleep(250);
  const r2=await p.locator('#modalBox .listrow').allInnerTexts();
  ok('standing in counts as busy; the coach who is off is free', /Already teaches/.test(r2.find(r=>/Sara/.test(r)))&&/Free/.test(r2.find(r=>/Nina/.test(r))), r2);
  await p.locator('#modalBox [data-act="openSession"]').click(); await sleep(250);
  ok('Back returns to the session', await p.locator('.sesshead').count()===1);
  await closeDlg(p);

  console.log('\nundoing, and somebody faster');
  await p.locator('.ev[data-id="20"]').click(); await sleep(250);
  await p.locator('[data-act="clearSub"]').click(); await sleep(600);
  ok('the usual coach is back', !/instead of/.test(await dlg(p))&&await db(p,()=>window.__API.db.substitutes.length)===0);
  await p.evaluate(()=>{ window.__API.mode.subTaken=true; });
  await p.locator('[data-act="pickSub"]').click(); await sleep(200);
  await p.locator('[data-act="setSub"]').first().click(); await sleep(600);
  ok('a colleague who chose first is explained', /Someone else has just chosen/.test(await p.locator('body').innerText()));
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nthe substitute, on a phone');
  const COACH=id=>SEED+`window.__API.mode.role='coach'; window.__API.mode.coachId='${id}';
    var n=new Date(), two=x=>('0'+x).slice(-2), ds=k=>{var d=new Date(n.getFullYear(),n.getMonth(),n.getDate()+k); return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate());};
    D.substitutes.push({id:'70',classId:'20',date:ds(0),coachId:'4'});`;
  p=await page(COACH('4'),{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('it is on their Home today', await p.locator('.hrow[data-id="20"]').count()===1&&/My classes this week\s*1/i.test(await main(p)), await main(p));
  await p.locator('.hrow[data-id="20"]').click(); await sleep(300);
  ok('it says who for', /You are covering for Nina Hart/.test(await dlg(p)), await dlg(p));
  ok('they can take attendance, not choose substitutes', await p.locator('[data-act="mark"]').count()===3&&await p.locator('[data-act="pickSub"],[data-act="clearSub"]').count()===0);
  ok('the player is a name, not a history', await p.locator('#modalBox .plink').count()===0&&/Ana Lima/.test(await dlg(p)));
  await p.screenshot({path:`${OUT}/sub-phone.png`});
  await p.locator('[data-act="mark"][data-s="present"]').click(); await sleep(600);
  ok('the mark is saved', await db(p,()=>window.__API.db.attendance.length)===1);
  ok('other weeks are out of reach', !await p.locator('[data-act="sessNext"]').isVisible());
  await closeDlg(p);
  await p.locator('.tabbar [data-id="calendar"], #tabsM [data-id="calendar"], nav [data-id="calendar"]').locator('visible=true').first().click(); await sleep(250);
  ok('this week it is there', await p.locator('.daycard').locator('visible=true').count()===1);
  await p.locator('[data-act="weekNext"]').click(); await sleep(250);
  ok('next week it is not', await p.locator('.daycard').locator('visible=true').count()===0);
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  p=await page(COACH('2'));
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('the coach who is off sees who has it', /⇄ Sara Melo/.test(await p.locator('.hrow[data-id="20"]').innerText())&&/My classes this week\s*0/i.test(await main(p)), await main(p));
  ok('no errors for them', p.errs.length===0, p.errs);

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
