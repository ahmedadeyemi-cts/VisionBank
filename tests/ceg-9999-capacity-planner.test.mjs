import test from "node:test";
import assert from "node:assert/strict";
import { planCeg9999Cleanup } from "../webex-voicemail-group/ceg-9999-capacity-planner.mjs";

const group = { id: "group-9999", name: "CEG Voicemail", extension: "9999", locationName: "AMES-MAIN" };
const now = "2026-12-02T18:00:00Z";
const message = (id, minute, durationSeconds = 300) => ({
  groupId: group.id, extension: "9999", id,
  receivedAtUtc: new Date(Date.parse("2026-12-01T00:00:00Z") + minute * 60000).toISOString(),
  durationSeconds
});
const run = (messages, extra = {}) => planCeg9999Cleanup({
  group, messages, inventoryComplete:true, sourceVerified:true, now, ...extra
});

test("under 50 minutes: no action", () => {
  const result=run([message("a",0,450),message("b",1,450)]);
  assert.equal(result.usedSeconds,900);
  assert.equal(result.plannedCount,0);
  assert.equal(result.deletionEnabled,false);
});
test("exactly 50 minutes: plan oldest-first until below threshold", () => {
  const data=Array.from({length:10},(_,i)=>message("m"+i,i,300)).reverse();
  const result=run(data);
  assert.equal(result.usedSeconds,3000);
  assert.deepEqual(result.plan.map(x=>x.id),["m0"]);
  assert.equal(result.projectedRemainingSeconds,2700);
});
test("over 50 minutes: remove oldest until below threshold", () => {
  const data=Array.from({length:11},(_,i)=>message("m"+i,i,300)).reverse();
  const result=run(data);
  assert.deepEqual(result.plan.map(x=>x.id),["m0","m1"]);
  assert.equal(result.projectedRemainingSeconds,2700);
});
test("cross-group records fail closed", () => {
  assert.throws(()=>run([{...message("other",0),groupId:"wrong"}]),/cross-group/);
});
test("incomplete inventory, missing verification and malformed durations fail closed", () => {
  assert.throws(()=>run([message("ok",0)],{inventoryComplete:false}),/Complete authenticated/);
  assert.throws(()=>run([message("ok",0)],{sourceVerified:false}),/Complete authenticated/);
  assert.throws(()=>run([{...message("ok",0),durationSeconds:null}]),/Invalid or cross-group/);
  assert.throws(()=>run([message("repeat",0),message("repeat",0)]),/Duplicate message/);
});
test("never exposes executable deletion action",()=>{
  const result=run([message("ok",0)]);
  assert.equal(result.mode,"DRY_RUN_ONLY");
  assert.equal(typeof result.delete,"undefined");
});
