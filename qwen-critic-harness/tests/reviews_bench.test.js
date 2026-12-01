// g77: what each review is asked (frame, conflict) and the adversaries' bench (kept, step 2 again, research), with the fake Pi
const fs=require('fs'); const d=fs.mkdtempSync('/tmp/g77b'); process.env.LOG_DIR=d;
const pi=require('./node_modules/@earendil-works/pi-coding-agent'); const G=require('./out/lib/gate_critic.js');
const A='/tmp/critic_work/attack', B='/tmp/critic_work/bench', FD='/tmp/critic_work/fail', CD='/tmp/critic_work/corpus';
const W=(f,o)=>()=>{const D=f==='tools.md'?B:A; fs.mkdirSync(D,{recursive:true}); fs.writeFileSync(D+'/'+f, typeof o==='string'?o:JSON.stringify(o));};
const WF=(f,t)=>()=>{fs.mkdirSync(FD,{recursive:true}); fs.writeFileSync(FD+'/'+f,t);};
const V=JSON.stringify, call=(c)=>({role:"assistant",stopReason:"toolUse",usage:{output:5},content:[{type:"toolCall",name:"bash",arguments:{command:c}}]});
const C=[{property:"removes_all_javascript",statement:"s"}];
const P=[{situation:"svg",property:"removes_all_javascript",how_forced:"x"}];
const R=P.map(p=>({situation:p.situation,command:"c",observed:"o",properties:{"removes_all_javascript":"ok"}}));
const IN='<html><body><p>x</p><script>alert(1)</script></body></html>';
const F={step:"BeautifulSoup",how:"stand-in",command:"c",input:FD+"/in.orig",must_change:["<script>alert(1)</script>"],left_files:[FD+"/in.html"]};
const ACC=V({verdict:"ACCEPT",wrong_results:[],missing:[],attacks_summary:"svg, comments; judged in chromium; all hold",diagnosis:"",notes:"n"});
const s5clean=[call("5a"),WF('in.orig',IN),WF('in.html','<html><body><p>x</p></body></html>'), call('5b'),W('failure.json',F),'END'];
const CO_ok=[{collection:"payloads",path:CD+"/payloads.txt",cases:1,command:"py r.py",wrong:[]}];
const ctx={modelRegistry:{find:()=>({})}};
let fails=0; const ok=(c,m)=>{ console.log('  '+(c?'OK  ':'FAIL')+' '+m); if(!c) fails++; };
async function run(name,script,o,pre){ if(pre) pre(); pi.__setScript(script); pi.__prompts.length=0; pi.__full.length=0; fs.writeFileSync(d+'/critic_gate.log','');
  const r=await G.runGateCritic(ctx,"TASK",o);
  console.log('\n#####',name,'->',r.verdict?.verdict||'NONE',r.note);
  pi.__full.forEach((p,i)=>console.log('  prompt',i,JSON.stringify(p.slice(0,150))));
  console.log(fs.readFileSync(d+'/critic_gate.log','utf8').split('\n').filter(l=>/bench|step 2|research turn (start|done)/.test(l)).map(l=>'  log: '+l.slice(27,220)).join('\n'));
  return r; }
