import assert from "node:assert/strict";
import { test } from "node:test";
import { freeName, readCsv, readExport } from "../src/core/passwords.ts";

const HEAD = "Title,URL,Username,Password,Notes,OTPAuth\r\n";
test("the file of the Passwords app: quotes, line breaks and commas stay in their field", () => {
  assert.deepEqual(readCsv('a,"b,""c""\nd",\r\n\r\ne,,f'), [["a", 'b,"c"\nd', ""], ["e", "", "f"]]);
  const { entries, left, codes } = readExport(`\uFEFF${HEAD}Shop (bob),https://shop.example/login?a=1,bob,"p,""w ",some note,otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ\r\nWifi,,u,p,,\r\nOld,http://old.example,u,p,,\r\nEmpty,https://e.example,,,,\r\nBad code,https://b.example,u,p,,otpauth://totp/x?secret=1\r\n,https://n.example,u,,,`);
  assert.equal(left, 3); assert.equal(codes, 1); assert.deepEqual(entries.map((e) => [e.name, e.site, e.user, e.password, !!e.code]), [["Shop (bob)", "https://shop.example", "bob", 'p,"w ', true], ["Bad code", "https://b.example", "u", "p", false], ["n.example", "https://n.example", "u", "", false]]);
});
test("a file of Chrome works, another file is refused, a cut one too", () => {
  assert.equal(readExport("name,url,username,password,note\na,https://a.example,u,p,").entries[0].name, "a");
  assert.throws(() => readExport("date,amount\n1,2"), /not a file with exported passwords/); assert.throws(() => readExport(""), /not a file/); assert.throws(() => readExport(`${HEAD}a,"https://a`), /not complete/); assert.throws(() => readExport(`${HEAD}a,"https://a.example"x,u,p,,`), /damaged/); assert.equal(readExport(`${HEAD}my p4ss,https://a.example,u,p4ss,,`).entries[0].name, "a.example"); assert.equal(readExport(`${HEAD}My ｐ４\u200Bｓｓ,https://a.example,u,p4ss,,`).entries[0].name, "a.example"); assert.equal(readExport(`${HEAD}My p4\u200Bss,https://a.example,u,p4 ss,,`).entries[0].name, "a.example");
});
test("a name that exists gets a number", () => { assert.equal(freeName("a", ["b"]), "a"); assert.equal(freeName("a", ["a", "a 2"]), "a 3"); });
