// Transfers are counted per inbound contact and can overlap answered calls.
const buildWebexDailyReportDataBeforeTransitionMode = buildWebexDailyReportData;
buildWebexDailyReportData = async function buildWebexDailyReportDataTransitionMode(env, force = false) {
  const data = await buildWebexDailyReportDataBeforeTransitionMode(env, force);
  const {summary, diagnostics} = data;
  const total = summary.totalCallsReceived;
  summary.transferredOutRate = total ? 100 * summary.transferredOutCalls / total : 0;
  summary.agentAnswerRateApplicable = !(summary.transferredOutCalls > 0 && summary.answeredCalls === 0);
  diagnostics.transferredOutRows = summary.transferredOutCalls;
  diagnostics.unresolvedRows = Math.max(0, total - summary.classifiedCalls);
  diagnostics.transitionOperatingMode = true;
  data.operatingMode = "flow-blind-transfer-transition";
  data.operatingModeMessage = "Transferred calls include inbound calls transferred after an agent answered.";
  return data;
};
