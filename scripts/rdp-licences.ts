// Collects the licences of every library that is built into hangardive-rdp. Usage: node scripts/rdp-licences.ts FOLDER
// It stops at a licence that is not known here, so that an update cannot bring one in unseen.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

type Package = { id: string; name: string; version: string; license: string | null; repository: string | null; manifest_path: string };
type Node = { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] };
const FREE = new Set(["MIT", "MIT-0", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "Zlib", "Unicode-3.0", "Unlicense", "CC0-1.0", "BSL-1.0"]);
/** "A OR B" needs one that is known, "A AND B" both. */
const fine = (l: string): boolean => l.replace(/[()]/g, "").split(/ AND /).every((all) => all.split(/ OR |\//).some((one) => FREE.has(one.trim())));

const out = process.argv[2]; if (!out) throw new Error("Usage: node scripts/rdp-licences.ts FOLDER");
const all = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", "aarch64-apple-darwin"], { cwd: join(import.meta.dirname, "../rdp"), maxBuffer: 1 << 28, encoding: "utf8" })) as { packages: Package[]; resolve: { root: string; nodes: Node[] } };
const nodes = new Map(all.resolve.nodes.map((n) => [n.id, n])), used = new Set<string>(), open = [all.resolve.root];
for (let id = open.pop(); id; id = open.pop()) for (const d of nodes.get(id)!.deps) if (d.dep_kinds.some((k) => k.kind === null) && !used.has(d.pkg)) { used.add(d.pkg); open.push(d.pkg); }
const list = all.packages.filter((p) => used.has(p.id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)), odd = list.filter((p) => !p.license || !fine(p.license));
if (odd.length) throw new Error(`Look at these licences first: ${odd.map((p) => `${p.name} (${p.license})`).join(", ")}`);
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const rows = list.map((p) => {
  const files = readdirSync(dirname(p.manifest_path)).filter((f) => /^(licen[sc]e|copying|notice|unlicense|copyright)/i.test(f)), to = join(out, `${p.name}-${p.version}`);
  if (files.length) mkdirSync(to); for (const f of files) cpSync(join(dirname(p.manifest_path), f), join(to, f), { recursive: true });
  return `${p.name} ${p.version}: ${p.license}${files.length ? "" : `, no licence file in the package, see ${p.repository}`}`;
});
writeFileSync(join(out, "LIBRARIES.txt"), `${rows.join("\n")}\n`); console.log(`${list.length} libraries`);
