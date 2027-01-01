const $ = (id) => document.getElementById(id), both = [$("save"), $("open")];
const run = (f, done) => async () => { for (const b of both) b.disabled = true; try { $("result").textContent = (await f()) === false ? "" : tx(done); } catch { $("result").textContent = tx("report.didNotWork"); } for (const b of both) b.disabled = false; };
for (const b of both) b.disabled = true;
$("save").onclick = run(() => window.report.save(), "report.saved");
$("open").onclick = run(() => window.report.open(), "report.formOpen");
window.report.get().then((r) => { $("text").textContent = r.short; $("more").hidden = !r.more; for (const b of both) b.disabled = false; }, () => { $("result").textContent = tx("report.notMade"); });
txChanged(() => { $("result").textContent = ""; });
