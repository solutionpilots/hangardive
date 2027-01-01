// Job templates: a job with fields to fill in, the place and the two models it runs with, and what its result should be.
// Nothing about approvals, passwords or limits is ever part of one. Nothing in here knows Electron or the operating system.
import type { Role } from "./models.ts";
import type { Mode } from "./rules.ts";
import { joined, part, tr } from "../text/index.ts";

/** `place`: "" the browser with "Default", "space:…" another workspace, else a saved machine; `placeName` for when it is gone. `columns`: of the table the result should be, else none. */
export type Template = { id: string; name: string; text: string; place: string; placeName: string; acts: Role; checks: Role; want: string; columns: string[] };
/** How much a job asks, as the person saw it before Start. */
export type Asks = { mode: Mode; newSites: boolean };
/** A job from a template: the template as it was at Start, what was filled in, and how much it asks. `day`: only if the date is not that of the start. `schedule`: the one that started it, nobody may be there then. */
export type From = { t: Template; values: Record<string, unknown>; asks: Asks; added: string; day?: Date; schedule?: string; run?: number };
export const MOST = 100, LONGEST_JOB = 4000;
/** A place that cannot be read. It never counts as the browser. */
export const DAMAGED = "?";
export const damaged = (t: Template) => (t.place === DAMAGED ? tr("template.damaged") : "");
/** The last line of an answer that was too long. */
export const CUT = tr("template.cutHere");

const clean = (x: unknown) => (typeof x === "string" ? x : "").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "").trim();
const line = (x: unknown) => clean(x).replace(/\s+/g, " ");
const role = (r: any): Role => (typeof r?.provider === "string" && typeof r.model === "string" && r.provider && r.model ? { provider: r.provider, model: r.model } : null);
/** Only these parts: whatever else comes in, such as a mode or a limit, is left out. */
export function readTemplate(x: any): Template {
  const name = line(x?.name), text = clean(x?.text), want = line(x?.want), columns = (Array.isArray(x?.columns) ? x.columns : []).map(line).filter(Boolean);
  if (!/^[\w-]{1,60}$/.test(typeof x?.id === "string" ? x.id : "")) throw new Error(tr("template.notValid"));
  if (!name || name.length > 60) throw new Error(tr("template.name"));
  if (!text || text.length > LONGEST_JOB) throw new Error(tr("template.job"));
  if (want.length > 500) throw new Error(tr("template.result"));
  if (columns.length > 12 || columns.some((c: string) => c.length > 40 || c.includes("|"))) throw new Error(tr("template.table"));
  if (new Set(columns.map((c: string) => c.toLowerCase())).size !== columns.length) throw new Error(tr("template.columnName"));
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
    if (!value) throw new Error(tr("template.fillIn", { key }));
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
  if (text.length > LONGEST_JOB) throw new Error(tr("template.tooLong", { n: { count: text.length } }));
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
  const cut = answer.trimEnd().endsWith(CUT) ? tr("template.cut") : "";
  const at = (head: string[], c: string) => head.findIndex((h) => h.toLowerCase() === c.toLowerCase());
  const found = tables(answer).map((t) => ({ t, has: want.filter((c) => at(t.head, c) >= 0).length })).sort((a, b) => b.has - a.has)[0];
  if (!found) return joined([cut, tr("template.missingTable", { columns: want.join(", ") })].filter(Boolean));
  const { head, rows } = found.t, gone = want.filter((c) => at(head, c) < 0);
  const empty = want.map((c) => { const i = at(head, c), n = i < 0 ? 0 : rows.filter((r) => /^[-–—]*$/.test(r[i] ?? "")).length; return n ? tr("template.emptyIn", { n, column: c }) : ""; }).filter(Boolean);
  const long = rows.filter((r) => r.length > head.length).length;
  return joined([cut || (found.t.broken ? tr("template.lastRow") : ""), long ? tr("template.longRows", { long }) : "", gone.length ? tr("template.missingColumns", { n: gone.length, columns: gone.join(", ") }) : "", empty.length ? tr("template.emptyCells", { empty: { join: empty.map(part), by: ", " } }) : "", rows.length ? "" : tr("template.noRows")].filter(Boolean));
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
  { id: "example-look", name: tr("template.lookName"), text: tr("template.lookText", { website: part(tr("template.varWebsite")), question: part(tr("template.varQuestion")) }), want: tr("template.lookWant"), columns: [] },
  { id: "example-price", name: tr("template.priceName"), text: tr("template.priceText", { product: part(tr("template.varProduct")), websites: part(tr("template.varWebsites")) }), want: tr("template.priceWant"), columns: [tr("template.columnWebsite"), tr("template.columnPrice"), tr("template.columnDelivery"), tr("template.columnAddress")] },
  { id: "example-invoices", name: tr("template.invoicesName"), text: tr("template.invoicesText", { provider: part(tr("template.varProvider")) }), want: tr("template.invoicesWant"), columns: [tr("template.columnDate"), tr("template.columnAmount"), tr("template.columnSource")] },
];
