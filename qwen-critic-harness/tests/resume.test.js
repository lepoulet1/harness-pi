// g78: resume at the repair from the state of g77 (rebuilt from its logs); runGateCritic stubbed
const fs=require('fs');
const LOG=fs.mkdtempSync('/tmp/g78r'); process.env.LOG_DIR=LOG; process.env.GATE_MAX_ROUNDS='99';
const st=JSON.parse(fs.readFileSync('../scripts/resume/g78_resume_state.json','utf8'));
// the real checks live in the container: here each is replaced by a flag test, the 4 of round 1 pass (0), the 2 of round 2 fail (1)
st.knownChecks=st.knownChecks.map((k,i)=>({...k,cmd:'test -f /tmp/g78_k'+i+' && exit 1 || exit 0 # '+k.cmd}));
st.causes=st.causes.map((c,i)=>({...c,check:st.knownChecks[4+i].cmd}));
const SF=LOG+'/state.json'; fs.writeFileSync(SF,JSON.stringify(st));
process.env.GATE_RESUME_STATE=SF; process.env.GATE_BENCH_SEED='true';
const W=fs.mkdtempSync('/tmp/g78w'); process.chdir(W);
const G=require('./out/lib/gate_critic.js');
let plan=[], seen=[], opts=[];
const V=(verdict,raw={})=>({verdict:{verdict,diagnosis:verdict==='REJECT'?'d':'',evidence:[],notes:''},raw:{verdict,...raw},bash:3,note:'ok'});
G.runGateCritic=async(ctx,task,o)=>{ seen.push(o.role+(o.repairFound?'[found]':'')+(o.lastCases?'[cases]':'')+(o.usedBy?'[usedBy]':'')); opts.push(o); const f=plan.shift(); if(!f||f.role!==o.role) throw new Error('plan: '+o.role); return f.r; };
const ext=require('./out/critic_gate.js'); const H={}; ext.default({on:(k,f)=>{H[k]=f;}});
let fails=0; const ok=(c,m)=>{console.log('  '+(c?'OK  ':'FAIL')+' '+m); if(!c) fails++;};
const logEv=()=>fs.readFileSync(LOG+'/critic_gate.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l));
(async()=>{
  for(let i=0;i<6;i++) fs.rmSync('/tmp/g78_k'+i,{force:true}); fs.writeFileSync('/tmp/g78_k4','1'); fs.writeFileSync('/tmp/g78_k5','1');
  const r=await H.input({text:'TASK: filter html'},{modelRegistry:{find:()=>({})}});
  const t=r.text||'';
  ok(r.action==='transform' && /^REPAIR\. An independent review/.test(t),'the worker starts on the repair');
  ok(/CAUSE 1[^]*FOREIGN_RETOKEN|CAUSE 1[^]*RCDATA/.test(t) && /CAUSE 2[^]*<!-->/.test(t),'the 2 causes of the 2nd adversary');
  ok((t.match(/exits 1 now/g)||[]).length===2,'both checks valid at resume');
  ok(/- Attacks: I forced two classes[^]*Earlier review of this level: I forced 30 planned situations/.test(t),'Attacks: last box, then the earlier one, whole');
  ok(/everything else held|Everything else held/.test(t) && /leaves the file holding all its JavaScript when the parser raises/.test(t),'the first box is not cut');
  const earlier=(t.match(/CHECKS FROM EARLIER REVIEWS[^]*?\n\n/)||[''])[0];
  ok((earlier.match(/^- /gm)||[]).length===4,'4 earlier checks (those of the 1st adversary)');
  ok(/HOW TO FINISH: the construction above is the idea/.test(t),'keep-and-adapt ending');
  const rs=logEv().find(e=>e.ev==='resume_state'); console.log('  resume_state:',JSON.stringify({rounds:rs.rounds,repairs:rs.repairs,resumeAt:rs.resumeAt,acceptedAt:rs.acceptedAt,known:rs.knownChecks,causes:rs.causes.map(c=>c.code)}));
  console.log('---- MESSAGE ('+t.length+' chars) frame part:\n'+t.slice(t.indexOf('THE FRAME'),t.indexOf('TASK STATEMENT')).slice(0,600)+' [...]\n----');
  // the repair made both hold: the next pass starts at the adversary, then the final validation (design, critic)
  fs.rmSync('/tmp/g78_k4',{force:true}); fs.rmSync('/tmp/g78_k5',{force:true});
  plan=[{role:'adversary',r:V('ACCEPT',{attacks_summary:'all holds'})},{role:'design',r:V('ACCEPT',{use:'u',construction:'C2'})},{role:'critic',r:V('ACCEPT',{contract:['x'],contract_and_sweep:'K2'})}];
  const ev={context:{contextMessages:[{role:'user',content:'TASK: filter html'},{role:'assistant',stopReason:'stop',content:[{type:'text',text:'done'}]}]},entries:[]};
  await H.agent_before_settle(ev,{modelRegistry:{find:()=>({})}});
  console.log('  ran:',seen.join(' -> '));
  ok(seen.join(',')==='adversary,design,critic[found][cases][usedBy]','adversary, then final validation: design, critic with what the repair found, the last cases, the real user');
  ok(/YOUR LEVEL[^]*Earlier review of this level/.test(opts[0].frame||'') && opts[0].first && opts[0].first.contract_and_sweep,'3rd adversary: its own box (both), the first review report');
  const co=logEv().filter(e=>e.ev==='checks_observed').pop(); ok(co && co.results.length===6 && co.results.every(x=>x.code===0),'the 6 known checks replayed, all 0');
  ok(logEv().some(e=>e.ev==='end'&&e.outcome==='ACCEPT'),'end ACCEPT');
  console.log('FAILS:',fails);
})().catch(e=>console.log('ERR',e.stack));
