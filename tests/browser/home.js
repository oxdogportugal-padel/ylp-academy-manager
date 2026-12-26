/* Home screen and the interactive guided setup. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8951, BASE=`http://localhost:${PORT}`;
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
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'pt-PT'},opts));
  const p=await ctx.newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript('window.__API.academy.language="pt";'+(setup||''));
  return p;
}
const shown=(p,sel)=>p.evaluate(s=>{const e=document.querySelector(s); return !!e && getComputedStyle(e).display!=='none' && e.getBoundingClientRect().height>0;},sel);

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\nhome');
  /* invented week: one class today (so "Today" has something), one weak class */
  const SEED=`const D=window.__API.db, today=(new Date().getDay()+6)%7;
    D.venues.push({id:'1',name:'Riverside',courts:2});
    D.coaches.push({id:'2',name:'Alex Reed',certLevel:3,venueIds:['1'],email:''});
    for(let i=0;i<6;i++) D.players.push({id:String(10+i),name:'P'+i,level:3});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:today,start:'23:30',duration:60,level:3,capacity:null,playerIds:['10','11','12','13']},
                   {id:'21',venueId:'1',coachId:'2',day:(today+1)%7,start:'18:00',duration:60,level:3,capacity:null,playerIds:['14']});
    D.requests.push({id:'30',name:'W1',level:3,venueId:'1',sessions:1,windows:[{day:1,from:'18:00',to:'21:00'}],placed:[]});`;
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('Home is the first screen', await p.evaluate(()=>document.querySelector('#tabs .on').dataset.id)==='home');
  const tiles=await p.$$eval('.kpi',k=>k.map(x=>({l:x.querySelector('.kpil').textContent,v:x.querySelector('.kpiv').textContent})));
  ok('four stat tiles', tiles.length===4, tiles);
  ok('seats filled is right (5 of 8 = 63%)', tiles[0].v==='63%', tiles[0]);
  ok('classes this week', tiles[1].v==='2', tiles[1]);
  ok('players in a class (5 of 6)', tiles[2].v==='5', tiles[2]);
  ok('waiting', tiles[3].v==='1' && /Lista de espera/.test(tiles[3].l), tiles[3]);
  ok('the date reads naturally', await p.evaluate(()=>{const t=document.querySelector('.hello .small').textContent; return t[0]===t[0].toUpperCase() && !/ De /.test(t);}));
  ok('today lists today\'s class', await p.locator('.hrow').count()===1 && /23:30/.test(await p.locator('.hrow').innerText()));
  const attn=await p.locator('.arow').allInnerTexts();
  ok('needs attention: the near-empty class', attn.some(x=>/1 aula com um jogador ou nenhum/.test(x)), attn);
  ok('needs attention: the player with no class', attn.some(x=>/1 jogador sem nenhuma aula/.test(x)), attn);
  ok('needs attention: the coach without a sign-in', attn.some(x=>/treinador ainda sem acesso/.test(x)), attn);
  ok('seven day meters', await p.locator('.mrow').count()===7);
  ok('quick actions for someone who can edit', await p.locator('.qa').count()===3);
  ok('no setup card once the academy is set up', !(await shown(p,'.hero')));
  await p.screenshot({path:`${OUT}/home.png`,fullPage:true});
  await p.locator('.arow', {hasText:'com um jogador ou nenhum'}).locator('button').click(); await sleep(200);
  ok('an attention row takes you where it is fixed', await p.evaluate(()=>document.querySelector('#tabs .on').dataset.id==='manage' && document.querySelector('.sub .on').dataset.id==='classes'));
  await p.locator('#tabs [data-id="home"]').click(); await p.locator('.kpi').nth(3).click(); await sleep(150);
  ok('a tile takes you to its screen', await p.evaluate(()=>document.querySelector('#tabs .on').dataset.id)==='waitlist');
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  p=await page(SEED+'window.__API.mode.role="viewer";');
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('a viewer gets Home without action buttons', await p.locator('.kpi').count()===4 && await p.locator('.qa').count()===0 && !(await shown(p,'.hero')));
  await p.context().close();

  p=await page(SEED,{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('on a phone Home fits the width', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  ok('and Home is the first tab of six', JSON.stringify(await p.$$eval('#bnav [data-act="tab"]',b=>b.map(x=>x.dataset.id)))==='["home","calendar","place","waitlist","payments","manage"]');
  await p.screenshot({path:`${OUT}/home-phone.png`,fullPage:true});
  await p.context().close();

  console.log('\nguided setup, done through the real screens');
  p=await page('');
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('an empty academy opens on the setup card', await shown(p,'.hero') && /Começar a configuração guiada/.test(await p.locator('.hero').innerText()));
  ok('which counts the five guided steps', /0 de 5/.test(await p.locator('.hero').innerText()));
  ok('and offers the sample week once', await p.locator('[data-act="loadDemo"]').count()===1);
  await p.screenshot({path:`${OUT}/home-empty.png`});
  await p.locator('[data-act="onbStart"]').click(); await sleep(400);
  const step=async()=>p.evaluate(()=>({title:(document.querySelector('#onbTitle')||{}).textContent,
    hi:(document.querySelector('.onbhi')||{dataset:{}}).dataset.act, card:!!document.querySelector('.ocard')}));
  let s=await step();
  ok('step 1 takes you to Clubs and points at "New club"', /Adicione o seu clube/.test(s.title) && s.hi==='newVenue', s);
  await p.screenshot({path:`${OUT}/onb-1.png`});
  await p.locator('.onbhi').click(); await sleep(200);
  ok('the guide steps aside while the form is open', !(await step()).card);
  await p.fill('#vName','Riverside'); await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  s=await step();
  ok('saving the club moves on to the coach by itself', /Adicione um treinador/.test(s.title) && s.hi==='newCoach', s);
  await p.locator('.onbhi').click(); await sleep(200);
  await p.fill('#cName','Alex Reed'); await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  s=await step();
  ok('then the players, pointing at "Paste a list"', /Adicione os jogadores/.test(s.title) && s.hi==='importPlayers', s);
  await p.locator('.onbhi').click(); await sleep(200);
  await p.fill('#impText','Ana P., 3\nBruno C., 3\nCarla D., 3'); await p.locator('[data-act="saveModal"]').click(); await sleep(1200);
  s=await step();
  ok('then the first class, on the calendar', /Crie a primeira aula/.test(s.title) && s.hi==='newClass' &&
    await p.evaluate(()=>document.querySelector('#tabs .on').dataset.id)==='calendar', s);
  await p.locator('.onbhi').click(); await sleep(200);
  await p.selectOption('#kDay','1'); await p.fill('#kStart','19:00');
  await p.$eval('#kLevel',e=>{e.value='3';e.dispatchEvent(new Event('input'));});
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  s=await step();
  ok('then placing a player, on Place a player', /Colocar um jogador/.test(s.title) && s.hi==='ppSearch', s);
  await p.fill('#ppName','Diana E.'); await p.$eval('#ppLevel',e=>{e.value='3';e.dispatchEvent(new Event('input'));});
  await p.locator('[data-act="ppSearch"]').click(); await sleep(300);
  await p.locator('[data-act="ppBook"]').first().click(); await sleep(1200);
  ok('booking the player finishes the setup', !(await shown(p,'.ocard')) && await p.evaluate(()=>document.querySelector('#tabs .on').dataset.id)==='home');
  ok('and says so', /configurada/.test(await p.locator('#toastEl').innerText()));
  ok('finishing is recorded', await p.evaluate(()=>window.__API.calls.includes('tutorial')));
  ok('Home no longer shows the setup card', !(await shown(p,'.hero')));
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  p=await page('');
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('[data-act="onbStart"]').click(); await sleep(300);
  await p.locator('[data-act="onbSkip"]').click(); await sleep(300);
  ok('a step can be skipped', /Adicione um treinador/.test((await step()).title));
  await p.locator('#tabs [data-id="home"]').click(); await sleep(200);
  ok('wandering off keeps the guide, offering "Show me where"', await shown(p,'.ocard') && await shown(p,'[data-act="onbShow"]'));
  await p.locator('[data-act="onbShow"]').click(); await sleep(300);
  ok('"Show me where" goes back to the step', (await step()).hi==='newCoach');
  await p.reload({waitUntil:'load'}); await sleep(1000);
  ok('a reload picks the guide up again', await shown(p,'.ocard'));
  await p.locator('[data-act="onbExit"]').click(); await sleep(200);
  ok('"Finish later" puts it away; Home offers to continue', !(await shown(p,'.ocard')) && /configuração guiada/i.test(await p.locator('.hero').innerText()));
  await p.context().close();

  console.log('\ninteractive guided tour, under Gerir');
  p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(150);
  await p.locator('.sub [data-id="guide"]').click(); await sleep(200);
  ok('Gerir has "Visita guiada interativa"', /Visita guiada interativa/.test(await p.locator('.sub [data-id="guide"]').innerText()));
  ok('nine chapters for an owner', await p.locator('.gch').count()===9);
  ok('the PDF can be downloaded', (await p.locator('a[href$="Bandeja-Guia.pdf"]').count())===1);
  await p.screenshot({path:`${OUT}/guide-menu.png`});
  await p.locator('.gch').first().click(); await sleep(500);
  const g=async()=>p.evaluate(()=>({title:(document.querySelector('#guideTitle')||{}).textContent,
    view:(document.querySelector('#tabs .on')||{dataset:{}}).dataset.id,
    hi:(()=>{const e=document.querySelector('.guidehi'); return e?e.className:'';})()}));
  let st=await g();
  ok('chapter 1 opens Home and points at the numbers', st.title==='A semana em números' && st.view==='home' && /kpis/.test(st.hi), st);
  await p.screenshot({path:`${OUT}/guide-stop.png`});
  await p.locator('#guideNext').click(); await sleep(300);
  st=await g();
  ok('Next moves to the next part', st.title==='Hoje' && /hcard/.test(st.hi), st);
  await p.locator('[data-act="guideBack"]').click(); await sleep(300);
  ok('Back goes back', (await g()).title==='A semana em números');
  for(let i=0;i<4;i++){ await p.locator('#guideNext').click(); await sleep(250); }
  st=await g();
  ok('the end of a chapter leads into the next one, on its own screen', st.title==='A semana' && st.view==='calendar' && /cal/.test(st.hi), st);
  await p.keyboard.press('Escape'); await sleep(250);
  ok('Escape closes it and returns to the chapter list', !(await shown(p,'.gcard2')) && await shown(p,'.gchapters'));
  ok('the finished chapter is ticked', (await p.locator('.gch.done').count())===1 && /✓/.test(await p.locator('.gch').first().innerText()));
  await p.locator('.gch').nth(5).click(); await sleep(400);
  ok('any chapter can be opened directly', (await g()).view==='waitlist');
  await p.locator('[data-act="guideClose"]').click(); await sleep(200);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  p=await page(SEED+'window.__API.mode.role="viewer";');
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await p.locator('.sub [data-id="guide"]').click(); await sleep(200);
  const vch=await p.locator('.gch b').allInnerTexts();
  ok('a viewer gets no Place or Waiting list chapters', !vch.some(x=>/Colocar|Lista de espera/.test(x)) && vch.length===6, vch);
  ok('and the calendar chapter skips "New class"', /4 passos/.test(await p.locator('.gch',{hasText:'Calendário'}).innerText()));
  await p.context().close();

  p=await page('');
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await p.locator('.sub [data-id="guide"]').click(); await sleep(200);
  ok('an unfinished setup is offered from the guide too', await p.locator('.note [data-act="onbStart"]').count()===1);
  await p.locator('.gch').first().click(); await sleep(400);
  ok('on an empty academy a missing part is explained, not left blank', /aparece quando a academia tiver alguns dados/.test(await p.locator('.gcard2').innerText()));
  await p.context().close();

  console.log(`${pass} passed, ${fail} failed`);
  await browser.close(); srv.close(); process.exit(fail?1:0);
})();
