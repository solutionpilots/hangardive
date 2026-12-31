// Job templates: a job with fields to fill in, the place and the two models it runs with, and what its result should be.
// Nothing about approvals, passwords or limits is ever part of one. Nothing in here knows Electron or the operating system.
import type { Role } from "./models.ts";
import type { Mode } from "./rules.ts";

/** `place`: "" the browser with "Default", "space:…" another workspace, else a saved machine; `placeName` for when it is gone. `columns`: of the table the result should be, else none. */
export type Template = { id: string; name: string; text: string; place: string; placeName: string; acts: Role; checks: Role; want: string; columns: string[] };
/** How much a job asks, as the person saw it before Start. */
export type Asks = { mode: Mode; newSites: boolean };
/** A job from a template: the template as it was at Start, what was filled in, and how much it asks. `day`: only if the date is not that of the start. `schedule`: the one that started it, nobody may be there then. */
export type From = { t: Template; values: Record<string, unknown>; asks: Asks; added: string; day?: Date; schedule?: string; run?: number };
export const MOST = 100, LONGEST_JOB = 4000;
/** A place that cannot be read. It never counts as the browser. */
export const DAMAGED = "?";
export const damaged = (t: Template) => (t.place === DAMAGED ? "This template is damaged: parts of it cannot be read. Change the template and choose where it runs." : "");
/** The last line of an answer that was too long. */
export const CUT = "[The answer was cut off here, as it is longer than 12,000 characters.]";

const clean = (x: unknown) => (typeof x === "string" ? x : "").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "").trim();
const line = (x: unknown) => clean(x).replace(/\s+/g, " ");
const role = (r: any): Role => (typeof r?.provider === "string" && typeof r.model === "string" && r.provider && r.model ? { provider: r.provider, model: r.model } : null);
/** Only these parts: whatever else comes in, such as a mode or a limit, is left out. */
export function readTemplate(x: any): Template {
  const name = line(x?.name), text = clean(x?.text), want = line(x?.want), columns = (Array.isArray(x?.columns) ? x.columns : []).map(line).filter(Boolean);
  if (!/^[\w-]{1,60}$/.test(typeof x?.id === "string" ? x.id : "")) throw new Error("This template is not valid.");
  if (!name || name.length > 60) throw new Error("Enter a name with at most 60 characters.");
  if (!text || text.length > LONGEST_JOB) throw new Error("Describe the job, with at most 4,000 characters.");
  if (want.length > 500) throw new Error("What the result should be can have at most 500 characters.");
  if (columns.length > 12 || columns.some((c: string) => c.length > 40 || c.includes("|"))) throw new Error("A table can have at most 12 columns, each with at most 40 characters and without “|”.");
  if (new Set(columns.map((c: string) => c.toLowerCase())).size !== columns.length) throw new Error("Each column needs a name of its own.");
  return { id: x.id, name, text, place: typeof x.place === "string" && (x.columns === undefined || Array.isArray(x.columns) && x.columns.every((c: unknown) => typeof c === "string")) ? x.place : DAMAGED, placeName: line(x.placeName), acts: role(x.acts), checks: role(x.checks), want, columns };
}

/** `{word}` is a field. `{{` and `}}` stand for real braces. */
const PART = /\{\{|\}\}|\{([^{}\n]{1,40})\}/g;
export const fields = (text: string): string[] => [...new Set([...text.matchAll(PART)].flatMap((m) => (m[1]?.trim() ? [m[1].trim()] : [])))];
/** What was entered goes in as it is: braces in it are not fields again. */
export function fill(text: string, values: Record<string, unknown>): string {
  return text.replace(PART, (all, name: string | undefined) => {
    if (all === "{{") return "{";
    if (all === "}}") return "}";
    const key = name!.trim(); if (!key) return all;
    const value = Object.hasOwn(values, key) ? line(values[key]) : "";
    if (!value) throw new Error(`Fill in “${key}”.`);
    return value;
  });
}

const DAY = "Today is ", WANT = "The result should be: ", TABLE = "Give the result as a table in Markdown with these columns: ", EMPTY = ". Leave a cell empty if you did not find its value.";
/** The job in words as it starts. What the result should be is part of it, so it stays with the job, also in the list of earlier ones. */
export function jobFor(t: Pick<Template, "text" | "want" | "columns">, values: Record<string, unknown>, day: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0"), text = [
    fill(t.text, values),
    `${DAY}${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.`,
    ...(t.want ? [`${WANT}${t.want}`] : []),
    ...(t.columns.length ? [`${TABLE}${t.columns.join(" | ")}${EMPTY}`] : []),
  ].join("\n");
  if (text.length > LONGEST_JOB) throw new Error(`The job would be ${text.length.toLocaleString("en")} characters long. At most 4,000 are possible. Shorten what you entered.`);
  return text;
}
const columnsIn = (job: string) => { const l = job.split("\n").find((l) => l.startsWith(TABLE) && l.endsWith(EMPTY)); return l ? l.slice(TABLE.length, -EMPTY.length).split(" | ") : []; };
/** The other way round, for a template from a job: its words with braces kept as braces. `dated`: it came from a template, so the lines `jobFor` added at its end go. Anything else is the person's own. */
export function fromJob(job: string, dated: boolean): Pick<Template, "text" | "want" | "columns"> {
  const lines = job.split("\n"); let want = "", columns: string[] = [];
  const last = () => lines.at(-1) ?? "";
  if (dated) {
    if (last().startsWith(TABLE) && last().endsWith(EMPTY)) columns = columnsIn(lines.pop()!);
    if (last().startsWith(WANT)) want = lines.pop()!.slice(WANT.length);
    if (/^Today is \d{4}-\d\d-\d\d\.$/.test(last())) lines.pop();
  }
  return { text: lines.join("\n").replace(/[{}]/g, "$&$&"), want, columns };
}

