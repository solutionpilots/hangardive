// A stand-in for src/platform/machine-mac.ts, for the tests: the same `startMachine`, no virtual machine behind it.
// What is typed into it is written to the end of its disk, so that a test can see which disk a job worked on.
import { appendFileSync } from "node:fs";
import type { HostInput, Machine, MachineOptions } from "../src/core/machine.ts";

const JPEG = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAxAP/bAEMACAwMDgwOEBAQEBAQExITFBQUExMTExQUFBUVFRkZGRUVFRQUFRUYGBkZGxwbGhoZGhwcHh4eJCQiIioqKzMzPv/EAF4AAQEBAQAAAAAAAAAAAAAAAAAGBwgBAQEBAQAAAAAAAAAAAAAAAAAEBQMQAQADAQAAAAAAAAAAAAAAAAAWZOOjEQEAAgICAwEAAAAAAAAAAAAAE2ECUbEDgRFBAf/AABEIAFAAgAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AJMBqMwAAAAAAAAAAAAAAAAbqwp08m7fnlV0/fCWFSJlKWFSAlhUgJYVIDmEBpMwAAAAdPOYXTybu+eVXT98ACVSAAAAAA5hAabMAAAAHTzmFp8wp98XDsx/cvXp368vzH37aeMwmFPviTCn3xcI8tcO8mO+WnjMJhT74kwp98SPLXBJjvlp4zCYU++JMKffEjy1wSY75aeMwmFPviTCn3xI8tcEmO+WYALkIAAJAcZKd47V4kAkojtXiQCSiO1eJAJKI7V4kAkojtXiQCSiO1eJAJKI7V4kAkojt//Z", "base64");

export type Fake = Machine & { o: MachineOptions; events: HostInput[]; asked: string[]; finish: (why: string) => void };
/** Every machine started so far, the newest last. In the app a test reaches them as `globalThis.fakeMachines`. */
export const machines: Fake[] = ((globalThis as any).fakeMachines ??= []);

export function startMachine(_place: unknown, o: MachineOptions): Machine {
  let end!: (why: string) => void, over = false, seq = 0;
  const gone = new Promise<string>((ok) => (end = ok)), asked: string[] = [], events: HostInput[] = [];
  const finish = (why: string) => { if (!over) { over = true; end(why); } };
  const alive = () => { if (over) throw new Error("the machine has ended"); };
  const fake: Fake = {
    o, events, asked, finish, gone,
    async frame(w) { alive(); if (w?.after === seq) await new Promise((r) => setTimeout(r, w.waitMs ?? 0)); else seq++; return { jpeg: JPEG, seq, width: o.width, height: o.height }; },
    async input(list) { alive(); events.push(...list); for (const e of list) if (e.t === "text") appendFileSync(o.disk, e.text); },
    async release() { asked.push("release"); },
    async show(on) { asked.push(`show ${on}`); },
    // A guest takes a moment to shut down. "deaf" in the name: one that does not react.
    async shutdown() { alive(); asked.push("shutdown"); if (!o.title?.includes("deaf")) setTimeout(() => finish("shutdown"), 20); },
    end() { asked.push("end"); finish("ended by the app"); },
  };
  machines.push(fake);
  return fake;
}