const FRAME_A=G.reviewFrameText('adversary',{design:'ALLOWLIST',critic:'CONTRACT',adversary:'OLD ATTACKS'});
(async()=>{
  fs.rmSync('/tmp/critic_work',{recursive:true,force:true});
  // 1. the first adversary: no bench, no corpus
  let r=await run('B1 first adversary: new bench',[ 'nothing found','END', call("1"),W('contract.json',C),"END", call("2"),W('tools.md','chromium 156, --dump-dom detects onerror; judge: node judge.js'),"END",
    call("p"),W('plan.json',P),"END", call("4"),W('results.json',R),"END", ...s5clean, ACC,'END'],{role:'adversary',first:{},frame:G.reviewFrameText('adversary',{design:'ALLOWLIST',critic:'CONTRACT'})});
  ok(!/Earlier testers/.test(pi.__full[0]), 'research: nothing said about earlier testers');
  ok(pi.__full.some(p=>/Step 2 of 8[^]*Write \/tmp\/critic_work\/bench\/tools.md[^]*The bench is kept for the testers after you/.test(p)), 'step 2: tools.md in the bench, kept');
  const s4=pi.__full.find(p=>/Step 4 of 8/.test(p))||'';
  ok(/FRAME FROM THE REVIEWS ABOVE YOURS[^]*Construction: ALLOWLIST[^]*Contract and sweep: CONTRACT[^]*Step 4 of 8/.test(s4), 'step 4: the frame before the plan');
  ok(!/Construction/.test(pi.__full.find(p=>/Step 1 of 8/.test(p))||''), 'step 1 (contract from the statement only): no frame');
  ok(r.raw && r.raw.attacks_summary==='svg, comments; judged in chromium; all hold' && Array.isArray(r.raw.attacks), 'its box survives the harness (attacks stays the rows)');
  ok(G.boxOf('adversary',r.raw)==='svg, comments; judged in chromium; all hold', 'boxOf reads it');
  // 2. the next adversary: bench and corpus kept, attack wiped
  fs.mkdirSync(CD,{recursive:true}); fs.writeFileSync(CD+'/payloads.txt','<svg onload=1>');
  const old=Date.now()/1000-3600; fs.utimesSync(B+'/tools.md',old,old);
  r=await run('B2 next adversary: bench kept; step 2 ends only once tools.md is written again',[ 'nothing new','END', call("1"),W('contract.json',C),"END",
    call("2a: runs the judge on two cases"),"END", call("2b"),W('tools.md','chromium 156; judge fixed for non-ASCII; wrong case -> EXEC, right case -> clean'),"END",
    call("3"),W('collections.json',CO_ok),"END", call("p"),W('plan.json',P),"END", call("4"),W('results.json',R),"END", ...s5clean, ACC,'END'],{role:'adversary',first:{},frame:FRAME_A});
  ok(/Earlier testers already collected what is in \/tmp\/critic_work\/corpus: look for what it lacks. Search the web/.test(pi.__full[0]), 'research: told what the corpus holds');
  ok(pi.__full.some(p=>/^Step 2 of 8: the tools. Earlier testers left their bench/.test(p)), 'step 2: the bench text');
  ok(pi.__full.some(p=>/is still as the earlier testers left it/.test(p)), 'step 2 not done while tools.md is unchanged');
  ok(fs.existsSync(A) && !fs.existsSync(A+'_previous'), 'attack dir new, bench untouched: '+fs.readdirSync(B).join(','));
  const s4b=pi.__full.find(p=>/Step 4 of 8/.test(p))||'';
  ok(/YOUR LEVEL[^]*Attacks: OLD ATTACKS/.test(s4b), 'step 4: its own last box, not checked');
  ok(/outside \/tmp\/critic_work\/bench, share its blind spots/.test(s4b), 'first review leads: bench excluded from its files');
  // 3. the design review and the first review: what they are asked
  pi.__setScript([]);
  r=await run('D design with its last box and a conflict',[call('cat filter.py'),'END'],{role:'design',frame:G.reviewFrameText('design',{design:'ALLOWLIST',critic:'C',adversary:'A'}),conflict:'cause 2: <x-a> dropped'});
  ok(/^TASK STATEMENT:\nTASK\n\nYOUR LEVEL[^]*Construction: ALLOWLIST[^]*THE LAST REPAIR REPORTS A CONFLICT[^]*<x-a> dropped[^]*Judge it at your level[^]*Read the statement/.test(pi.__full[0]), 'design: own box, conflict, then the ask');
  ok(!/Contract and sweep|Attacks/.test(pi.__full[0]), 'design: nothing from the levels below');
  r=await run('C first review with the frame',[call('ls'),'END'],{role:'critic',usedBy:'a browser',frame:G.reviewFrameText('critic',{design:'ALLOWLIST',critic:'OLD C',adversary:'A'})});
  ok(/THE OUTPUT IS USED BY[^]*THE FRAME FROM THE REVIEWS ABOVE YOURS[^]*Construction: ALLOWLIST[^]*YOUR LEVEL[^]*Contract and sweep: OLD C[^]*Inspect the container/.test(pi.__full[0]) && !/Attacks/.test(pi.__full[0]), 'critic: construction above, own box, nothing below');
  console.log('\nFAILS:',fails);
})().catch(e=>console.log('ERR',e.stack));
