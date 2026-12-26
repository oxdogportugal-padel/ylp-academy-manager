/* The player card (classes, a year of attendance, make-ups, payments, level
   history, coach notes) and the message composer (WhatsApp / email / copy for
   cancellations, make-ups, fee reminders and general notes). Invented names. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8959, BASE=`http://localhost:${PORT}`;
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
  const p=await ctx.newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(setup||'');
  await p.clock.install({time:new Date('2026-12-09T12:00:00')});
  return p;
}
const db=(p,f)=>p.evaluate(f);
const closeDlg=async p=>{ if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200); };
const hrefs=p=>p.$$eval('.msgrow a[data-msg]',a=>a.map(x=>x.getAttribute('href')));

const SEED=`window.__API.mode.today='2026-12-09';
  const A=window.__API.academy; A.rules=Object.assign({},A.rules,{feeByWeekly:{1:45,2:80},feeDueDay:8,feeCurrency:'EUR'});
  const D=window.__API.db;
  D.venues.push({id:'1',name:'Riverside',courts:2});
  D.coaches.push({id:'2',name:'Rui Costa',certLevel:3,venueIds:['1'],email:'rui@hyve.pt'},
                 {id:'3',name:'Sara Neves',certLevel:3,venueIds:['1'],email:'sara@hyve.pt'});
  D.players.push({id:'10',name:'Ana Lima',level:3,contact:'912 345 678'},
                 {id:'11',name:'Tomás Sá',level:3,minor:true,guardianName:'Marta Sá',guardianContact:'marta@example.com, 913 000 111',contact:''},
                 {id:'12',name:'Carla Reis',level:3,contact:''},
                 {id:'13',name:'Duarte Paz',level:4,contact:'duarte@example.com'});
  D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10','11','12']},
                 {id:'21',venueId:'1',coachId:'2',day:3,start:'19:00',duration:60,level:3,capacity:null,playerIds:['10','11']},
                 {id:'22',venueId:'1',coachId:'3',day:1,start:'20:00',duration:60,level:4,capacity:null,playerIds:['13']});
  [['2026-12-07','present'],['2026-11-30','present'],['2026-11-23','excused'],['2026-11-16','absent'],['2026-11-09','present']]
    .forEach((a,i)=>D.attendance.push({id:String(300+i),classId:'20',playerId:'10',date:a[0],status:a[1]}));
  D.closures.push({id:'40',classId:'21',from:'2026-12-10',to:'2026-12-10',reason:'Court repairs',makeup:true});
  D.makeups.push({id:'50',playerId:'10',fromClassId:'21',fromDate:'2026-12-10',reason:'cancelled',closureId:'40',status:'open',expiresOn:'2027-01-09'});
  D.charges.push({id:'60',playerId:'10',playerName:'Ana Lima',period:'2026-12',kind:'monthly',description:'',amount:80,status:'due',dueOn:'2026-12-08'},
                 {id:'61',playerId:'11',playerName:'Tomás Sá',period:'2026-12',kind:'monthly',description:'',amount:80,status:'due',dueOn:'2026-12-08'},
                 {id:'62',playerId:'10',playerName:'Ana Lima',period:'2026-11',kind:'monthly',description:'',amount:80,status:'paid',dueOn:'2026-11-08',paidOn:'2026-11-05',method:'cash'});
  D.notes.push({id:'70',playerId:'10',kind:'level',body:'2.5',notedOn:'2026-03-01',authorEmail:'ana@hyve.pt',author:'Ana'},
               {id:'71',playerId:'10',kind:'level',body:'2.5 → 3',notedOn:'2026-10-01',authorEmail:'ana@hyve.pt',author:'Ana'},
               {id:'72',playerId:'10',kind:'note',body:'Backhand volley much better',notedOn:'2026-12-01',authorEmail:'sara@hyve.pt',author:'Sara'});`;

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\nplayer card — owner');
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(150);
  await p.locator('.sub [data-id="players"]').click(); await sleep(200);
  ok('player names in the list open their card', await p.locator('.plink',{hasText:'Ana Lima'}).count()>=1);
  await p.locator('.plink',{hasText:'Ana Lima'}).first().click(); await sleep(500);
  let card=await p.locator('#modalBody').innerText();
  ok('the card is the wide dialog', await p.locator('#modalBox.wide').count()===1);
  ok('it lists her two classes', /2 classes a week/.test(card) && /Mon 18:00/.test(card) && /Thu 19:00/.test(card), card);
  ok('attendance: 3 of 5, 60%', /60%/.test(card) && /came to 3 of 5/.test(card), card);
  ok('one dot per session taken', await p.locator('.attdots .adot2').count()===5);
  ok('make-ups: one owed', /1 owed · 0 booked/.test(card), card);
  ok('payments: what she owes, overdue', /€80\.00 unpaid/.test(card) && await p.locator('#modalBody .chip.bad').count()>=1, card);
  ok('level history, newest first', /from 2\.5 to 3/.test(card) && /started at 2\.5/.test(card) && card.indexOf('from 2.5 to 3')<card.indexOf('started at 2.5'), card);
  ok('a coach\'s note is there with its author', /Backhand volley much better/.test(card) && /Sara/.test(card));
  ok('the owner may delete any note', await p.locator('[data-act="delNote"]').count()===1);
  await p.locator('#noteText').fill('Sore shoulder, go easy');
  await p.locator('[data-act="addNote"]').click(); await sleep(500);
  ok('a note is saved for the player', await db(p,()=>window.__API.db.notes.some(n=>n.playerId==='10'&&n.body==='Sore shoulder, go easy')));
  ok('…and appears at the top', /Sore shoulder, go easy[\s\S]*Backhand volley/.test(await p.locator('#modalBody').innerText()));
  await p.screenshot({path:`${OUT}/history-card.png`});
  const delNote=async()=>{ await p.locator('.pnote',{hasText:'Backhand volley'}).locator('[data-act="delNote"]').click(); await sleep(300); };
  await delNote();
  ok('a deleted note leaves the card, with a way back', await p.locator('.pnote',{hasText:'Backhand volley'}).count()===0);
  await p.locator('.toast .tundo').click(); await sleep(200);
  ok('undo brings it back', await p.locator('.pnote',{hasText:'Backhand volley'}).count()===1&&await db(p,()=>window.__API.db.notes.some(n=>n.id==='72')));
  await delNote(); await p.fill('#noteText','half a sentence');
  await p.evaluate(()=>dispatchEvent(new Event('pagehide'))); await sleep(400);   /* the wait for an undo is over */
  ok('what is being written meanwhile stays', await p.inputValue('#noteText')==='half a sentence');
  ok('deleting a note removes it', await db(p,()=>!window.__API.db.notes.some(n=>n.id==='72')));

  /* the reminder from the card: one overdue fee, sent to her phone */
  await p.locator('[data-act="remindPlayer"]').click(); await sleep(400);
  let h=await hrefs(p);
  ok('the fee reminder opens with one recipient', await p.locator('.msgrow').count()===1);
  ok('…a WhatsApp link to her number with the Portuguese prefix', h.length===1 && h[0].startsWith('https://wa.me/351912345678?text='), h);
  let txt=decodeURIComponent(h[0].split('text=')[1]);
  ok('…naming the month, amount and due date', /Hello Ana! A reminder that your December 2026 fee \(€80\.00\) is still unpaid\. It was due on/.test(txt), txt);
  ok('…signed by the academy', /Thank you, The Hyve/.test(txt), txt);
  ok('without a way to pay, it suggests adding one', /add how to pay in Manage › Academy/.test(await p.locator('#msgBody').innerText()));
  await closeDlg(p);

  /* how to pay lives with the academy settings */
  await p.locator('.sub [data-id="academy"]').click(); await sleep(150);
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  await p.locator('#acPayHow').fill('MB Way 912 000 000');
  await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('how to pay is saved in the academy settings', await db(p,()=>window.__API.academy.rules.msgPayHow)==='MB Way 912 000 000');

  await p.locator('#tabs [data-id="payments"]').click(); await sleep(300);
  ok('Payments offers to remind everyone overdue', /Remind 2 overdue/.test(await p.locator('[data-act="remindOverdue"]').innerText()));
  await p.locator('[data-act="remindOverdue"]').click(); await sleep(400);
  ok('two reminders', await p.locator('.msgrow').count()===2);
  const tom=await p.locator('.msgrow',{hasText:'Marta Sá'}).innerText();
  ok('the minor\'s reminder goes to the guardian', /guardian of Tomás Sá/.test(tom), tom);
  h=await p.locator('.msgrow',{hasText:'Marta Sá'}).locator('a[data-msg]').evaluateAll(a=>a.map(x=>x.getAttribute('href')));
  ok('…by email and WhatsApp', h.some(x=>x.startsWith('mailto:marta%40example.com?subject=Fee%20reminder&body='))&&h.some(x=>x.startsWith('https://wa.me/351913000111?')), h);
  txt=decodeURIComponent(h.find(x=>x.startsWith('mailto')).split('body=')[1]);
  ok('…speaking about the child, with how to pay', /Hello Marta! A reminder that Tomás Sá's December 2026 fee/.test(txt) && /How to pay: MB Way 912 000 000/.test(txt), txt);
  await p.locator('#msgExtra').fill('Questions? Call us.'); await sleep(600);
  h=await hrefs(p);
  ok('an extra line goes into every message', h.every(x=>/Questions%3F%20Call%20us\./.test(x)), h);
  await p.locator('.msgrow',{hasText:'Ana Lima'}).locator('a[data-msg]').evaluate(a=>{ a.removeAttribute('target'); a.setAttribute('href','#'); a.click(); }); await sleep(200);
  ok('an opened message is ticked', /opened/.test(await p.locator('.msgrow',{hasText:'Ana Lima'}).innerText()));
  await p.screenshot({path:`${OUT}/history-reminders.png`});
  await closeDlg(p);

  /* a cancelled session: tell the players */
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(300);
  await p.locator('.ev.closed[data-id="21"]').click(); await sleep(400);
  ok('a cancelled session offers "Tell the players"', await p.locator('[data-act="msgSession"]').count()===1 && /Tell the players/.test(await p.locator('[data-act="msgSession"]').innerText()));
  await p.locator('[data-act="msgSession"]').click(); await sleep(400);
  const rows=await p.locator('.msgrow').allInnerTexts();
  ok('both players of the class, the minor through the guardian', rows.length===2 && rows.some(x=>/Marta Sá/.test(x)), rows);
  ok('the text says cancelled, why, and that a make-up is owed',
     rows.some(x=>/Your class on .*10.* at 19:00 is cancelled\./.test(x) && /Reason: Court repairs\./.test(x) && /make-up class is owed/.test(x)), rows);
  ok('2 of 2 can be reached', /2 of 2 can be reached/.test(await p.locator('#msgBody').innerText()));
  await closeDlg(p);

  /* a player with no contact */
  await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='openPlayer'; b.dataset.id='12'; document.body.appendChild(b); b.click(); }); await sleep(500);
  ok('no contact on file: no Message button', await p.locator('[data-act="msgPlayer"]').count()===0);
  ok('no attendance yet says so', /No attendance taken yet/.test(await p.locator('#modalBody').innerText()));
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nplayer card — coach');
  p=await page(SEED+`window.__API.mode.role='coach';window.__API.mode.coachId='2';`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='openPlayer'; b.dataset.id='10'; document.body.appendChild(b); b.click(); }); await sleep(500);
  card=await p.locator('#modalBody').innerText();
  ok('a coach opens their player\'s card', /came to 3 of 5/.test(card), card);
  ok('…without money', !/unpaid|Payments/.test(card), card);
  ok('…sees the other coach\'s note but cannot delete it', /Backhand volley/.test(card) && await p.locator('[data-act="delNote"]').count()===0);
  await p.locator('#noteText').fill('Worked on the bandeja');
  await p.locator('[data-act="addNote"]').click(); await sleep(500);
  ok('a coach may write a note on their own player', await db(p,()=>window.__API.db.notes.some(n=>n.body==='Worked on the bandeja'&&n.authorEmail==='rui@hyve.pt')));
  ok('…and delete their own', await p.locator('.pnote',{hasText:'Worked on the bandeja'}).locator('[data-act="delNote"]').count()===1);
  ok('a coach can message their player', await p.locator('[data-act="msgPlayer"]').count()===1);
  await p.locator('[data-act="msgPlayer"]').click(); await sleep(400);
  txt=await p.locator('.msgtext').first().innerText();
  ok('a general message opens with a greeting and the academy sign-off', /^Hello Ana!/.test(txt) && /Thank you, The Hyve/.test(txt), txt);
  await closeDlg(p);
  const r=await p.evaluate(()=>fetch('/server/api/execute',{method:'POST',headers:{Authorization:'x'},body:JSON.stringify({path:'player/history',id:'13'})}).then(r=>r.status));
  ok('the server refuses a player outside their classes', r===403, r);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nplayer card — viewer');
  p=await page(SEED+`window.__API.mode.role='viewer';`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='openPlayer'; b.dataset.id='10'; document.body.appendChild(b); b.click(); }); await sleep(500);
  card=await p.locator('#modalBody').innerText();
  ok('a viewer sees attendance and level history', /came to 3 of 5/.test(card) && /from 2\.5 to 3/.test(card), card);
  ok('…but no notes, contacts, money or messages', !/Backhand|912 345|unpaid/.test(card) && await p.locator('#noteText').count()===0 && await p.locator('[data-act="msgPlayer"]').count()===0, card);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nmessages — phone, Portuguese');
  p=await page(SEED+`window.__API.academy.language='pt';`,{viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'pt-PT'});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='remindOverdue'; document.body.appendChild(b); b.click(); }); await sleep(400);
  txt=await p.locator('.msgrow',{hasText:'Marta'}).locator('.msgtext').innerText();
  ok('the reminder is written in Portuguese', /^Olá Marta! Lembramos que a mensalidade de .* de Tomás Sá \(80,00\s?€\)/.test(txt), txt);
  ok('no message row is wider than the screen', await p.evaluate(()=>[...document.querySelectorAll('.msgrow')].every(r=>r.getBoundingClientRect().right<=window.innerWidth+1)));
  await p.screenshot({path:`${OUT}/history-messages-phone-pt.png`});
  await closeDlg(p);
  await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='openPlayer'; b.dataset.id='10'; document.body.appendChild(b); b.click(); }); await sleep(500);
  ok('the card fits the phone', await p.evaluate(()=>document.getElementById('modalBox').getBoundingClientRect().right<=window.innerWidth+1));
  await p.screenshot({path:`${OUT}/history-card-phone-pt.png`});
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
