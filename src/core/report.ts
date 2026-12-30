// What a person can send us when something does not work: made here, shown to them in full, and sent by nobody but them.
export type About = { app: string; system: string; model: string; space: string; vm: string; desktop: string; problem: string; log: string; logName: string };
export type Report = { title: string; versions: string; short: string; whole: string; url: string };
export const ISSUES = "https://github.com/solutionpilots/hangardive/issues/new";
/** GitHub refuses addresses that are too long, and who is not signed in gets this one packed into another. */
const URL_MAX = 5000;

/** The first `n` characters, never half of one that takes two. */
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : t);
/** Lines that only describe the network, as the VM gets it from this Mac. */
const NET = /ci-info:|\b(search|nameserver|dns-search|domain[-_ ]?name|search domains?)[:=\s]|\bDHCP|resolv\.conf|\bhostname\b/i;

/** Takes out who and where: the name of the account and of the Mac, addresses of people and of networks outside the VM, and everything that looks like a key. `names`: what this Mac knows about itself. */
export function clean(text: string, names: string[] = []): string {
  let t = text.replace(/\x1b\[[\d;?]*[ -/]*[@-~]/g, "").replace(/\r\n?/g, "\n").replace(/[^\P{C}\n\t]/gu, "");
  // The pictures of the VM's host keys say nothing. The keys belong to the VM.
  t = t.split("\n").filter((l) => !NET.test(l) && !/^[|+].*[|+]$|^The key('s randomart| fingerprint)|^SHA256:/.test(l)).join("\n");
  // A folder may have spaces and quotes in its name, so nothing after the start of such a path stays.
  t = t.replace(/\/(Users|Volumes)\/.*/g, "/$1/…").replace(/\/home\/[^/\s"':]+/g, "/home/…");
  t = t.replace(/(?<![\w.+-])[\w.+-]{1,64}@[\w.-]{1,253}/g, "…@…").replace(/(?<![\w-])[\w-]{1,63}\.(local|lan|home|internal|fritz\.box)\b/gi, "…")
    .replace(/\b([\da-f]{2}:){5}[\da-f]{2}\b/gi, "…").replace(/(?<![\w:])(?=[\da-f:]{0,39}::|([\da-f]{1,4}:){7})[\da-f:]{3,39}(?![\w:])/gi, "…")
    .replace(/\b(?!127\.|192\.168\.64\.)(\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip.split(".").every((n) => Number(n) < 256) ? "…" : ip))
    .replace(/\b(sk|pk|ghp|gho|xox[a-z]|ops)[-_][\w-]{12,}/g, "…").replace(/\b(bearer|token|password|secret|api[-_ ]?key)(["']?\s*[:=]\s*["']?|\s+)[^\s"',]{6,}/gi, "$1$2…");
  for (const n of names.filter((n) => n.length > 1).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), "…");
  return t;
}
const BAD = /error|fail|fatal|cannot|can't|unable|panic|timed? ?out|no space|refused|not found|aborting/i;
/** The lines that say most: the first ones that report something wrong with what stood before them, else the end. */
export function telling(log: string, lines = 25): string {
  const all = log.split("\n").filter((l) => l.trim()).map((l) => cut(l, 200)), first = all.findIndex((l) => BAD.test(l) && !/^(Get|Hit|Selecting|Preparing|Unpacking|Setting up)\b/.test(l));
  return (first < 0 ? all.slice(-lines) : all.slice(Math.max(0, first - 4), first - 4 + lines)).join("\n");
}
/** `machines`: the names the person gave to machines. Only messages have them, and as they can be any word, only messages lose them. What a message puts in quotes is a name, too, also of a machine that does not exist yet. */
export function makeReport(a: About, names: string[] = [], machines: string[] = []): Report {
  const problem = cut(clean(a.problem.slice(0, 5000), [...names, ...machines]).replace(/“[^”]*”/g, "“…”").trim(), 300), log = clean(a.log, names).trim(), versions = `HangarDive ${a.app}, macOS ${a.system}, ${a.model}`;
  const facts = [versions, `Free space: ${a.space}`, `The browser's machine: ${a.vm}`, `Linux desktop: ${a.desktop}`, ...(problem ? [`Message: ${problem}`] : [])].join("\n");
  const title = problem ? cut(problem, 100) : "";
  const to = (short: string) => `${ISSUES}?${new URLSearchParams({ template: "bug.yml", ...(title ? { title } : {}), versions, report: short })}`;
  // As much of the log as fits. The whole one goes along as a file.
  let part = log ? telling(log).split("\n") : [], short = "";
  for (;;) { short = facts + (part.length ? `\n\nFrom ${a.logName}:\n${part.join("\n")}` : ""); if (to(short).length <= URL_MAX || !part.length) break; part = part.slice(0, -1); }
  return { title, versions, short, whole: facts + (log ? `\n\n${a.logName}:\n${log}\n` : "\n"), url: to(short) };
}
