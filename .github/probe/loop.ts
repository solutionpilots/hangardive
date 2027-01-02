// Appended to test/app.test.ts on the runner only: many jobs, each stopped at another moment after its start, as the updates test does.
const look = (f: () => string) => { try { return f().trim().split("\n").slice(0, 40).join("\n"); } catch (e) { return ((e as any).stdout ?? "").toString().trim() || "nothing"; } };
const dump = (c: string) => { const J = join(vm.work, c); console.log(`LEFT ${c}\n--- in it\n${look(() => execFileSync("find", [J], { encoding: "utf8" }))}\n--- processes naming it\n${look(() => execFileSync("sh", ["-c", `ps -axww -o pid=,ppid=,pgid=,lstart=,command= | grep -F '${c}' | grep -v grep | cut -c1-260`], { encoding: "utf8" }))}\n--- open files\n${look(() => execFileSync("lsof", ["+D", J], { encoding: "utf8" }))}\n--- its starter said\n${look(() => execFileSync("grep", ["-F", c, process.env.HD_TRACE!], { encoding: "utf8" }))}`); };
test("PROBE stopped right after the start", async () => {
  let left = 0; const rounds = Number(process.env.ROUNDS ?? 300), state = () => win.evaluate(async () => (await (window as any).hangardive.state())?.status ?? "");
  for (let n = 0; n < rounds && left < 3; n++) {
    const ms = [0, 0, 20, 50, 100, 150, 200, 300, 500, 900][n % 10]!;
    await start("pay"); if (ms) await win.waitForTimeout(ms); await win.evaluate(() => (window as any).hangardive.stop());
    for (let i = 0; !["done", "stopped", "failed"].includes(await state()); i++) { if (i > 600) { console.log(`round ${n}: the job did not end, it is ${await state()}`); break; } await win.waitForTimeout(50); }
    for (let i = 0; copies().length && i < 100; i++) await win.waitForTimeout(100);
    for (const c of copies()) { left++; console.log(`round ${n}, stopped after ${ms} ms, job ${await state()}: a copy stays`); dump(c); rmSync(join(vm.work, c), { recursive: true, force: true }); }
  }
  console.log(`PROBE ${rounds} jobs, copies that stayed: ${left}`);
});
