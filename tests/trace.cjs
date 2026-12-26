const { once } = require("node:events");
const assert = require("node:assert/strict");
module.exports = async function measure(cdp, reducedMotion, action) {
  const trace = { Layout: 0, Paint: 0, UpdateLayoutTree: 0 };
  const collect = ({ value }) => {
    for (const e of value)
      if (e.ph === "X" && Object.hasOwn(trace, e.name)) trace[e.name]++;
  };
  cdp.on("Tracing.dataCollected", collect);
  await cdp.send("Tracing.start", {
    categories: "devtools.timeline",
    transferMode: "ReportEvents",
  });
  const result = await action();
  const finished = once(cdp, "Tracing.tracingComplete");
  await cdp.send("Tracing.end");
  await finished;
  cdp.off("Tracing.dataCollected", collect);
  console.log(reducedMotion, result, trace);
  assert(trace.Layout > 0 && trace.Paint > 0);
  return result;
};
