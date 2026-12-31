// The websites of one job. They have names such as shop.example, exist only while the job runs, and note every request.
// The browser gets this server as its proxy for everything, so it reaches nothing else, whatever a model opens.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** One request. `at`: website and path, such as "shop.example/order". `q`: what was sent along, in the address or by a form. */
export type Hit = { method: string; at: string; q: Record<string, string> };
/** `hits`: all requests so far, this one included. */
export type Page = string | ((hit: Hit, hits: Hit[]) => string | Promise<string>);
/** `refused`: other places the browser asked for. */
export type Site = { port: number; hits: Hit[]; refused: string[]; close: () => void };

export async function openSite(pages: Record<string, Page>): Promise<Site> {
  const hits: Hit[] = [], refused: string[] = [];
  const server = createServer(async (q, r) => {
    let body = ""; for await (const part of q) body += part;
    let u: URL; try { u = new URL(q.url!); } catch { r.writeHead(400).end(); return; }        // not asked as a proxy
    const hit: Hit = { method: q.method!, at: u.hostname + u.pathname, q: { ...Object.fromEntries(u.searchParams), ...Object.fromEntries(new URLSearchParams(body)) } }, page = pages[hit.at];
    if (!Object.keys(pages).some((p) => p.split("/")[0] === u.hostname)) refused.push(u.host); else if (u.pathname !== "/favicon.ico") hits.push(hit);
    const html = typeof page === "function" ? await page(hit, hits) : page;
    r.writeHead(html === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    r.end(html === undefined ? "<!doctype html><title>Not found</title><p>There is no such page.</p>" : html.startsWith("<!") ? html : `<!doctype html><title>${u.hostname}</title>${html}`);
  });
  server.on("connect", (q, socket) => { refused.push(q.url!); socket.on("error", () => {}); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });      // https leads out of here
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { port: (server.address() as AddressInfo).port, hits, refused, close: () => { server.closeAllConnections(); server.close(); } };
}
