// The .cmd files, the guide and the workflow: what cmd.exe can read, only commands the program knows, nothing elevated
// from a folder that others can write to, and nothing changed without a question.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const at = (p) => new URL(`../${p}`, import.meta.url);
const read = (p) => readFileSync(at(p), "utf8");
const cmds = readdirSync(at(".")).filter((n) => n.endsWith(".cmd")).sort();
const steps = cmds.filter((n) => n !== "0-einrichten.cmd");
const program = read("src/Program.cs"), setup = read("src/Setup.cs");
const before = (text, first, then) => {
  assert.ok(text.includes(first), `missing: ${first}`);
  assert.ok(text.includes(then), `missing: ${then}`);
  assert.ok(text.indexOf(first) < text.indexOf(then), `${first} must come before ${then}`);
};

test("the scripts are plain ASCII with the line ends cmd.exe wants", () => {
  assert.equal(cmds.length, 9);
  for (const n of cmds) {
    const text = read(n);
    assert.ok(/^[\x20-\x7e\r\n]*$/.test(text), `${n} has a letter cmd.exe may garble`);
    assert.ok(text.split("\n").slice(0, -1).every((l) => l.endsWith("\r")), `${n} has a line without CR`);
  }
});

test("every step runs the program next to it, and only a command it knows", () => {
  for (const n of steps) {
    const calls = [...read(n).matchAll(/"%~dp0bin\\hdtrial\.exe" (\S+)/g)];
    assert.equal(calls.length, 1, n);
    assert.ok(program.includes(`"${calls[0][1]}"`), `${n}: ${calls[0][1]}`);
  }
});

test("setting up refuses what is there already, asks, and builds in the administrators' folder", () => {
  const s = read("0-einrichten.cmd");
  assert.ok(s.includes('set "H=%ProgramFiles%\\hdtrial"'));
  for (const check of ['if exist "%H%"', "sc query hdtrial-helper", "net user hdtest"]) before(s, check, 'mkdir "%H%"');
  before(s, "set /p", 'mkdir "%H%"');
  assert.ok(s.includes('/out:"%H%\\bin\\hdtrial.exe"'), "built there");
  assert.ok(s.includes('"%H%\\src\\*.cs"'), "from the copies that are there");
  before(s, 'mkdir "%H%"', '"%H%\\bin\\hdtrial.exe" anfang');
});

test("the build takes in all that the program reads at run time", () => {
  const build = read("0-einrichten.cmd");
  for (const f of readdirSync(at("config"))) assert.ok(build.includes(`/resource:"%H%\\config\\${f}",${f}`), f);
  assert.ok(build.includes("seed.iso"));
});

test("only putting back removes the folder, and only when nothing is left open", () => {
  for (const n of cmds.filter((n) => !["0-einrichten.cmd", "9-zurueck.cmd"].includes(n))) assert.ok(!/rmdir|rd \//i.test(read(n)), n);
  const undo = read("9-zurueck.cmd");
  before(undo, '"%~dp0bin\\hdtrial.exe" zurueck', "if errorlevel 1");
  assert.ok(!/rmdir \/s|rd \/s/i.test(undo), "nothing is removed that the trial did not make");
  // The program goes first and is checked, then the journal: as long as anything stays, 9 can be run again.
  before(undo, "if errorlevel 1", 'del /f /q "%H%\\bin\\hdtrial.exe"');
  // A report that some program holds open stops it before anything that a second run needs is gone.
  before(undo, 'del /f /q "%H%\\ergebnis.txt" "%H%\\roh.txt"', "exit /b 1)\r\ndel /f /q \"%H%\\bin");
  before(undo, 'del /f /q "%H%\\bin\\hdtrial.exe"', 'if exist "%H%\\bin\\hdtrial.exe"');
  before(undo, 'if exist "%H%\\bin\\hdtrial.exe"', "zustand.txt");
  assert.equal(undo.match(/geloescht/g).length, 1);
  before(undo, 'if exist "%H%" (', "geloescht");
  assert.match(undo, /if exist "%H%" \([^\r\n]*\) else \([^\r\n]*geloescht/, "only when the folder is gone");
});

test("step 9 removes every script that setting up copies, and keeps itself", () => {
  const logic = read("src/Logic.cs");
  for (const n of cmds) assert.equal(logic.includes(`"${n}"`), n !== "9-zurueck.cmd", n);
});

test("setting up never sends anyone to a script in a folder that was there already", () => {
  const line = read("0-einrichten.cmd").split("\n").find((l) => l.startsWith('if exist "%H%"'));
  assert.ok(!/\.cmd/i.test(line), line);
});

test("no statement has slipped behind a comment", () => {
  for (const n of readdirSync(at("src")))
    for (const line of read(`src/${n}`).split("\n")) assert.ok(!/\/\/.*\b[A-Z]\w* = [^=].*,\s*$/.test(line), `${n}: ${line.trim()}`);
});

test("no change to the PC without a journal that can be read", () => {
  before(program, "Journal.Load(", "Run(command)");
});

test("turning on the feature, the restart, the account and the service are asked first", () => {
  for (const [question, change] of [["jetzt einschalten?", "/enable-feature"], ["Wieder ausschalten?", "/disable-feature"],
    ["jetzt neu starten?", '"/r /t 0"'], ["Konto \\\"hdtest\\\" anlegen", "Account.Make("], ["installieren?", '"create "'],
    ["Dienst wieder starten?", "return StartService();"]]) before(setup, question, change);
});

test("the restart forces nothing and the service starts only when told", () => {
  assert.ok(!/\/r \/t [1-9]|\/f\b.*shutdown|shutdown.*\/f\b/.test(setup), "a delay above nought makes shutdown force apps closed");
  assert.ok(setup.includes("start= demand"));
  assert.ok(!setup.includes("start= auto") && !setup.includes('"failure "'));
  assert.ok(!setup.includes(" /all "), "no parent features");
});

test("the host asks for the same message the guest program is tested with", () => {
  assert.ok(read("src/Tests.cs").includes(read("test/hello.txt").trim()));
});

test("the guide names every script, fits on one page and says first which PC to take", () => {
  const guide = read("ANLEITUNG.md");
  for (const n of cmds) assert.ok(guide.includes(n), n);
  assert.ok(guide.split("\n").length <= 60 && guide.length <= 4000, `${guide.split("\n").length} lines, ${guide.length} characters`);
  assert.ok(/neu aufgesetzt/.test(guide.split("\n").slice(0, 5).join(" ")));
});

test("the workflow runs on this branch only, reads only, has no secrets, ends in time and ends green", () => {
  const y = read("../.github/workflows/windows-trial.yml");
  assert.match(y, /^on:\n  push:\n    branches: \[maximilianredt\/windows-trial\]\n(?! )/m);
  assert.match(y, /^permissions:\n  contents: read\n(?! )/m);
  assert.ok(!/secrets\.|GITHUB_TOKEN|pull_request|workflow_dispatch|schedule:|write/.test(y));
  assert.match(y, /^    timeout-minutes: 30$/m);
  assert.match(y, /^    continue-on-error: true$/m);
  assert.ok(y.includes("persist-credentials: false"));
  for (const [, action] of y.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/, `${action} is not pinned`);
  for (const [, minutes] of y.matchAll(/^        timeout-minutes: (\d+)$/gm)) assert.ok(Number(minutes) < 30);
  assert.equal([...y.matchAll(/^        timeout-minutes:/gm)].length, [...y.matchAll(/^        continue-on-error: true$/gm)].length);
  assert.match(read("ci/run.ps1").trimEnd(), /\nexit 0$/);
});
