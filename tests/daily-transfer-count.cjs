const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const now = Date.now(), start = now - 60000;
const ctx = vm.createContext({formatWebexEpochCentral: String, formatWebexDurationMs: String});
vm.runInContext(fs.readFileSync('webex-daily-report-worker-patch.js','utf8'), ctx);
const task = (id, extra) => ({id, createdTime: start, direction:'inbound', channelType:'telephony', ...extra});
const tasks = Array.from({length:50}, (_,i) => task(String(i), {isContactHandled:true}));
tasks.push(...Array.from({length:7}, (_,i) => task('a'+i, {abandonedType:'queue'})));
tasks[0].agentToAgentTransferCount = 2;
tasks[1].transferInToEPCount = 1;
const legs = [{taskId:'0', transferCount:1}, {taskId:'2', transferCount:1}];
const cars = [{id:'0',activities:{nodes:[{eventName:'transfer-completed'}]}},
  {id:'3',activities:{nodes:[{eventName:'transfer-failed',transferType:'consult'}]}}];
function build() { return ctx.buildWebexDailyReportPayload(tasks,legs,cars,now,start); }
ctx.buildWebexDailyReportData = async () => build();
vm.runInContext(fs.readFileSync('webex-daily-report-transition-mode.js','utf8'),ctx);
(async () => {
  const result = await ctx.buildWebexDailyReportData();
  assert.equal(result.summary.totalCallsReceived,57);
  assert.equal(result.summary.answeredCalls,50);
  assert.equal(result.summary.abandonedCalls,7);
  assert.equal(result.summary.transferredOutCalls,2);
  assert.equal(result.diagnostics.unresolvedRows,0);
  assert.deepEqual(Array.from(result.answeredCalls.filter(r=>r.transferred),r=>r.contactId).sort(),['0','2']);
  tasks.push(task('flow',{terminationType:'TransferToDN'}),task('flow',{terminationType:'TransferToDN'}),
    task('out',{direction:'outbound',transferCount:1}),task('old',{createdTime:start-1000,transferCount:1}));
  assert.equal(build().summary.transferredOutCalls,3);
  console.log('Daily transfer regression checks passed');
})().catch(e => { console.error(e); process.exitCode=1; });
