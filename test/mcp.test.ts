import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { Bridge } from "../src/app/bridge.ts";

test("without the app the MCP server says so, and keeps running", async () => {
  for (const node of [[process.execPath, "src/mcp/server.ts"], ["scripts/hangardive-mcp"]]) {
    const p = spawn(node[0], node.slice(1), { env: { ...process.env, HANGARDIVE_SOCKET: "/tmp/hangardive-is-not-here.sock" }, stdio: ["pipe", "pipe", "inherit"] }), lines = createInterface({ input: p.stdout });
    for (const id of [1, 2]) {
      p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "list_jobs" } }) + "\n");
      const [l] = await once(lines, "line"), r = JSON.parse(l); assert.equal(r.id, id); assert.equal(r.result.isError, true); assert.match(r.result.content[0].text, /not running/);
    }
    p.stdin.end(); await once(p, "exit");
  }
});

test("errors reach another program without the paths of this Mac", async () => {
  const folder = mkdtempSync(join(tmpdir(), "b-"));
  const told = ["ENOENT: no such file or directory, open '/Users/someone/Library/Application Support/x/machine.json'", "cp: /private/var/x/disk.raw: No space left on device", "see file:///Users/someone/x", "There is no machine with this name. Ask at https://example.com/help."];
  let n = 0;
  const bridge = new Bridge(folder, { allowed: async () => "yes", mayAll: () => false, start: async () => { throw new Error(told[n++]); } });
  try {
    await new Promise((ok) => setTimeout(ok, 100));
    const s = connect(bridge.path), lines = createInterface({ input: s })[Symbol.asyncIterator]();
    for (const [i, text] of told.entries()) {
      s.write(JSON.stringify({ id: i, tool: "start_job", client: "Tester", args: { task: "x" } }) + "\n");
      const { error } = JSON.parse(String((await lines.next()).value));
      if (i < 3) { assert.doesNotMatch(error, /Users|private|disk\.raw/); assert.match(error, /could not do this/); } else assert.equal(error, text);
    }
    s.destroy();
  } finally { bridge.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("an instruction never runs in a freer mode than its program may use", async () => {
  for (const may of [false, true]) {
    const folder = mkdtempSync(join(tmpdir(), "b-")), done: string[] = [];
    const job = Object.assign(new EventEmitter(), { state: { id: "j", title: "x", status: "running", mode: "usual", client: "Tester" }, setMode: (m: string, why: string) => { done.push(`${m}, ${why}`); job.state.mode = m; }, instruct: (t: string) => { done.push(`${t} in ${job.state.mode}`); return true; } });
    const bridge = new Bridge(folder, { allowed: async () => "yes", mayAll: () => may, start: async () => job as any });
    try {
      await new Promise((ok) => setTimeout(ok, 100));
      const s = connect(bridge.path), lines = createInterface({ input: s })[Symbol.asyncIterator](), ask = async (tool: string, args: object) => { s.write(JSON.stringify({ id: 1, tool, client: "Tester", args }) + "\n"); return JSON.parse(String((await lines.next()).value)); };
      await ask("start_job", { task: "x" }); job.state.mode = "all"; assert.equal((await ask("send_instruction", { job: "j", instruction: "more" })).error, undefined);
      assert.deepEqual(done, may ? ["more in all"] : ["usual, Tester added an instruction", "more in usual"]); s.destroy();
    } finally { bridge.close(); rmSync(folder, { recursive: true, force: true }); }
  }
});
