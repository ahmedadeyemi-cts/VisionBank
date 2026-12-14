import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const worker = fs.readFileSync('worker-patches/agent-refresh.js','utf8');
const script = fs.readFileSync('webex-integrated-chat.js','utf8');
test('Agent check enforces access before using a cached observation and preserves the full agent route',async()=>{
  let allowed=true, queries=0;
  const ctx=vm.createContext({
    URL, handleWebexAgents:()=> 'full', checkAccess:async()=>({allowed}),
    getCentralDayStartEpochMs:()=>0, vbRepBound:p=>p,
    vbRepFetchAgents:async()=>{queries++;return [{agentId:'a',sessionId:'s',loginId:'private'}];},
    buildWebexAgentRows:rows=>rows, json:(data,headers,status=200)=>({data,status})
  });
  vm.runInContext(worker,ctx);
  const call=(query='?view=state')=>ctx.handleWebexAgents(new Request('https://test.example/api/webex/agents'+query),{WEBEX_ORG_ID:'one'},{});
  assert.equal(await call(''),'full');
  assert.equal((await call()).data.agents[0].loginId,undefined);
  assert.equal((await call()).status,200);
  allowed=false;
  assert.equal((await call()).status,403);
  assert.equal(queries,1);
});
test('Delayed full report cannot undo a fresh state or transfer it to another login',async()=>{
  const report={generatedAtEpoch:10000,agents:[{agentId:'a',sessionId:'s',status:'Meeting',inbound:2}]};
  let now=11000,calls=0;
  const ctx=vm.createContext({base:report,document:{hidden:false},approved:()=>true,
    fresh:(stamp,limit)=>now-stamp<limit,Date:{now:()=>now},origin:'https://test.example',
    setTimeout,clearTimeout,AbortController,render:()=>{},
    fetch:async()=>{calls++;return Response.json({success:true,view:'state',generatedAtEpoch:now,agents:[{agentId:'a',sessionId:'s',status:'Available'}]});}
  });
  vm.runInContext(script.slice(script.indexOf('  let agentRequest'),script.indexOf('  function tick()')),ctx);
  await ctx.refreshAgentStates(now);
  assert.equal(calls,0);
  now=14000;
  await ctx.refreshAgentStates(now);
  assert.equal(ctx.base.agents[0].status,'Available');
  assert.equal(ctx.base.agents[0].inbound,2);
  assert.equal(ctx.base.generatedAtEpoch,10000);
  assert.equal(ctx.applyAgentSnapshot(report).agents[0].status,'Available');
  assert.equal(ctx.applyAgentSnapshot({...report,generatedAtEpoch:15000}).agents[0].status,'Meeting');
  assert.equal(ctx.applyAgentSnapshot({...report,agents:[{...report.agents[0],sessionId:'new'}]}).agents[0].status,'Meeting');
  ctx.document.hidden=true;
  await ctx.refreshAgentStates(22000);
  assert.equal(calls,1);
});
