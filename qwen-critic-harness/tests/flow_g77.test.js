// g77: the boxes by level (who gets which, when they are kept), the repair messages with the frame, the conflict path (runGateCritic stubbed)
const fs=require('fs');
const LOG=fs.mkdtempSync('/tmp/g77'); process.env.LOG_DIR=LOG; process.env.GATE_MAX_ROUNDS='99';
const W=fs.mkdtempSync('/tmp/g77w'); process.chdir(W);
const G=require('./out/lib/gate_critic.js');
let plan=[], seen=[], opts=[];
const V=(verdict,raw={},extra={})=>({verdict:{verdict,diagnosis:verdict==='REJECT'?'d':'',evidence:[],notes:''},raw:{verdict,...raw},bash:3,note:'ok',...extra});
G.runGateCritic=async(ctx,task,o)=>{ const role=o.role||'critic'; seen.push(role+(o.conflict?'[conflict]':'')+(o.repairFound?'[found:'+o.repairFound.slice(0,40)+']':'')); opts.push({role,frame:o.frame||'',conflict:o.conflict||''});
  const f=plan.shift(); if(!f) throw new Error('plan empty at '+role); if(f.role!==role) throw new Error('expected '+f.role+' got '+role); return f.r; };
const ext=require('./out/critic_gate.js'); const H={}; ext.default({on:(k,f)=>{H[k]=f;}});
const ctx={modelRegistry:{find:()=>({})}};
const ev=(t)=>({context:{contextMessages:[{role:'user',content:'TASK: filter the html so that no javascript runs.'},{role:'assistant',stopReason:'stop',content:[{type:'text',text:t}]}]},entries:[]});
const DREJ=(box)=>V('REJECT',{use:'a page rendered in a browser',runs_in:'r',decides_with:'BeautifulSoup html.parser (filter.py 1-40).',checked_with:'c',gap:'html.parser is not the browser',
  decide_with_instead:'none',user_follows:'WHATWG',write_result:'an allowlist',check_with:'chromium',construction:box});