/** `\|` is a bar inside a cell. */
const cells = (l: string) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").replace(/[*_`]/g, "").trim());
const RULE = /^[\s|:-]*-[\s|:-]*$/;
/** The tables of an answer: a line of names, a line of dashes, then the rows. */
function tables(answer: string): { head: string[]; rows: string[][]; broken: boolean }[] {
  const lines = answer.trimEnd().split("\n"), out: { head: string[]; rows: string[][]; broken: boolean }[] = [], closed = (l: string) => l.trimEnd().endsWith("|");
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i]!.includes("|") || !lines[i + 1]!.includes("|") || !RULE.test(lines[i + 1]!)) continue;
    const t = { head: cells(lines[i]!), rows: [] as string[][], broken: false };
    for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) t.rows.push(cells(lines[i]!));
    // The answer ends in the middle of a row: without the bar the rows before have at their end, or before the first bar. A sentence right below a table ends like one.
    t.broken = i === lines.length ? t.rows.length > 0 && closed(lines[i - 2]!) && !closed(lines[i - 1]!) : i === lines.length - 1 && !!lines[i]!.trim() && !/[.:!?)\]]\s*$/.test(lines[i]!);
    out.push(t); i--;
  }
  return out;
}
/** What is missing in an answer to a job that asked for a table, in a sentence, or "". It looks at the form only, not at whether the values are right. */
export function missing(job: string, answer: string): string {
  const want = columnsIn(job); if (!want.length || !answer) return "";
  const cut = answer.trimEnd().endsWith(CUT) ? "The answer was cut off." : "";
  const at = (head: string[], c: string) => head.findIndex((h) => h.toLowerCase() === c.toLowerCase());
  const found = tables(answer).map((t) => ({ t, has: want.filter((c) => at(t.head, c) >= 0).length })).sort((a, b) => b.has - a.has)[0];
  if (!found) return [cut, `Missing: the table with ${want.join(", ")}.`].filter(Boolean).join(" ");
  const { head, rows } = found.t, gone = want.filter((c) => at(head, c) < 0);
  const empty = want.map((c) => { const i = at(head, c), n = i < 0 ? 0 : rows.filter((r) => /^[-–—]*$/.test(r[i] ?? "")).length; return n ? `${n} in ${c}` : ""; }).filter(Boolean);
  const long = rows.filter((r) => r.length > head.length).length;
  return [cut || (found.t.broken ? "The answer was cut off: the last row of the table is not complete." : ""), long ? `Rows with more cells than columns: ${long}.` : "", gone.length ? `Missing ${gone.length === 1 ? "column" : "columns"}: ${gone.join(", ")}.` : "", empty.length ? `Empty cells: ${empty.join(", ")}.` : "", rows.length ? "" : "The table has no rows."].filter(Boolean).join(" ");
}

/** Whether two answers to a job say the same. A table counts row by row, in any order; anything else only word for word. */
export function sameResult(job: string, before: string, after: string): boolean {
  const want = columnsIn(job), rows = (answer: string) => {
    const t = want.length ? tables(answer).find((t) => want.every((c) => t.head.some((h) => h.toLowerCase() === c.toLowerCase()))) : undefined;
    return t && JSON.stringify([t.head.map((h) => h.toLowerCase()).sort(), t.rows.map((r) => JSON.stringify(t.head.map((h, i) => [h.toLowerCase(), r[i] ?? ""]).concat(r.slice(t.head.length).map((c) => ["", c])).sort())).sort()]);
  };
  const a = rows(before), b = rows(after);
  return a !== undefined && b !== undefined ? a === b : before.trim() === after.trim();
}

/** Only the first answer is measured: a further question may ask for something else. */
export const missingIn = (job: { title: string; answer: string; steps: { text: string; kind: string }[] }) => missing(job.title, job.steps.find((s) => s.kind === "answer")?.text ?? job.answer);

/** Ready to use, with the models that are chosen at the time. They are not stored and cannot be changed, only duplicated. */
export const EXAMPLES: Pick<Template, "id" | "name" | "text" | "want" | "columns">[] = [
  { id: "example-look", name: "Look something up on a website", text: "Go to {website} and find out: {question}. Only read, do not sign up or send anything.", want: "A short answer, with the address of the page it comes from.", columns: [] },
  { id: "example-price", name: "Compare a price on several websites", text: "Look up the price of {product} on these websites: {websites}. Do not order or sign up.", want: "One row for each website.", columns: ["Website", "Price", "Delivery", "Address"] },
  { id: "example-invoices", name: "List the open invoices of a provider", text: "Go to the website of {provider}, sign in, and list the invoices that are still open. Do not pay anything.", want: "One row for each open invoice.", columns: ["Date", "Amount", "Source"] },
];
