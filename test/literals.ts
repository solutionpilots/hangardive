// The string and template literals of a file of code, with their places. Enough of the language for this app's own files.
export type Literal = { start: number; end: number; line: number; text: string };

export function literals(src: string): Literal[] {
  const all: Literal[] = []; let i = 0, line = 1;
  const regexAhead = (before: string) => !/[\w$)\]]\s*$/.test(before) || /(^|[^\w.$])(return|typeof|case|of|in|void|else)\s*$/.test(before);
  const skipRegex = () => { i++; let set = false; while (i < src.length && src[i] !== "\n" && (set || src[i] !== "/")) { if (src[i] === "\\") i++; else if (src[i] === "[") set = true; else if (src[i] === "]") set = false; i++; } i++; };
  const skipComment = () => {
    if (src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; return true; }
    if (src[i + 1] !== "*") return false;
    while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") line++; i++; }
    i += 2; return true;
  };
  /** Code up to the end, or up to the brace that closes `${`. */
  const code = (inner: boolean) => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i]!;
      if (c === "\n") { line++; i++; continue; }
      if (c === "/") { if (skipComment()) continue; if (regexAhead(src.slice(Math.max(0, i - 30), i))) skipRegex(); else i++; continue; }
      if (c === '"' || c === "'" || c === "`") { literal(); continue; }
      if (c === "{") depth++;
      if (c === "}") { if (inner && !depth) return; depth--; }
      i++;
    }
  };
  const literal = () => {
    const q = src[i]!, lit = { start: i, end: 0, line, text: "" }; all.push(lit); i++;
    while (i < src.length) {
      const c = src[i]!;
      if (c === "\\") { lit.text += c + src[i + 1]; i += 2; continue; }
      if (q === "`" && c === "$" && src[i + 1] === "{") { const from = i; i += 2; code(true); i++; lit.text += src.slice(from, i); continue; }
      if (c === q) { i++; break; }
      if (c === "\n") line++;
      lit.text += c; i++;
    }
    lit.end = i;
  };
  code(false);
  return all.sort((a, b) => a.start - b.start);
}