const DACC=(box)=>V('ACCEPT',{use:'u',runs_in:'r',decides_with:'d',checked_with:'c',construction:box});
const CAUSE=(tag)=>({mechanism:'mech '+tag,covers:'cov',guarantee:'g',cases:['x'],untested:['y'],check:'test -f /tmp/g77_'+tag+' && exit 1 || exit 0'});
const CREJ=(box,...tags)=>V('REJECT',{wrong_results:[{case:'c',observed:'o',expected:'e'}],causes:tags.map(CAUSE),contract_and_sweep:box});
const CACC=(box,extra={})=>V('ACCEPT',{contract:['no js'],contract_and_sweep:box},extra);
const AREJ=(box,...tags)=>V('REJECT',{wrong_results:[{case:'svg',observed:'o',expected:'e'}],causes:tags.map(CAUSE),attacks_summary:box});
const AACC=(box)=>V('ACCEPT',{attacks_summary:box});
const logEv=()=>!fs.existsSync(LOG+'/critic_gate.jsonl')?[]:fs.readFileSync(LOG+'/critic_gate.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l));
let fails=0; const ok=(c,m)=>{ console.log('  '+(c?'OK  ':'FAIL')+' '+m); if(!c) fails++; };
async function round(name,p,flagOn=[]){
  for(const t of ['c1','c2','c3','a1','a2']) fs.rmSync('/tmp/g77_'+t,{force:true}); for(const t of flagOn) fs.writeFileSync('/tmp/g77_'+t,'1');
  plan=p.slice(); seen=[]; opts=[]; const n0=logEv().length;
  const r=await H.agent_before_settle(ev('done'),ctx);
  const s=r&&r.entries?r.entries.find(e=>e.type==='compaction'):null;
  const evs=logEv().slice(n0).filter(d=>['pass','final_validation','rejected_by','end','repair_message','repair_conflict','conflict_answered','box'].includes(d.ev));
  console.log('\n##',name,'\n  ran:',seen.join(' -> '),'| plan left:',plan.length);
  for(const d of evs) console.log('  log',d.ev,JSON.stringify({stage:d.stage,from:d.from,conflict:d.conflict,outcome:d.outcome,kind:d.kind,level:d.level,arbitrate:d.arbitrate,causes:d.causes,of:d.of}));
  return s?s.summary:(r&&r.entries?'[STOP] '+JSON.stringify(r.entries.slice(-1)[0].content).slice(0,80):String(r));
}
const SC=process.argv[2]||'K';
(async()=>{
  for(const f of ['/tmp/repair_found.txt','/tmp/repair_conflict.txt']) fs.rmSync(f,{force:true});
  let s;
  if(SC==='K'){
  s=await round('K1 design REJECT (box: target construction) -> repair of the construction with the frame',[{role:'design',r:DREJ('BUILD: write from an allowlist')}]);
  ok(opts[0].frame==='', 'first design: no frame');
  ok(/THE FRAME OF THIS WORK[^]*Construction: BUILD: write from an allowlist/.test(s), 'design repair carries the construction box');
  ok(s.indexOf('THE FRAME OF THIS WORK')<s.indexOf('TASK STATEMENT'), 'frame before the statement');
  s=await round('K2 design ACCEPT (box) -> critic REJECT c1,c2 (box)',[{role:'design',r:DACC('ALLOWLIST: Writer writes only listed elements')},{role:'critic',r:CREJ('CONTRACT: no script runs in chromium',  'c1','c2')}],['c1','c2']);
  ok(/YOUR LEVEL[^]*BUILD: write from an allowlist/.test(opts[0].frame) && !/FRAME FROM THE REVIEWS ABOVE/.test(opts[0].frame), 'design gets only its own last box, not checked');
  ok(/FRAME FROM THE REVIEWS ABOVE YOURS[^]*Construction: ALLOWLIST/.test(opts[1].frame) && !/YOUR LEVEL/.test(opts[1].frame) && !/Attacks/.test(opts[1].frame), 'critic gets the construction above, no own box yet, nothing below');
  ok(/HOW TO FINISH: the construction above is the idea/.test(s) && /repair_conflict.txt the cause, its smallest case, and how the construction causes it/.test(s), 'repair of causes: keep and adapt, conflict file');
  ok(/Construction: ALLOWLIST[^]*Contract and sweep: CONTRACT/.test(s), 'repair frame has both boxes, in level order');
  console.log('---- MESSAGE ('+s.length+' chars)\n'+s+'\n----');
  fs.writeFileSync('/tmp/repair_conflict.txt','cause 2 (unknown elements must be kept): the allowlist drops <custom-tag>; smallest case <x-a>t</x-a>');
  s=await round('K3 conflict -> design alone with the conflict -> ACCEPT (widens) -> REPAIR, CONTINUED with the cause still failing (c2 only)',[{role:'design',r:DACC('ALLOWLIST widened: unknown elements written as inert spans')}],['c2']);
  ok(opts.length===1 && opts[0].role==='design' && /allowlist drops/.test(opts[0].conflict), 'only the design review ran, with the conflict');
  ok(/^REPAIR, CONTINUED/.test(s), 'continued repair');
  ok(/mech c2/.test(s) && !/mech c1/.test(s), 'only the cause still failing (c2) is sent back');
  ok(/Construction: ALLOWLIST widened/.test(s), 'frame has the construction the design review left');
  fs.writeFileSync('/tmp/repair_conflict.txt','cause 2 again: still cannot');
  s=await round('K4 same causes, conflict again -> not arbitrated: the pass resumes at the critic, which gets the conflict',[{role:'critic',r:CACC('CONTRACT 2')},{role:'adversary',r:AREJ('ATTACKS: svg style leaks','a1')}],['a1']);
  ok(seen[0].startsWith('critic[found:A conflict it reported'), 'critic gets the conflict through what the repair found');
  ok(/FRAME FROM THE REVIEWS ABOVE YOURS[^]*Construction: ALLOWLIST widened[^]*Contract and sweep: CONTRACT 2/.test(opts[1].frame) && !/YOUR LEVEL/.test(opts[1].frame), 'adversary gets construction + contract above, no own box yet');
  fs.writeFileSync('/tmp/repair_conflict.txt','cause a1: the allowlist keeps <style> text');
  s=await round('K5 new causes (adversary), conflict -> arbitrated -> design REJECT -> repair of the construction; next pass starts at design',[{role:'design',r:DREJ('BUILD 2: style text escaped')}],['a1']);
  ok(/^REPAIR OF THE CONSTRUCTION/.test(s) && /Construction: BUILD 2/.test(s), 'design repair with the new construction');
  s=await round('K6 design ACCEPT -> critic skipped? no: pass starts at design and goes on: critic -> adversary (own box now) ACCEPT -> final',[{role:'design',r:DACC('ALLOWLIST 3')},{role:'critic',r:CACC('CONTRACT 3')},{role:'adversary',r:AACC('ATTACKS 2')}]);
  const adv=opts.find(o=>o.role==='adversary');
  ok(/YOUR LEVEL[^]*Attacks: ATTACKS: svg style leaks/.test(adv.frame), 'second adversary gets its own last box, not checked');
  ok(!/Attacks/.test(opts[0].frame) && !/Contract and sweep/.test(opts[0].frame), 'design never gets the boxes below it');
  console.log('  result:',s);
  }
  if(SC==='L'){
  s=await round('L1 design ACCEPT -> critic REJECT c1',[{role:'design',r:DACC('ALLOWLIST')},{role:'critic',r:CREJ('C','c1')}],['c1']);
  fs.writeFileSync('/tmp/repair_conflict.txt','c1 cannot');
  s=await round('L2 conflict, but the repair made c1 hold -> design ACCEPT -> no cause left: the pass goes on from the critic (design not run twice)',[{role:'design',r:DACC('ALLOWLIST')},{role:'critic',r:CACC('C2')},{role:'adversary',r:AACC('A')}]);
  ok(seen.join(',')==='design[conflict],critic,adversary', 'design once (conflict), then critic, adversary: '+seen.join(','));
  console.log('  result:',s);
  }
  if(SC==='M'){
  s=await round('M1 design: an ACCEPT turned into a REJECT (overridden) keeps no box; critic forced ACCEPT keeps no box',[{role:'design',r:DACC('GOOD')}]);
  s=await round('M2 design overridden REJECT',[{role:'design',r:{...DREJ('WRONG current construction'),raw:{...DREJ('WRONG current construction').raw,overridden:true}}}]);
  ok(!/WRONG current/.test(s), 'an overridden design report leaves the box as it was');
  ok(!/THE FRAME OF THIS WORK/.test(s), 'the earlier box is cleared: no frame');
  s=await round('M3 design ACCEPT -> critic forced ACCEPT (unfinished) -> adversary REJECT',[{role:'design',r:DACC('GOOD')},{role:'critic',r:{...CACC('FORCED BOX'),forced:true}},{role:'adversary',r:AREJ('A1','a1')}],['a1']);
  ok(!/FORCED BOX/.test(s), 'an unfinished ACCEPT keeps no box');
  fs.writeFileSync('/tmp/repair_conflict.txt','x');
  process.env.X=1;
  console.log('  (no causes repair before? the last repair was of causes: arbitration expected)');
  }
  if(SC==='P'){
  s=await round('P1 all accept until the adversary: REJECT a1',[{role:'design',r:DACC('A')},{role:'critic',r:CACC('C')},{role:'adversary',r:AREJ('X','a1')}],['a1']);
  fs.writeFileSync('/tmp/repair_conflict.txt','a1 cannot hold');
  s=await round('P2 arbitrated: design ACCEPT -> continued',[{role:'design',r:DACC('A2')}],['a1']);
  ok(/^REPAIR, CONTINUED/.test(s),'continued');
  fs.writeFileSync('/tmp/repair_conflict.txt','a1 still cannot');
  s=await round('P3 same causes again: not arbitrated -> the pass starts at the critic (it would have started at the adversary)',[{role:'critic',r:CACC('C2')},{role:'adversary',r:AACC('X2')},{role:'design',r:DACC('A3')}]);
  ok(seen[0].startsWith('critic[found:A conflict'),'pass starts at the critic, with the conflict: '+seen.join(','));
  console.log('  result:',s);
  }
  if(SC==='N'){
  s=await round('N1 design REJECT -> repair of the construction',[{role:'design',r:DREJ('B')}]);
  fs.writeFileSync('/tmp/repair_conflict.txt','written after a repair of the construction');
  s=await round('N2 a conflict after a repair of the construction is not arbitrated: it goes to the critic',[{role:'design',r:DACC('A')},{role:'critic',r:CACC('C')},{role:'adversary',r:AACC('X')}]);
  ok(seen[0]==='design' && seen[1].startsWith('critic[found:A conflict'), 'no arbitration, critic gets it: '+seen.join(','));
  }
  console.log('\nFAILS:',fails);
})().catch(e=>console.log('ERR',e.stack));
