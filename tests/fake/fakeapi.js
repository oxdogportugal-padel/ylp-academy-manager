/* Stands in for the Catalyst SDK plus the deployed API function, implementing
   the same request/response contract the real function serves. */
(function(){
  var SEQ=900000;
  /* language "en" and the tour already done keep the older suites, which read
     English text and never expected an overlay, working unchanged; the suites
     about language and the tour set these themselves. */
  var A={ id:"777", name:"The Hyve", rules:{levelTolerance:1,classCapacity:4},
          plan:"ACTIVE", maxClubs:3, maxUsers:5, language:"en", tutorialDone:true };
  var part=function(c){ return (c.parts||[]).reduce(function(s,x){return s+x.amount;},0); };
  var DB={ venues:[], coaches:[], players:[], classes:[], requests:[], closures:[], attendance:[], makeups:[], charges:[], notes:[], substitutes:[], trials:[], pauses:[], coachRates:[], coachPaid:[], packs:[], invoicing:null, invoices:[] };
  var CALLS=[];
  var MODE={ failSave:false, status:null, code:null, signedIn:true, operator:false, noAcademy:false, admin:null };

  function nid(){ return String(++SEQ); }

  window.catalyst={
    auth:{
      isUserAuthenticated:function(){
        if(MODE.hangAuth) return new Promise(function(){});
        return MODE.signedIn ? Promise.resolve({content:{email_id:"ana@hyve.pt"}}) : Promise.reject(new Error("not signed in"));
      },
      generateAuthToken:function(){
        MODE.tokenCalls=(MODE.tokenCalls||0)+1;
        if(MODE.hangToken) return new Promise(function(){});
        /* a dropped connection, the way Safari reports it */
        if(MODE.tokenFail>0){ MODE.tokenFail--; return Promise.reject(new TypeError("Load failed")); }
        return Promise.resolve({access_token:"tok_abc"});
      },
      signIn:function(id,opts){
        MODE.signInCalls=(MODE.signInCalls||[]).concat([{id:id,redirect:opts&&opts.login_redirect}]);
        /* like the real widget: an iframe that arrives with a small fixed height */
        var el=document.getElementById(id); if(el) el.innerHTML='<iframe title="sign-in" height="200" style="height:200px;width:300px" srcdoc="<p style=&quot;font:16px sans-serif;padding:20px&quot;>[Catalyst sign-in form]</p>"></iframe>';
      },
      signOut:function(to){ MODE.signedOutTo=to; }
    }
  };

  var realFetch=window.fetch;
  window.fetch=function(url,opts){
    opts=opts||{};
    if(String(url).indexOf("/server/api/execute")<0) return realFetch(url,opts);
    if(!opts.headers||!opts.headers.Authorization) return respond(401,{error:"Not signed in"});

    var path, body={};
    if(opts.method==="POST"){ body=JSON.parse(opts.body||"{}"); path=body.path; }
    else { path=new URL(url,location.origin).searchParams.get("path"); }
    CALLS.push(path);
    if(MODE.hangPath===path) return new Promise(function(){});
    if(MODE.netFail&&MODE.netFail[path]>0){ MODE.netFail[path]--; return Promise.reject(new TypeError("Load failed")); }
    if(MODE.unauthOnce){ MODE.unauthOnce=false; return respond(401,{error:"Not signed in"}); }
    var asA=body.asAcademy||(opts.method!=="POST"?new URL(url,location.origin).searchParams.get("as"):null);
    /* someone in two academies: MODE.academies=[{id,name}], as openAcademy() */
    var inA=body.inAcademy||(opts.method!=="POST"?new URL(url,location.origin).searchParams.get("in"):null);
    MODE.inSeen=(MODE.inSeen||[]).concat([path+":"+(inA||"")]);
    if(MODE.academies&&inA) MODE.academies.forEach(function(a){ if(a.id===inA){ A.id=a.id; A.name=a.name; } });
    if(asA) MODE.asSeen=(MODE.asSeen||[]).concat([path]);
    var acting=!!(MODE.operator&&asA);

    if(MODE.status) return respond(MODE.status,{error:MODE.code||"blocked",message:"forced"});

    if(path==="session"&&MODE.sessionStatus) return respond(MODE.sessionStatus,{error:"Not signed in"});
    if(path==="session"){
      return respond(200,{email:"ana@hyve.pt",name:"Ana",isOperator:!!MODE.operator,role:"owner",actingAs:acting,
        academy:(MODE.noAcademy&&!acting)?null:JSON.parse(JSON.stringify(A))});
    }
    if(path==="tutorial"){ A.tutorialDone=body.done!==false; return respond(200,{ok:true,tutorialDone:A.tutorialDone}); }
    if(MODE.admin&&path.indexOf("admin/")===0) return MODE.admin(path,body,respond);
    if(path==="version") return respond(200,{revision:A.revision||""});
    if(path==="boot"){
      var who={email:"ana@hyve.pt",name:"Ana",isOperator:!!MODE.operator,actingAs:acting};
      if(MODE.noAcademy&&!acting) return respond(200,Object.assign(who,{role:"owner",academy:null}));
      var d=dataView();
      return respond(200,Object.assign(who,{role:MODE.role||"owner",academy:JSON.parse(JSON.stringify(A)),academies:MODE.academies||[]},d));
    }
    if(path==="data") return respond(200,Object.assign({academy:JSON.parse(JSON.stringify(A)),role:MODE.role||"owner"},dataView()));
    function dataView(){
      /* what is left of a pack, the simple way: one pack a player, attended classes only */
      DB.packs.forEach(function(k){ var on=DB.attendance.filter(function(a){return a.playerId===k.playerId&&a.status==="present"&&a.date>=k.from;}).map(function(a){return a.date;}).sort();
        k.used=Math.min(on.length,k.size); k.extra=on.length-k.used; k.left=k.size-k.used; k.fullOn=k.left?"":on[k.size-1]; k.state=k.ended?"ended":!k.left?"used":k.to&&k.to<t0?"expired":"open"; });
      var out=JSON.parse(JSON.stringify(DB));
      /* mirrors viewFor() in the function: a coach gets only their own classes */
      if(MODE.role==="coach"){
        if(!MODE.coachId) out={venues:[],coaches:[],players:[],classes:[],requests:[],coachUnlinked:true};
        else {
          var ks=out.classes.filter(function(k){return k.coachId===MODE.coachId;}), pids={}, vids={}, names={};
          out.classes.forEach(function(k){ if(k.coachId!==MODE.coachId&&covers(k.id)){ k.cover=true; ks.push(k); names[k.coachId]=1; } });
          var ss=subs().filter(function(x){ var k=cls(x.classId); return k.coachId===MODE.coachId||(x.coachId===MODE.coachId&&covers(x.classId,x.date)); });
          ss.forEach(function(x){names[x.coachId]=1;});
          ks.forEach(function(k){ vids[k.venueId]=1; (k.playerIds||[]).forEach(function(i){pids[i]=1;}); });
          out={coachId:MODE.coachId,classes:ks,requests:[],
               substitutes:ss,
               coaches:out.coaches.filter(function(c){return c.id===MODE.coachId;}).concat(out.coaches.filter(function(c){return c.id!==MODE.coachId&&names[c.id];})
                 .map(function(c){return {id:c.id,name:c.name,certLevel:c.certLevel,venueIds:[],email:"",hours:[]};})),
               venues:out.venues.filter(function(v){return vids[v.id];}),
               players:out.players.filter(function(x){return pids[x.id];})};
        }
      }
      out.today=fToday();
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator"){
        out.charges=[]; out.packs=[]; out.invoicing=null; out.invoices=[]; (out.players||[]).forEach(function(x){ x.monthlyFee=null; });
        if(MODE.role==="viewer") (out.players||[]).forEach(function(x){ x.contact=""; x.notes=""; x.guardianName=""; x.guardianContact=""; });
        if(MODE.role==="viewer") (out.coaches||[]).forEach(function(c){ c.email=""; c.hours=[]; });
      }
      if(MODE.role==="coach"){
        var own={}, sees=function(id,d){return own[id]===1||(own[id]&&covers(id,d));}; (out.classes||[]).forEach(function(k){own[k.id]=k.cover?2:1;});
        out.attendance=DB.attendance.filter(function(a){return sees(a.classId,a.date);});
        out.makeups=DB.makeups.filter(function(m){return m.status==="booked"&&sees(m.toClassId,m.toDate);});
        out.closures=DB.closures.filter(function(c){return !c.classId||own[c.classId];});
        out.trials=DB.trials.filter(function(x){return x.playerId&&x.date>=dAdd(fToday(),-7)&&sees(x.classId,x.date);});
        out.pauses=DB.pauses.filter(function(x){return DB.classes.some(function(k){return k.coachId===MODE.coachId&&(k.playerIds||[]).indexOf(x.playerId)>=0;});});
        out.makeups.concat(out.trials).forEach(function(m){ if(!out.players.some(function(x){return x.id===m.playerId;})){
          var p=DB.players.filter(function(x){return x.id===m.playerId;})[0]; if(p) out.players.push(JSON.parse(JSON.stringify(p))); } });
      }
      return out;
    }
    if(path==="save"||path==="delete"||path==="academy"||/^(attendance|closure|makeup|fees|charge|payment|substitute|trial|pause|pack|invoic|coach\/(rate|pay))/.test(path)) A.revision="r"+(++SEQ);
    var sess=sessionCall(path,body); if(sess) return sess;
    if(path==="save"){
      if(MODE.failSave) return respond(500,{error:"Save refused by test"});
      var c=body.collection, rec=JSON.parse(JSON.stringify(body.record||{}));
      var isNew=!rec.id||!/^\d+$/.test(String(rec.id));
      if(isNew && c==="venues" && DB.venues.length>=A.maxClubs)
        return respond(409,{error:"This academy's plan includes "+A.maxClubs+" club(s)."});
      if(MODE.refuseSave&&MODE.refuseSave[c]) return respond(MODE.refuseSave[c].status||409,{error:MODE.refuseSave[c].code,message:"refused by test"});
      if(c==="classes"){
        var cap=rec.capacity||(A.rules&&A.rules.classCapacity)||4, was=isNew?null:cls(rec.id), base=body.base||null, others=false;
        if(was&&base){   /* mirrors mergeClass() in functions/api/sessions.js */
          var had=base.playerIds||[], now=was.playerIds||[], want=rec.playerIds||had;
          Object.keys(was).forEach(function(f){ if(f==="id"||f==="playerIds") return;
            if(String(was[f])!==String(base[f])) others=true;
            if(rec[f]===undefined||String(rec[f])===String(base[f])) rec[f]=was[f]; });
          if(now.slice().sort().join()!==had.slice().sort().join()) others=true;
          rec.playerIds=now.filter(function(x){return want.indexOf(x)>=0||had.indexOf(x)<0;})
            .concat(want.filter(function(x){return had.indexOf(x)<0&&now.indexOf(x)<0;}));
        }
        var adds=(rec.playerIds||[]).some(function(x){return !was||(was.playerIds||[]).indexOf(x)<0;});
        if(adds&&rec.playerIds.length>cap) return respond(409,{error:"class-full",message:"Class is full."});
      }
      if(isNew){ rec.id=nid(); DB[c].push(rec); }
      else {
        var i=DB[c].findIndex(function(x){return String(x.id)===String(rec.id);});
        if(i<0) return respond(404,{error:"Not found in this academy"});
        DB[c][i]=rec;
      }
      if(c==="classes") DB.trials.forEach(function(x){ if(x.playerId&&(rec.playerIds||[]).indexOf(x.playerId)>=0) x.outcome="joined"; });
      return respond(200,others?{id:rec.id,others:true}:{id:rec.id});
    }
    if(path==="delete"){
      /* a removed player gives up their seats, as in the function */
      if(body.collection==="players") DB.trials=DB.trials.filter(function(x){ if(x.playerId!==String(body.id)) return true;
        if(x.date>=fToday()) return false; x.playerId=null; if(x.outcome!=="joined") x.outcome="no"; return true; });
      if(body.collection==="players") DB.classes.forEach(function(k){ k.playerIds=(k.playerIds||[]).filter(function(x){return String(x)!==String(body.id);}); });
      DB[body.collection]=DB[body.collection].filter(function(x){return String(x.id)!==String(body.id);});
      return respond(200,{ok:true});
    }
    if(path==="academy"){ A.name=body.name; A.rules=body.rules; return respond(200,{ok:true}); }
    if(path==="feedback"){ if(!body.message||!String(body.message).trim()) return respond(400,{error:"Message is required"});
      (DB.feedback=DB.feedback||[]).push({message:body.message,screen:body.screen,context:body.context}); return respond(200,{ok:true}); }
    return respond(404,{error:"Unknown path: "+path});
  };

  /* ── dated sessions: the same contract as functions/api (dates as YYYY-MM-DD here) ── */
  function fToday(){ if(MODE.today) return MODE.today; var d=new Date();
    return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2); }
  function dAdd(s,k){ var p=s.split("-"); return new Date(Date.UTC(+p[0],+p[1]-1,+p[2]+k)).toISOString().slice(0,10); }
  function wday(s){ var p=s.split("-"); return (new Date(Date.UTC(+p[0],+p[1]-1,+p[2])).getUTCDay()+6)%7; }
  function rulesM(){ var r=A.rules||{}; return {on:["excused","any","none"].indexOf(r.makeupOnAbsence)>=0?r.makeupOnAbsence:"excused",
    days:r.makeupValidDays>=1?r.makeupValidDays:30}; }
  function cls(id){ return DB.classes.filter(function(k){return String(k.id)===String(id);})[0]; }
  /* mirrors liveSubs(); a coach's covers reach back a week */
  function subs(){ return DB.substitutes.filter(function(x){ var k=cls(x.classId); return k&&wday(x.date)===k.day&&x.coachId!==k.coachId; }); }
  function covers(id,d){ return subs().some(function(x){return x.coachId===MODE.coachId&&x.classId===id&&(!d||x.date===d)&&x.date>=dAdd(fToday(),-7);}); }
  function trialsOn(k,d){ return DB.trials.filter(function(x){return x.playerId&&x.classId===k.id&&x.date===d&&(k.playerIds||[]).indexOf(x.playerId)<0;}); }
  function paused(pid,d){ return DB.pauses.some(function(x){return x.playerId===pid&&x.from<=d&&(!x.to||x.to>=d);}); }
  /* the class's own players who are not coming that day */
  function awayN(k,d){ return (k.playerIds||[]).filter(function(pid){
    var a=DB.attendance.filter(function(m){return m.classId===k.id&&m.date===d&&m.playerId===pid;})[0]; return a?a.status!=="present":paused(pid,d); }).length; }
  function closed(k,d){ return DB.closures.filter(function(c){ return d>=c.from&&d<=c.to&&
    (c.classId?c.classId===k.id:(!c.venueId||c.venueId===k.venueId)); })[0]; }
  function sessionCall(path,body){
    var t0=fToday(), R=rulesM(), k, i;
    if(path==="attendance"){
      k=cls(body.classId); if(!k) return respond(404,{error:"Class not found"});
      if(wday(body.date)!==k.day) return respond(400,{error:"wrong-day",message:"That date is not a day this class runs."});
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator"&&!(MODE.role==="coach"&&(k.coachId===MODE.coachId||covers(k.id,body.date))))
        return respond(403,{error:"read-only"});
      if(closed(k,body.date)) return respond(409,{error:"closed",message:"This session is cancelled."});
      var out={ok:true,refused:[],makeupsOwed:0,makeupsTakenBack:0};
      Object.keys(body.marks||{}).forEach(function(pid){
        var st=body.marks[pid]||"", own=(k.playerIds||[]).indexOf(pid)>=0;
        var guest=DB.makeups.some(function(m){return m.status==="booked"&&m.toClassId===k.id&&m.toDate===body.date&&m.playerId===pid;})||trialsOn(k,body.date).some(function(x){return x.playerId===pid;});
        if(!own&&!guest){ out.refused.push({playerId:pid,why:"not-in-session"}); return; }
        if(st==="present"&&body.date>t0){ out.refused.push({playerId:pid,why:"future"}); return; }
        DB.attendance=DB.attendance.filter(function(a){return !(a.classId===k.id&&a.date===body.date&&a.playerId===pid);});
        if(st) DB.attendance.push({id:nid(),classId:k.id,date:body.date,playerId:pid,status:st});
        if(!own) return;
        var why=R.on==="none"||paused(pid,body.date)?null:st==="excused"?"excused":(st==="absent"&&R.on==="any")?"absent":null;
        var cr=DB.makeups.filter(function(m){return m.playerId===pid&&m.fromClassId===k.id&&m.fromDate===body.date&&!m.closureId;})[0];
        if(why&&!cr){ DB.makeups.push({id:nid(),playerId:pid,fromClassId:k.id,fromDate:body.date,reason:why,closureId:null,
          status:"open",toClassId:null,toDate:null,expires:dAdd(body.date,R.days)}); out.makeupsOwed++; }
        if(!why&&cr&&cr.status==="open"){ DB.makeups=DB.makeups.filter(function(m){return m!==cr;}); out.makeupsTakenBack++; }
      });
      return respond(200,out);
    }
    if(path==="closure"){
      var c=body.closure||{};
      if(!c.from||!c.to||c.to<c.from) return respond(400,{error:"bad-dates",message:"Check the dates."});
      var rec={id:nid(),classId:c.classId||null,venueId:c.classId?null:(c.venueId||null),from:c.from,to:c.to,reason:c.reason||"",makeup:!!c.makeup};
      DB.closures.push(rec);
      var rebook=0, owed=0;
      DB.makeups.forEach(function(m){ if(m.status==="booked"&&m.toDate>=rec.from&&m.toDate<=rec.to&&closed(cls(m.toClassId)||{},m.toDate)===rec){
        m.expires=[m.expires||"",dAdd(m.toDate>t0?m.toDate:t0,R.days)].sort()[1];
        m.status="open"; m.toClassId=null; m.toDate=null; rebook++; } });
      if(rec.makeup) DB.classes.forEach(function(k){
        if(rec.classId?k.id!==rec.classId:(rec.venueId&&k.venueId!==rec.venueId)) return;
        for(var d=rec.from;d<=rec.to;d=dAdd(d,1)){ if(wday(d)!==k.day) continue;
          (k.playerIds||[]).forEach(function(pid){
            if(paused(pid,d)||DB.makeups.some(function(m){return m.playerId===pid&&m.fromClassId===k.id&&m.fromDate===d;})) return;
            DB.makeups.push({id:nid(),playerId:pid,fromClassId:k.id,fromDate:d,reason:"cancelled",closureId:rec.id,
              status:"open",toClassId:null,toDate:null,expires:dAdd(d>t0?d:t0,R.days)}); owed++; }); } });
      return respond(200,{id:rec.id,makeupsOwed:owed,makeupsToRebook:rebook,trialsToRebook:DB.trials.filter(function(x){
        return x.playerId&&!x.outcome&&x.date>=t0&&x.date>=rec.from&&x.date<=rec.to&&closed(cls(x.classId)||{},x.date)===rec;}).length});
    }
    if(path==="month/summary"){   /* numbers by the function's own tests; here the shape, from what is in DB */
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
      if(MODE.sumFail){ MODE.sumFail=false; return respond(500,{error:"boom"}); }
      var pv=dAdd(body.period+"-01",-1).slice(0,7), since=MODE.seatsSince||"2020-01-01", MV=MODE.moves||{};
      var mon=function(q){
        var o={sessions:0,minutes:0,ahead:0,cancelled:0,present:0,excused:0,absent:0,unmarked:0,tried:0,triedJoined:0,received:0,charged:0,unpaid:0,incomplete:false};
        var st={taken:0,seats:0};
        for(var x=q+"-01";x.slice(0,7)===q;x=dAdd(x,1)) DB.classes.forEach(function(k){
          if(wday(x)!==k.day) return; if(closed(k,x)){ o.cancelled++; return; } if(x>=t0){ o.ahead++; return; }
          o.sessions++; o.minutes+=k.duration; st.seats+=k.capacity||4; st.taken+=(k.playerIds||[]).length;
          if(!DB.attendance.some(function(a){return a.classId===k.id&&a.date===x;})) o.unmarked++; });
        DB.attendance.forEach(function(a){ if(a.date.slice(0,7)===q) o[a.status]++; });
        DB.charges.forEach(function(c){ if(c.status==="paid"&&(c.paidOn||"").slice(0,7)===q) o.received+=c.amount;
          if(c.period===q&&c.status!=="waived"){ o.charged+=c.amount; if(c.status==="due") o.unpaid+=c.amount; } });
        DB.trials.forEach(function(y){ if(y.date.slice(0,7)===q&&y.date<t0){ o.tried++; if(y.outcome==="joined") o.triedJoined++; } });
        var known=since.slice(0,7)<=q, mv=MV[q]||{}, inn=mv.joined||[], outp=mv.left||[], ids={};
        DB.classes.forEach(function(k){(k.playerIds||[]).forEach(function(i){ids[i]=1;});});
        var who=function(l){return l.map(function(i){var w=DB.players.filter(function(z){return z.id===i;})[0]; return {id:w?i:"",name:w?w.name:""};});};
        o.seats=known?st:null; o.players=known?{start:Object.keys(ids).length-inn.length+outp.length,joined:who(inn),left:who(outp),end:Object.keys(ids).length}:null;
        return o; };
      return respond(200,{period:body.period,before:pv,since:since,current:body.period===t0.slice(0,7),month:mon(body.period),previous:mon(pv)});
    }
    if(path==="coach/hours"){   /* classes as they are now; the history is the function's */
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
      if(MODE.hoursFail){ MODE.hoursFail=false; return respond(500,{error:"boom"}); }
      var list=[], d1=body.period+"-01", nm=function(id){ var c=DB.coaches.filter(function(x){return x.id===id;})[0]; return c?c.name:""; };
      var nowM=new Date().getHours()*60+new Date().getMinutes();
      for(var dd=d1;dd.slice(0,7)===body.period;dd=dAdd(dd,1)) DB.classes.forEach(function(k){
        if(wday(dd)!==k.day||closed(k,dd)) return;
        var x=subs().filter(function(q){return q.classId===k.id&&q.date===dd;})[0];
        list.push({classId:k.id,venueId:k.venueId,date:dd,start:k.start,duration:k.duration,coachId:x?x.coachId:k.coachId,coach:nm(x?x.coachId:k.coachId),
          insteadOf:x?nm(k.coachId):"",done:dd<t0||(dd===t0&&+k.start.slice(0,2)*60+ +k.start.slice(3)+k.duration<=nowM),
          marked:DB.attendance.some(function(a){return a.classId===k.id&&a.date===dd;})});
      });
      return respond(200,{period:body.period,incomplete:!!MODE.hoursIncomplete,sessions:list,
        rates:DB.coachRates.map(function(x){return x.coachId;}).filter(function(x,i,a){return a.indexOf(x)===i;}).map(function(id){
          return {coachId:id,rate:(DB.coachRates.filter(function(x){return x.coachId===id&&x.from<=body.period;}).sort(function(a,b){return a.from<b.from?1:-1;})[0]||{rate:null}).rate}; }).filter(function(x){return x.rate!==null;}),
        paid:DB.coachPaid.filter(function(x){return x.period===body.period;})});
    }
    if(path==="coach/rate"){ var fr0=body.from||"";
      DB.coachRates=DB.coachRates.filter(function(x){return x.coachId!==body.coachId||x.from<fr0;}); DB.coachRates.push({coachId:body.coachId,from:fr0,rate:+body.rate}); return respond(200,{ok:true}); }
    if(path==="coach/pay"){
      if(MODE.coachPaid){ MODE.coachPaid=false; return respond(409,{error:"coach-paid",message:"refused by test"}); }
      DB.coachPaid.push({id:nid(),coachId:body.coachId,coach:"",period:body.period,amount:body.amount,method:body.method,paidOn:body.paidOn}); return respond(200,{ok:true}); }
    if(path==="coach/pay/delete"){ DB.coachPaid=DB.coachPaid.filter(function(x){return x.id!==body.id;}); return respond(200,{ok:true}); }
    if(path==="substitute"){
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
      k=cls(body.classId); if(!k) return respond(404,{error:"gone"});
      if(MODE.subTaken){ MODE.subTaken=false; return respond(409,{error:"taken",message:"refused by test"}); }
      DB.substitutes=DB.substitutes.filter(function(x){return !(x.classId===k.id&&x.date===body.date);});
      if(body.coachId&&body.coachId!==k.coachId) DB.substitutes.push({id:nid(),classId:k.id,date:body.date,coachId:body.coachId});
      return respond(200,{ok:true});
    }
    if(path==="closure/delete"){
      var n0=DB.makeups.length;
      DB.makeups=DB.makeups.filter(function(m){return !(m.closureId===body.id&&m.status!=="booked");});
      DB.closures=DB.closures.filter(function(c){return c.id!==body.id;});
      return respond(200,{ok:true,withdrawn:n0-DB.makeups.length});
    }
    /* ── payments ── */
    if(/^(fees\/|charge|payment)/.test(path)&&MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
    if(path==="fees/generate"){
      var per=body.period, FR=A.rules||{}, by=FR.feeByWeekly||{}, dd=FR.feeDueDay||8, made=0, tot=0, unp=[], already=0;
      if(!/^\d{4}-\d{2}$/.test(per||"")) return respond(400,{error:"bad-period",message:"Check the month."});
      DB.players.forEach(function(p){
        var w=DB.classes.filter(function(k){return (k.playerIds||[]).indexOf(p.id)>=0;}).length;
        var amt=p.monthlyFee!=null&&p.monthlyFee!==""?+p.monthlyFee:(w&&by[w]!=null&&by[w]!==""?+by[w]:null);
        if(p.monthlyFee==null&&!w) return;
        if(DB.charges.some(function(c){return c.playerId===p.id&&c.period===per&&c.kind==="monthly";})){ already++; return; }
        if(amt===null){ unp.push({playerId:p.id,weekly:w}); return; }
        if(!amt) return;
        var days=new Date(+per.slice(0,4),+per.slice(5),0).getDate(), act=0;
        for(var q=1;q<=days;q++) if(!paused(p.id,per+"-"+("0"+q).slice(-2))) act++;
        if(!act) return;
        var part=act<days&&FR.pauseFee!=="full"; if(part) amt=Math.round(amt*act/days*100)/100;
        DB.charges.push({id:nid(),playerId:p.id,playerName:p.name,period:per,kind:"monthly",description:[w?w+"x/week":"",part?act+"/"+days:""].filter(Boolean).join(" "),
          amount:amt,status:"due",dueOn:per+"-"+("0"+dd).slice(-2),paidOn:"",method:"",note:""}); made++; tot+=amt;
      });
      return respond(200,{created:made,total:tot,already:already,unpriced:unp,free:0});
    }
    if(path==="charge"){
      var ch=body.charge||{};
      if(!(+ch.amount>0)) return respond(400,{error:"bad-amount",message:"Check the amount."});
      if(ch.id){ var cx=DB.charges.filter(function(c){return c.id===String(ch.id);})[0]; if(!cx) return respond(404,{error:"Not found"});
        cx.amount=+ch.amount; cx.dueOn=ch.dueOn; if(ch.description) cx.description=ch.description; return respond(200,{id:cx.id}); }
      var pl=DB.players.filter(function(p){return p.id===String(ch.playerId);})[0];
      if(!pl) return respond(404,{error:"Player not found"});
      var rec={id:nid(),playerId:pl.id,playerName:pl.name,period:String(ch.dueOn).slice(0,7),kind:"other",description:ch.description,
        amount:+ch.amount,status:"due",dueOn:ch.dueOn,paidOn:"",method:"",note:""};
      DB.charges.push(rec); return respond(200,{id:rec.id});
    }
    if(path==="charge/status"){
      var cc=DB.charges.filter(function(c){return c.id===String(body.id);})[0]; if(!cc) return respond(404,{error:"Not found"});
      if(body.status==="paid"){
        if(["cash","mbway","transfer","card","other"].indexOf(body.method)<0) return respond(400,{error:"bad-payment",message:"Check the payment method and date."});
        cc.status="paid"; cc.method=body.method; cc.paidOn=body.paidOn||t0;
        queueInv(cc,null,cc.amount-part(cc));
      } else { if(cc.status==="paid"){ var no=undoInv(cc.id,null,body.credit); if(no) return no; } cc.status=body.status; cc.method=""; cc.paidOn=""; }
      return respond(200,{ok:true});
    }
    if(path==="payment"){
      var its=body.items||[], bad=its.some(function(it){ var c=DB.charges.filter(function(x){return x.id===it.chargeId;})[0]; return !c||c.status!=="due"||it.amount>c.amount-part(c)+1e-9; });
      if(bad||!its.length) return respond(409,{error:"charge-changed",message:"changed"});
      its.forEach(function(it){ var c=DB.charges.filter(function(x){return x.id===it.chargeId;})[0];
        if(it.amount>c.amount-part(c)-1e-9){ c.status="paid"; c.method=body.method; c.paidOn=body.paidOn; queueInv(c,null,it.amount); }
        else { var pid=nid(); (c.parts=c.parts||[]).push({id:pid,amount:it.amount,method:body.method,paidOn:body.paidOn}); queueInv(c,pid,it.amount); } });
      return respond(200,{received:its.reduce(function(s,x){return s+x.amount;},0)});
    }
    /* ── invoicing ── as the function: one document per payment, made by "the app" */
    function queueInv(c,partId,amount,hand){
      var o=DB.invoicing&&DB.invoicing.options; if(!o||(!hand&&!o.auto)) return;
      DB.invoices.push({id:nid(),chargeId:c.id,partId:partId,credit:false,forId:null,amount:Math.round(amount*100)/100,status:"queued",number:"",emailed:false,issuedOn:"",problem:""});
    }
    function undoInv(cid,partId,credit){
      var l=DB.invoices.filter(function(x){return x.chargeId===cid&&(x.partId||null)===(partId||null)&&!x.credit;}), out=l.filter(function(x){return x.status==="issued";});
      if(out.length&&!credit) return respond(409,{error:"invoiced",message:"invoiced"});
      DB.invoices=DB.invoices.filter(function(x){return l.indexOf(x)<0||x.status==="issued"||x.status==="credited";});
      out.forEach(function(x){ x.status="credited"; DB.invoices.push({id:nid(),chargeId:cid,partId:partId||null,credit:true,forId:x.id,amount:x.amount,status:"queued",number:"",emailed:false,issuedOn:"",problem:""}); });
      return null;
    }
    if(/^invoic/.test(path)){
      if(MODE.role&&MODE.role!=="owner"&&(MODE.role!=="coordinator"||path.indexOf("invoicing/")===0)) return respond(403,{error:"owner-only",message:"no"});
      if(MODE.invFail&&MODE.invFail[path]) return respond(409,{error:MODE.invFail[path],message:"refused by test"});
      if(path==="invoicing/connect"){ MODE.connectTo=body.url; return respond(200,{go:MODE.go||"https://login.exemplo.pt/authorize"}); }
      if(path==="invoicing/finish"){ MODE.finished=body; DB.invoicing=Object.assign({name:"InvoiceXpress",status:"ready",account:"Clube Exemplo, Lda",taxId:"500000000",series:"BDJ2026",warnings:[],options:null},DB.invoicing&&{options:DB.invoicing.options});
        return respond(200,{app:"InvoiceXpress",setup:!DB.invoicing.options}); }
      if(path==="invoicing/setup") return respond(200,{options:DB.invoicing.options,account:DB.invoicing.account,taxId:DB.invoicing.taxId,series:DB.invoicing.series,warnings:MODE.invWarn||[],
        taxes:[{name:"IVA23",value:23},{name:"IVA6",value:6},{name:"Isento",value:0}],reasons:[{code:"M07",text:"Isento artigo 9º do CIVA."},{code:"M10",text:"IVA – regime de isenção."}]});
      if(path==="invoicing/options"){ DB.invoicing.options=body.options; return respond(200,{ok:true}); }
      if(path==="invoicing/disconnect"){ DB.invoicing=null; DB.invoices=DB.invoices.filter(function(x){return x.status!=="queued";}); return respond(200,{ok:true}); }
      if(path==="invoice/issue"){ var ic=DB.charges.filter(function(c){return c.id===body.chargeId;})[0], ip=(ic.parts||[]).filter(function(x){return x.id===body.partId;})[0]; queueInv(ic,ip?ip.id:null,ip?ip.amount:ic.amount-part(ic),true); return respond(200,{ok:true}); }
      if(path==="invoice/retry"){ DB.invoices.forEach(function(x){ if(x.id===body.id){ x.status="queued"; x.problem=""; } }); return respond(200,{ok:true}); }
      if(path==="invoice/pdf") return respond(200,{url:"https://files.exemplo.pt/"+body.id+".pdf"});
      if(path==="invoice/run"){ var did=0, bad0=0; if(MODE.invHold) return respond(200,{issued:0,failed:0,left:1,why:"app-unreachable"});
        DB.invoices.forEach(function(x){ if(x.status!=="queued") return; if(MODE.invRefuse){ x.status="failed"; x.problem=MODE.invRefuse; bad0++; return; }
          x.status="issued"; x.emailed=!!DB.invoicing.options.email; x.issuedOn=t0; x.number=(x.credit?"NC ":"FR ")+"BDJ2026/"+(++SEQ%1000); did++; });
        return respond(200,{issued:did,failed:bad0,left:0,why:""}); }
    }
    if(path==="payment/delete"){ var own0=DB.charges.filter(function(c){return (c.parts||[]).some(function(x){return x.id===String(body.id);});})[0], nx=own0&&undoInv(own0.id,String(body.id),body.credit); if(nx) return nx; DB.charges.forEach(function(c){ c.parts=(c.parts||[]).filter(function(x){return x.id!==String(body.id);}); }); return respond(200,{ok:true}); }
    if(path==="pack"){
      var who0=DB.players.filter(function(p){return p.id===String(body.playerId);})[0], ci=null;
      if(MODE.packSold){ MODE.packSold=false; return respond(409,{error:"pack-sold",message:"refused by test"}); }
      DB.packs.forEach(function(k){ if(k.playerId===who0.id&&(k.state==="used"||k.state==="expired")) k.ended=k.fullOn||k.to; });
      if(+body.price) DB.charges.push({id:ci=nid(),playerId:who0.id,playerName:who0.name,period:t0.slice(0,7),kind:"other",description:"pack/"+body.size,amount:+body.price,status:"due",dueOn:t0,paidOn:"",method:"",note:""});
      DB.packs.push({id:nid(),playerId:who0.id,size:+body.size,from:body.from,to:body.to||"",chargeId:ci,ended:""}); return respond(200,{ok:true});
    }
    if(path==="pack/end"){ DB.packs.forEach(function(k){ if(k.id===body.id) k.ended=t0; }); return respond(200,{ok:true}); }
    if(path==="pack/delete"){ var pk=DB.packs.filter(function(k){return k.id===body.id;})[0];
      if(DB.charges.some(function(c){return c.id===pk.chargeId&&c.status==="paid";})) return respond(409,{error:"pack-paid",message:"paid"});
      DB.charges=DB.charges.filter(function(c){return c.id!==pk.chargeId;}); DB.packs=DB.packs.filter(function(k){return k!==pk;}); return respond(200,{ok:true}); }
    if(path==="charge/delete"){ DB.charges=DB.charges.filter(function(c){return c.id!==String(body.id);}); return respond(200,{ok:true}); }
    if(path==="pause"||path==="pause/delete"){
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
      var px=DB.pauses.filter(function(x){return x.id===String(body.id);})[0];
      if(body.id&&!px) return respond(404,{error:"gone"});
      if(path==="pause/delete"){ DB.pauses=DB.pauses.filter(function(x){return x!==px;}); return respond(200,{ok:true}); }
      if(!body.from||(body.to&&body.to<body.from)) return respond(400,{error:"bad-dates"});
      var who=px?px.playerId:String(body.playerId);
      if(DB.pauses.some(function(x){return x!==px&&x.playerId===who&&x.from<=(body.to||"9999")&&(!x.to||x.to>=body.from);})) return respond(409,{error:"overlap"});
      if(px){ px.from=body.from; px.to=body.to||""; } else DB.pauses.push(px={id:nid(),playerId:who,from:body.from,to:body.to||""});
      var back=DB.makeups.filter(function(m){return m.playerId===who&&m.status==="booked"&&m.toDate>=t0&&m.toDate>=px.from&&(!px.to||m.toDate<=px.to);});
      back.forEach(function(m){ m.status="open"; m.toClassId=null; m.toDate=null; });
      return respond(200,{id:px.id,makeupsToRebook:back.length});
    }
    if(path.indexOf("trial/")===0){
      if(MODE.role&&MODE.role!=="owner"&&MODE.role!=="coordinator") return respond(403,{error:"read-only"});
      var tr=DB.trials.filter(function(x){return x.id===String(body.id);})[0];
      if(body.id&&!tr) return respond(404,{error:"gone"});
      if(path==="trial/delete"){ DB.trials=DB.trials.filter(function(x){return x!==tr;}); return respond(200,{ok:true}); }
      if(path==="trial/outcome"){ tr.outcome=body.outcome; return respond(200,{ok:true}); }
      k=cls(body.classId); var tp=tr?tr.playerId:String(body.playerId);
      if(!k) return respond(404,{error:"gone"});
      if(wday(body.date)!==k.day) return respond(400,{error:"wrong-day"});
      if(body.date<t0) return respond(400,{error:"past"});
      if(DB.classes.some(function(c){return (c.playerIds||[]).indexOf(tp)>=0;})) return respond(409,{error:"has-class"});
      if(closed(k,body.date)) return respond(409,{error:"closed"});
      if(trialsOn(k,body.date).some(function(x){return x.playerId===tp;})) return respond(409,{error:"in-class"});
      var g2=trialsOn(k,body.date).length+DB.makeups.filter(function(x){return x.status==="booked"&&x.toClassId===k.id&&x.toDate===body.date;}).length;
      if((k.capacity||(A.rules&&A.rules.classCapacity)||4)-(k.playerIds||[]).length+awayN(k,body.date)-g2<=0||MODE.trialFull) return respond(409,{error:"full"});
      if(tr){ tr.classId=k.id; tr.date=body.date; tr.outcome=""; return respond(200,{id:tr.id}); }
      DB.trials.push({id:nid(),playerId:tp,classId:k.id,date:body.date,outcome:""}); return respond(200,{ok:true});
    }
    if(path.indexOf("makeup/")===0){
      var m=DB.makeups.filter(function(x){return x.id===String(body.id);})[0];
      if(!m) return respond(404,{error:"Make-up not found"});
      if(path==="makeup/book"){
        k=cls(body.classId); if(!k) return respond(404,{error:"Class not found"});
        if(m.status==="booked") return respond(409,{error:"already-booked",message:"This make-up is already booked."});
        if(wday(body.date)!==k.day) return respond(400,{error:"wrong-day",message:"That date is not a day this class runs."});
        if(body.date<t0) return respond(400,{error:"past",message:"That session has already happened."});
        if(m.expires&&body.date>m.expires) return respond(400,{error:"expired",message:"This make-up has to be used by "+m.expires+"."});
        if((k.playerIds||[]).indexOf(m.playerId)>=0) return respond(409,{error:"in-class",message:"The player is already in this class."});
        if(closed(k,body.date)) return respond(409,{error:"closed",message:"This session is cancelled."});
        var away=awayN(k,body.date);
        var guests=DB.makeups.filter(function(x){return x.status==="booked"&&x.toClassId===k.id&&x.toDate===body.date;}).length+trialsOn(k,body.date).length;
        var cap=k.capacity||(A.rules&&A.rules.classCapacity)||4;
        if(cap-(k.playerIds||[]).length+away-guests<=0) return respond(409,{error:"full",message:"No seat left in that session."});
        m.status="booked"; m.toClassId=k.id; m.toDate=body.date; return respond(200,{ok:true});
      }
      if(path==="makeup/unbook"){
        DB.attendance=DB.attendance.filter(function(a){return !(a.classId===m.toClassId&&a.date===m.toDate&&a.playerId===m.playerId);});
        m.status="open"; m.toClassId=null; m.toDate=null; return respond(200,{ok:true});
      }
      if(path==="makeup/delete"){ DB.makeups=DB.makeups.filter(function(x){return x!==m;}); return respond(200,{ok:true}); }
    }
    /* ── player history and notes (functions/api: player/history, note, note/delete) ── */
    var writer=!MODE.role||MODE.role==="owner"||MODE.role==="coordinator";
    function ownIds(){ var o={}; DB.classes.forEach(function(k){ if(k.coachId===MODE.coachId) o[k.id]=1; }); return o; }
    function access(pid){
      var p=DB.players.filter(function(x){return String(x.id)===String(pid);})[0];
      if(!p) return null;
      if(writer) return "full";
      if(MODE.role==="viewer") return "viewer";
      if(MODE.role==="coach"&&MODE.coachId&&DB.classes.some(function(k){return k.coachId===MODE.coachId&&(k.playerIds||[]).indexOf(p.id)>=0;})) return "coach";
      return "none";
    }
    var me=MODE.role==="coach"?(MODE.coachEmail||"rui@hyve.pt"):"ana@hyve.pt";
    if(path==="player/history"){
      var lv=access(body.id); if(!lv) return respond(404,{error:"Player not found"});
      if(lv==="none") return respond(403,{error:"not-your-player",message:"This player is not in your classes."});
      var own=lv==="coach"?ownIds():null, since=dAdd(t0,-365), pid=String(body.id);
      return respond(200,{
        attendance:DB.attendance.filter(function(a){return a.playerId===pid&&a.date>=since&&(!own||own[a.classId]);})
          .map(function(a){return {id:a.id,classId:a.classId,date:a.date,status:a.status};}).sort(function(a,b){return a.date<b.date?1:-1;}),
        makeups:lv==="full"?DB.makeups.filter(function(m){return m.playerId===pid;}):[],
        notes:DB.notes.filter(function(n){return n.playerId===pid&&(lv!=="viewer"||n.kind==="level");}).slice().reverse()
          .map(function(n){return Object.assign({},n,{mine:n.authorEmail===me});}),
        charges:lv==="full"?DB.charges.filter(function(c){return c.playerId===pid;}):[]
      });
    }
    if(path==="note"){
      if(!String(body.body||"").trim()) return respond(400,{error:"empty",message:"Write something first."});
      var lv2=access(body.playerId); if(!lv2) return respond(404,{error:"Player not found"});
      if(lv2!=="full"&&lv2!=="coach") return respond(403,{error:"read-only"});
      var n={id:nid(),playerId:String(body.playerId),kind:"note",body:String(body.body).trim(),classId:body.classId||null,
             date:body.classId?(body.date||null):null,notedOn:t0,authorEmail:me,author:MODE.role==="coach"?"Rui":"Ana"};
      DB.notes.push(n); A.revision="r"+(++SEQ); return respond(200,{id:n.id});
    }
    if(path==="note/delete"){
      var nn=DB.notes.filter(function(x){return x.id===String(body.id);})[0];
      if(!nn) return respond(404,{error:"Note not found"});
      if(nn.kind!=="note") return respond(400,{error:"history",message:"Level history is kept."});
      if(!writer&&nn.authorEmail!==me) return respond(403,{error:"read-only"});
      DB.notes=DB.notes.filter(function(x){return x!==nn;}); return respond(200,{ok:true});
    }
    return null;
  }

  function respond(status,obj){
    return Promise.resolve({ ok:status<400, status:status,
      text:function(){ return Promise.resolve(JSON.stringify(obj)); } });
  }

  window.__API={ db:DB, academy:A, calls:CALLS, mode:MODE };
})();
