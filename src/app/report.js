const $ = (id) => document.getElementById(id), both = [$("save"), $("open")];
const run = (f, done) => async () => { for (const b of both) b.disabled = true; try { $("result").textContent = (await f()) === false ? "" : done; } catch { $("result").textContent = "That did not work. You can select and copy the text."; } for (const b of both) b.disabled = false; };
for (const b of both) b.disabled = true;
$("save").onclick = run(() => window.report.save(), "Saved.");
$("open").onclick = run(() => window.report.open(), "The form is open in your browser. Nothing is sent until you press the button there.");
window.report.get().then((r) => { $("text").textContent = r.short; $("more").hidden = !r.more; for (const b of both) b.disabled = false; }, () => { $("result").textContent = "The report could not be made."; });
