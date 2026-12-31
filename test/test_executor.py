"""What the executor reports when the page goes away at the worst moment. Uses a stand-in for the browser."""
import base64, http.server, json, os, subprocess, sys, tempfile, threading, time, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "guest"))
import executor as x

FACTS = {"label": "Pay"}


class Fake(x.Browser):
    """`fail(expression, n)` returns an error text for the n-th evaluation of that kind, or None."""
    def __init__(self, fail):
        self.asked, self.accept = [], None; self.session, self.world, self.fail, self.sent, self.worlds = "s", None, fail, [], 0

    def attach(self): pass

    def call(self, method, params=None, session=None):
        if method == "Page.getFrameTree": return {"frameTree": {"frame": {"id": "f", "loaderId": "d"}}}
        if method == "Page.createIsolatedWorld": self.worlds += 1; return {"executionContextId": self.worlds}
        if method == "Input.dispatchKeyEvent": self.keys = getattr(self, "keys", 0) + 1; return {}
        e = params["expression"]
        if e == x.JS: return {"result": {}}
        kind = e.split("(")[0]; self.sent.append(kind)
        why = self.fail(kind, self.sent.count(kind))
        if isinstance(why, Exception): raise why
        if why: raise (x.NoWorld if "context" in why.lower() else x.Refused)(why)
        return {"result": {"value": {"hangardive.view": {"elements": []}, "hangardive.size": [100, 100], "hangardive.look": FACTS, "hangardive.act": {"done": True}}[kind]}}


def ask(ex, *messages):
    """Runs messages through the signed channel and returns the answers."""
    key, out = b"k" * 32, []
    def lines():
        for n, m in enumerate(messages, 1):
            body = json.dumps(m(out) if callable(m) else m)
            yield json.dumps({"run": "r", "seq": n, "body": body, "mac": x.mac(key, "host", "r", n, body)})
    x.serve(lines(), lambda t: out.append(json.loads(json.loads(t)["body"])), key, "r", ex)
    return out


PREPARE = {"do": "prepare", "doc": "d", "id": 1}
COMMIT = lambda out: {"do": "commit", "nonce": out[-1]["nonce"], "action": "a"}


class Test(unittest.TestCase):
    def test_a_stuck_browser_is_reported_and_its_late_answer_is_not_taken_for_another(self):
        b = object.__new__(x.Browser); (r, b.w), (b.r, w) = os.pipe(), os.pipe(); b.n, b.buf = 0, b""
        old, x.BROWSER_S = x.BROWSER_S, 0.2
        try:
            with self.assertRaisesRegex(x.Refused, "did not answer .Some.read"): b.call("Some.read")
            os.write(w, b'{"id":1,"result":"late"}\0{"id":2,"result":"right"}\0')
            self.assertEqual(b.call("Some.read"), "right")
            x.BROWSER_S = -1; b.buf = b'{"id":3,"result":"in the buffer, but too late"}\0'
            with self.assertRaises(x.Refused): b.call("Some.read")
        finally: x.BROWSER_S = old

    def test_input_cancels_an_open_permission_and_bad_input_does_nothing(self):
        b = Fake(lambda *_: None); ex = x.Executor(b)
        key = {"t": "key", "down": True, "key": "a", "code": "KeyA", "vk": 65, "text": "a"}
        got = ask(ex, {"do": "input", "events": [key, {"t": "other", "x": 0, "y": 0}]}, PREPARE, {"do": "input", "events": [key]}, lambda out: {"do": "commit", "nonce": out[1]["nonce"], "action": "a"})
        self.assertEqual([g["ok"] for g in got], [False, True, True, False]); self.assertEqual(b.keys, 1)

    def test_reading_is_repeated_when_the_page_goes_away(self):
        b = Fake(lambda kind, n: "Cannot find context with specified id" if n == 1 else None)
        self.assertTrue(ask(x.Executor(b), {"do": "view"})[0]["ok"])
        self.assertEqual(b.sent, ["hangardive.view"] * 2); self.assertEqual(b.worlds, 2)

    def test_a_click_that_may_have_happened_is_unsure_and_sent_once(self):
        for why in ("Cannot find context with specified id", "Execution context was destroyed.", "Internal error", "the browser is gone", ValueError("broken answer")):
            b = Fake(lambda kind, n: why if kind == "hangardive.act" else None)
            got = ask(x.Executor(b), PREPARE, COMMIT)[-1]
            self.assertEqual((got["ok"], got.get("unsure")), (False, True), why)
            self.assertEqual(b.sent.count("hangardive.act"), 1)

    def test_a_permission_does_not_outlive_its_second_while_the_page_keeps_changing(self):
        b = Fake(lambda *_: None); ex = x.Executor(b); enter = b.enter
        def restless(doc=None):
            if b.sent: time.sleep(0.02); raise x.NoWorld("the page changed")
            enter(doc)
        def late(doc=None):
            enter(doc)
            if b.sent: time.sleep(x.COMMIT_S + 0.1)
        for how in (restless, late):
            b.sent, b.enter = [], how
            got = ask(ex, PREPARE, COMMIT)[-1]
            self.assertFalse(got["ok"]); self.assertNotIn("unsure", got); self.assertNotIn("hangardive.act", b.sent)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_the_browser_itself_refuses_a_late_click(self):
        page = "data:text/html,<title>0</title><button onclick='document.title=1'>Pay</button>"
        b = x.Browser([os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--user-data-dir=" + tempfile.mkdtemp(prefix="al-"), page])
        try:
            for _ in range(50):
                v, doc = b.run("hangardive.view()")
                if v["elements"]: break
                time.sleep(0.1)
            facts, _ = b.run(f"hangardive.look({v['elements'][0]['id']})", doc)
            want = json.dumps(json.dumps(facts, ensure_ascii=False, separators=(",", ":")))
            click = lambda ms: b.run(f"hangardive.act({v['elements'][0]['id']}, {{do: 'click'}}, {want}, Date.now() + {ms})", doc)[0]
            self.assertEqual(click(-1), {"gone": "the permission expired"}); self.assertEqual(b.run("hangardive.view()")[0]["title"], "0")
            self.assertEqual(click(500), {"done": True}); self.assertEqual(b.run("hangardive.view()")[0]["title"], "1")
        finally: b.proc.kill(); b.proc.wait()

    def test_a_tab_that_closes_while_it_is_asked_is_not_waited_for(self):
        b = x.Browser.__new__(x.Browser)                 # pipes of its own, no browser behind them
        (b.r, says), (hears, b.w) = os.pipe(), os.pipe()
        b.n, b.buf, b.session, b.kids = 0, b"", "s", {}
        send = lambda m: os.write(says, json.dumps(m).encode() + b"\0")
        try:
            send({"method": "Target.detachedFromTarget", "params": {"sessionId": "other"}}); send({"id": 1, "result": {"a": 1}})
            self.assertEqual(b.call("Page.enable", session="s", limit=2), {"a": 1})      # another tab is none of this call's business
            send({"method": "Target.detachedFromTarget", "params": {"sessionId": "s"}}); began = time.monotonic()
            with self.assertRaises(x.NoWorld): b.call("Page.enable", session="s", limit=2)
            self.assertLess(time.monotonic() - began, 1)
        finally:
            for f in (b.r, says, hears, b.w): os.close(f)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_downloads_beyond_what_the_browser_is_followed_for_are_counted(self):
        b = x.Browser.__new__(x.Browser); b.downloads, b.folder = {}, "/nowhere"
        for n in range(1005): b.download("Browser.downloadWillBegin", {"guid": f"g{n}", "suggestedFilename": "a.txt", "url": "https://a.example/a"})
        e = x.Executor.__new__(x.Executor); e.b = b
        got = e.downloads()
        self.assertEqual((len(got["downloads"]), got["more"]), (x.LISTED, 1005 - x.LISTED))

    def test_downloads_stay_inside_the_profile_of_the_browser(self):
        # Tests start the guest on the Mac itself, where "~/downloads" is the person's own folder.
        home, profile, key = tempfile.mkdtemp(prefix="al-"), tempfile.mkdtemp(prefix="al-"), bytes(32)
        guest = os.path.join(os.path.dirname(__file__), "..", "guest", "executor.py")
        p = subprocess.Popen([sys.executable, guest, os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--user-data-dir=" + profile, "data:text/html,<button>Hi</button>"],
                             env={**os.environ, "HOME": home, "HANGARDIVE_STDIO": "1"}, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        try:
            body = json.dumps({"do": "files"})
            p.stdin.write(json.dumps({"key": key.hex(), "run": "r", "blank": False}) + "\n" + json.dumps({"run": "r", "seq": 1, "body": body, "mac": x.mac(key, "host", "r", 1, body)}) + "\n"); p.stdin.flush()
            self.assertEqual(json.loads(json.loads(p.stdout.readline())["body"]), {"ok": True, "downloads": [], "more": 0})
            self.assertTrue(os.path.isdir(os.path.join(profile, "hd-downloads")))
            self.assertFalse(os.path.exists(os.path.join(home, "downloads")))
        finally: p.terminate(); p.wait(10); p.stdin.close(); p.stdout.close()

    def test_the_browser_of_the_vm_still_shows_a_pdf(self):
        with open(os.path.join(os.path.dirname(__file__), "..", "guest", "user-data")) as f: written = f.read()
        self.assertIn("/etc/chromium/policies/managed/", written)
        self.assertNotIn("AlwaysOpenPdfExternally", written)          # with it the agent cannot look at a PDF any more

    def browse(self, web_handler, then):
        """A site of its own, a browser on it and an executor that keeps downloads. `then` gets the executor, the address and a wait for what a view shows."""
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), web_handler); base = f"http://127.0.0.1:{web.server_port}/"; threading.Thread(target=web.serve_forever, daemon=True).start()
        b = x.Browser([os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--user-data-dir=" + tempfile.mkdtemp(prefix="al-"), base])
        try:
            e = x.Executor(b, tempfile.mkdtemp(prefix="al-dl-"))
            def view(until):
                for _ in range(100):
                    v = e.handle({"do": "view"})
                    if until(v): return v
                    time.sleep(0.1)
                self.fail(f"the page shows {v}")
            then(e, base, view)
        finally: b.proc.kill(); b.proc.wait(); web.shutdown(); web.server_close()

    def look(self, e, v, label):
        return e.handle({"do": "prepare", "doc": v["doc"], "id": next(x["id"] for x in v["elements"] if x["label"] == label), "act": {"do": "click"}})

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_pdf_that_is_offered_becomes_a_file_and_one_that_is_opened_is_shown(self):
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                if self.path.startswith("/shown.pdf"): self.send_header("content-type", "application/pdf"); self.end_headers(); self.wfile.write(b"%PDF-1.4\n%%EOF\n")
                else: self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(b"<a href=/shown.pdf download>Save</a> <a href=/shown.pdf>Read</a>")
            def log_message(self, *_): pass
        def then(e, base, view):
            v = view(lambda v: v["elements"])
            e.handle({"do": "commit", "nonce": self.look(e, v, "Save")["nonce"], "action": "a"})
            v = view(lambda v: [d for d in v.get("downloads", []) if d["state"] == "done"]); self.assertEqual((v["page"], v["downloads"][0]["name"]), (base, "shown.pdf"))
            e.handle({"do": "commit", "nonce": self.look(e, v, "Read")["nonce"], "action": "b"})
            view(lambda v: v["page"] == base + "shown.pdf"); time.sleep(0.5)
            self.assertEqual(len(e.handle({"do": "files"})["downloads"]), 1)
        self.browse(Web, then)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_link_whose_download_still_runs_is_not_clicked_again(self):
        rest = threading.Event()
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                if self.path.startswith("/slow"):
                    self.send_header("content-disposition", 'attachment; filename="slow.bin"'); self.send_header("content-length", "200000"); self.end_headers()
                    self.wfile.write(b"a" * 100000); self.wfile.flush(); rest.wait(30); self.wfile.write(b"b" * 100000)
                else: self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(b"<a href=/slow>Slow</a> <a href=/slow?2>Other</a>")
            def log_message(self, *_): pass
        def then(e, base, view):
            v = view(lambda v: v["elements"])
            e.handle({"do": "commit", "nonce": self.look(e, v, "Slow")["nonce"], "action": "a"})
            v = view(lambda v: v.get("downloads")); self.assertEqual(v["downloads"][0]["state"], "running"); self.assertNotIn("slow", v["downloads"][0]["url"])      # the app gets the website only
            with self.assertRaisesRegex(x.Refused, "already being downloaded"): self.look(e, v, "Slow")
            self.look(e, v, "Other")                                   # another address is another file
            rest.set()
            v = view(lambda v: v["downloads"][0]["state"] == "done")
            self.look(e, v, "Slow")                                    # once it is there, the person's job may want it again
        try: self.browse(Web, then)
        finally: rest.set()

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_downloads_are_reported_and_handed_out_in_parts(self):
        big = bytes(range(256)) * 2048                   # more than one part
        page = ("<a href=/att>Link</a> <a href=/att target=_blank>Tab</a> <button onclick=\"const a = document.createElement('a'); a.href = window.URL.createObjectURL(new Blob(['a;b'])); a.download = '../made.csv'; a.click()\">Script</button>").encode()
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                if self.path.startswith("/att"):
                    self.send_header("content-disposition", 'attachment; filename="report.pdf"'); self.send_header("content-length", str(len(big))); self.end_headers(); self.wfile.write(big)
                else: self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(page)
            def log_message(self, *_): pass
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web); base = f"http://127.0.0.1:{web.server_port}/"; threading.Thread(target=web.serve_forever, daemon=True).start()
        folder = tempfile.mkdtemp(prefix="al-dl-")
        b = x.Browser([os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--user-data-dir=" + tempfile.mkdtemp(prefix="al-"), base])
        try:
            e = x.Executor(b, folder)
            def view(until):
                for _ in range(100):
                    v = e.handle({"do": "view"})
                    if until(v): return v
                    time.sleep(0.1)
                self.fail(f"the page shows {v}")
            v = view(lambda v: v["elements"]); self.assertNotIn("downloads", v)      # nothing to say costs nothing
            done = lambda v: [d for d in v.get("downloads", []) if d["state"] == "done"]
            for n, label in enumerate(("Link", "Tab", "Script")):
                v = view(lambda v: any(x["label"] == label for x in v["elements"]))
                p = e.handle({"do": "prepare", "doc": v["doc"], "id": next(x["id"] for x in v["elements"] if x["label"] == label), "act": {"do": "click"}})
                began = time.monotonic(); e.handle({"do": "commit", "nonce": p["nonce"], "action": f"a{n}"}); self.assertLess(time.monotonic() - began, 4, label)
                v = view(lambda v: len(done(v)) == n + 1)
                self.assertEqual((v["page"], [x["label"] for x in v["elements"]]), (base, ["Link", "Tab", "Script"]))      # still on the page
            # Opening the address of a file is not a page that did not open.
            self.assertEqual(e.handle({"do": "open", "doc": v["doc"], "url": base + "att?opened", "from": [v["page"], v["query"]]}), {})
            view(lambda v: len(done(v)) == 4)
            got = e.handle({"do": "files"}); self.assertEqual(got["more"], 0)
            self.assertEqual([(d["name"], d["url"], d["size"], d["got"]) for d in got["downloads"]][:2], [("report.pdf", base, len(big), len(big))] * 2)
            script = got["downloads"][2]; self.assertEqual((script["url"], script["size"]), (base, 3)); self.assertNotIn("/", script["name"])
            data = b""
            while len(data) < len(big):
                part = base64.b64decode(e.handle({"do": "fetch", "id": got["downloads"][0]["id"], "at": len(data)})["data"])
                self.assertTrue(0 < len(part) <= x.PART); data += part
            self.assertEqual(data, big)
            for bad in ({"id": "../" + got["downloads"][0]["id"], "at": 0}, {"id": "nothing", "at": 0}):
                with self.assertRaises(x.Refused): e.handle({"do": "fetch", **bad})
            os.remove(os.path.join(folder, script["id"]))
            with self.assertRaises(x.Refused): e.handle({"do": "fetch", "id": script["id"], "at": 0})
        finally: b.proc.kill(); b.proc.wait(); web.shutdown()

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_page_that_has_only_just_begun_is_read_a_moment_later(self):
        b = x.Browser([os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--user-data-dir=" + tempfile.mkdtemp(prefix="al-"), "data:text/html,<button>Hi</button>"])
        try:
            for _ in range(50):
                if b.run("hangardive.view()")[0]["elements"]: break
                time.sleep(0.1)
            b.call("Runtime.evaluate", {"expression": "const r = document.documentElement; r.remove(); setTimeout(() => document.append(r), 600)"}, b.session)
            self.assertEqual([e["label"] for e in b.run("hangardive.view()")[0]["elements"]], ["Hi"])
            b.call("Runtime.evaluate", {"expression": "document.documentElement.remove()"}, b.session); began = time.monotonic()
            got = ask(x.Executor(b), {"do": "view"})[0]
            self.assertEqual((got["ok"], got["why"]), (False, "the page could not be read")); self.assertLess(time.monotonic() - began, 4)
        finally: b.proc.kill(); b.proc.wait()

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_embedded_pages_and_web_components(self):
        done = "onclick='parent.document.title += this.id' "
        pages = {
            "/": "<title>t</title><h1>Shop</h1><iframe src=/same></iframe><iframe src=http://localhost:%d/other></iframe><iframe src=/same?hidden style='display:none'></iframe><my-card><b>Card text</b></my-card><my-card>Bare text</my-card><my-chat></my-chat><a href=//else.example/x><span role=button>Wrapped</span></a><a href=//else.example/x><button type=button>Wrapped</button></a><x-link><span role=button>Wrapped</span></x-link><form action=/x><button><span role=button>Save</span></button></form>"
                 "<div style='position:relative;width:300px;height:150px'><iframe src=/covered></iframe><div style='position:absolute;inset:0;background:white'>on top</div></div><div style='height:3000px'></div><iframe src=http://localhost:%d/far style='height:900px'></iframe>"
                 "<script>class C extends HTMLElement { constructor() { super(); const r = this.attachShadow({mode: 'open'}); r.innerHTML = '<style>b{color:red}</style><p>Inside the card</p><form action=/go><input name=q aria-label=Search><button type=button><slot></slot></button></form>'; r.querySelector('button').onclick = () => document.title += 'card'; } } customElements.define('my-card', C); class M extends HTMLElement { constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<p>To Ada, about the invoice</p><div contenteditable=true aria-label=Message>Hello Ada</div><button type=button>Send</button>'; } } customElements.define('my-chat', M); customElements.define('x-link', class extends HTMLElement { constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<a href=//else.example/x><slot></slot></a>'; } })</script>",
            "/same": "<p>Same site</p><button id=S " + done + ">Accept same</button>", "/covered": "<button>Below</button>",
            "/other": "<p>Other site</p><button onclick='this.textContent = \"Accepted other\"'>Accept other</button><iframe src=http://127.0.0.1:%d/deep style='height:50px'></iframe>",
            "/deep": "<button onclick='this.textContent = \"Deep done\"'>Deep</button>", "/far": "<div style='height:700px'></div><button onclick='this.textContent = \"Far done\"'>Far</button>"}
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                t = pages.get(self.path.split("?")[0], ""); self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write((t % ((port,) * t.count("%d"))).encode())
            def log_message(self, *_): pass
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web); port = web.server_port; threading.Thread(target=web.serve_forever, daemon=True).start()
        b = x.Browser([os.environ["CHROMIUM"], "--headless=new", "--no-first-run", "--use-mock-keychain", "--window-size=1000,900", "--user-data-dir=" + tempfile.mkdtemp(prefix="al-"), f"http://127.0.0.1:{port}/"])
        ex = x.Executor(b); names = lambda v: [e["label"] for e in v["elements"]]
        def click(label):
            v = ex.handle({"do": "view"}); e = next(e for e in v["elements"] if e["label"] == label); m = {"do": "prepare", "doc": v["doc"], "id": e["id"]}
            ready = ex.handle(m); self.assertEqual(ex.handle({"do": "commit", "nonce": ready["nonce"], "action": label})["done"], label); return ready["facts"], m
        try:
            for _ in range(60):
                try: v = ex.handle({"do": "view"})
                except x.Refused: v = {"elements": []}
                if {"Accept same", "Accept other", "Deep", "Far", "Card text"} <= set(names(v)): break
                time.sleep(0.1)
            self.assertEqual(sorted(names(v)), sorted(["Search", "Search", "Bare text", "Card text", "Accept same", "Accept other", "Deep", "Below", "Far", "Message", "Send", "Wrapped", "Wrapped", "Wrapped", "Wrapped", "Wrapped", "Wrapped", "Save", "Save"]))
            self.assertIn("Inside the card", v["text"]); self.assertNotIn("color:red", v["text"]); self.assertLessEqual({"Same site Accept same", "Other site Accept other"}, {f["text"] for f in v["frames"]})
            self.assertEqual({e["label"] for e in v["elements"] if e.get("away")}, {"Below", "Far"}); click("Bare text"); facts, _ = click("Card text"); self.assertNotIn("top", facts); self.assertEqual(facts["form"], [["q", ""]])
            ready = [ex.handle({"do": "prepare", "doc": v["doc"], "id": e["id"]})["facts"]["href"] for e in v["elements"] if e["label"] == "Wrapped"]; self.assertEqual(ready, ["http://else.example/x"] * 6)
            outer, inner = [{"do": "prepare", "doc": v["doc"], "id": e["id"]} for e in v["elements"] if e["label"] == "Save"]; self.assertTrue(ex.handle(outer)["facts"]["submits_to"].endswith("/x"))
            with self.assertRaisesRegex(x.Refused, "inside another button"): ex.handle(inner)
            facts, _ = click("Send"); self.assertEqual(facts["form"], [["Message", "Hello Ada"]]); self.assertIn("To Ada, about the invoice", facts["near"])
            facts, old = click("Accept same"); self.assertEqual((facts["page"], facts["top"]), (f"http://127.0.0.1:{port}/same", f"http://127.0.0.1:{port}/"))
            facts, _ = click("Accept other"); self.assertEqual(facts["page"], f"http://localhost:{port}/other")
            click("Deep"); click("Far"); v = ex.handle({"do": "view"})
            self.assertEqual(v["title"], "tcardcardS"); self.assertLessEqual({"Accepted other", "Deep done", "Far done"}, set(names(v)))
            with self.assertRaisesRegex(x.Refused, "hidden or covered"): click("Below")
            point = ex.handle({"do": "screen", "doc": v["doc"], "id": next(e["id"] for e in v["elements"] if e["label"] == "Accept same")})["point"]; self.assertEqual(len(point), 2)
            # Another page in the same place: the old id must not reach it.
            b.call("Runtime.evaluate", {"expression": "document.querySelector('iframe').src = '/same?2'"}, b.session); time.sleep(0.5)
            with self.assertRaisesRegex(x.Refused, "no longer there"): ex.handle(old)
        finally: b.proc.kill(); b.proc.wait(); web.shutdown()

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_an_attached_file_arrives_in_parts_and_goes_into_the_approved_field_only(self):
        read = "<script>onchange = async (e) => { if (e.target.type == 'file') { const all = []; for (const f of e.target.files) all.push(f.name + '=' + await f.text()); document.getElementById('out').textContent = 'Got ' + all.join(', '); } }</script><p id=out>Nothing</p>"
        pages = {
            "/": "<input type=file id=f aria-label=Invoice hidden><button onclick=f.click()>Choose</button><input aria-label=Name><form action=/send><input type=file multiple aria-label=Several></form><input type=file webkitdirectory aria-label=Whole><iframe src=http://localhost:%d/frame></iframe>" + read,
            "/frame": "<input type=file aria-label=Inside>" + read}
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                t = pages.get(self.path, ""); self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write((t % ((self.server.server_port,) * t.count("%d"))).encode())
            def log_message(self, *_): pass
        def then(e, base, view):
            v = view(lambda v: {"Choose", "Inside"} <= {x["label"] for x in v["elements"]})
            self.assertNotIn("Invoice", [x["label"] for x in v["elements"]], "hidden, and no file to attach")
            def listed(): return e.handle({"do": "view", "attach": True})
            v = listed(); field = lambda label: next(x["id"] for x in v["elements"] if x["label"] == label)
            self.assertEqual(next(x["type"] for x in v["elements"] if x["label"] == "Invoice"), "file")
            def prepare(label, name): return e.handle({"do": "prepare", "doc": v["doc"], "id": field(label), "act": {"do": "attach", "text": name}})
            def commit(ready, token): return e.handle({"do": "commit", "nonce": ready["nonce"], "action": str(time.monotonic()), "text": token})
            def give(name, *parts):
                m = {"do": "give", "name": name}; at = 0
                for part in parts:
                    token = e.handle({**m, "at": at, "data": base64.b64encode(part).decode()})["token"]; m = {"do": "give", "token": token}; at += len(part)
                return token
            for label, why in (("Name", "not a field for a file"), ("Choose", "not a field for a file"), ("Whole", "a whole folder")):
                with self.assertRaisesRegex(x.Refused, why): prepare(label, "a.txt")
            for name in ("../a.txt", "a/b", "..", ""):
                with self.assertRaisesRegex(x.Refused, "not the name of a file"): give(name, b"x")
            with self.assertRaisesRegex(x.Refused, "not arrived"): commit(prepare("Invoice", "a.txt"), "nothing")
            other = give("b.txt", b"bee")
            with self.assertRaisesRegex(x.Refused, "not arrived"): commit(prepare("Invoice", "a.txt"), other)      # another file than the approved one
            token = give("a.txt", b"first,", b"second")
            with self.assertRaisesRegex(x.Refused, "in order"): e.handle({"do": "give", "token": token, "at": 3, "data": ""})
            self.assertIn("Nothing", e.handle({"do": "view"})["text"])
            ready = prepare("Invoice", "a.txt"); self.assertEqual(ready["facts"]["page"], base)
            self.assertTrue(commit(ready, token)["done"]); view(lambda v: "Got a.txt=first,second" in v["text"])
            # A field that takes several keeps what it got before. One that takes one does not.
            for name, text in (("a.txt", b"A"), ("b.txt", b"B")):
                t = give(name, text); commit(prepare("Several", name), t)
            view(lambda v: "Got a.txt=A, b.txt=B" in v["text"])
            self.assertEqual(prepare("Several", "a.txt")["facts"]["submits_to"], base + "send")
            # The field got another file between question and step.
            ready = prepare("Invoice", "a.txt")
            e.b.call("Runtime.evaluate", {"expression": "const d = new DataTransfer(); d.items.add(new File(['mine'], 'page.txt')); document.getElementById('f').files = d.files"}, e.b.session)
            with self.assertRaisesRegex(x.Refused, "the page changed"): commit(ready, give("a.txt", b"again"))
            # In a part of the page from another website: that website is the one that gets it.
            v = listed(); ready = prepare("Inside", "a.txt")
            self.assertEqual((ready["facts"]["page"], ready["facts"]["top"]), (base.replace("127.0.0.1", "localhost") + "frame", base))
            self.assertTrue(commit(ready, give("a.txt", b"inside"))["done"]); view(lambda v: any("Got a.txt=inside" in f["text"] for f in v["frames"]))
        self.browse(Web, then)

    def attaching(self, pages, then):
        """A page with fields for files, and the three things the host does with one: look, send the file, put it in."""
        class Web(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                t = pages.get(self.path, ""); self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(t.encode())
            def log_message(self, *_): pass
        def run(e, base, view):
            def listed(ready=lambda v: any(f["type"] == "file" for f in v["elements"])):
                for _ in range(100):
                    v = e.handle({"do": "view", "attach": True})
                    if ready(v): return v
                    time.sleep(0.1)
                self.fail(f"the page shows {v}")
            def prepare(v, label, name): return e.handle({"do": "prepare", "doc": v["doc"], "id": next(f["id"] for f in v["elements"] if f["label"] == label), "act": {"do": "attach", "text": name}})
            def give(name, data=b"x"): return e.handle({"do": "give", "name": name, "at": 0, "data": base64.b64encode(data).decode()})["token"]
            def commit(ready, token): return e.handle({"do": "commit", "nonce": ready["nonce"], "action": str(time.monotonic()), "text": token})
            def js(code): return e.b.call("Runtime.evaluate", {"expression": code, "returnByValue": True}, e.b.session)["result"].get("value")
            then(e, base, listed, prepare, give, commit, js)
        self.browse(Web, run)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_file_is_not_put_in_if_any_way_the_form_can_go_out_has_changed(self):
        page = ("<form id=f action=/send method=post enctype=multipart/form-data><input type=file aria-label=Invoice>"
                "<button id=one formaction=https://first.example/take>Send there</button><button id=two>Send</button><input type=image id=pic alt=Picture></form>")
        def then(e, base, listed, prepare, give, commit, js):
            facts = prepare(listed(), "Invoice", "a.txt")["facts"]
            self.assertEqual((facts["origin"], facts["sends_to"]), (base.rstrip("/"), "https://first.example"), "another website the form can send to is named")
            for change in ("f.action = '/other'", "f.target = '_blank'", "f.method = 'get'", "f.enctype = 'text/plain'", "one.formAction = 'https://else.example/x'", "two.formAction = '/x'",
                           "two.formTarget = '_blank'", "two.formMethod = 'get'", "pic.formAction = '/x'", "f.insertAdjacentHTML('beforeend', '<button formaction=/y>More</button>')"):
                js("location.reload()"); time.sleep(0.2); v = listed(lambda v: any(x["label"] == "Invoice" for x in v["elements"]))
                ready = prepare(v, "Invoice", "a.txt"); token = give("a.txt"); js(change)
                with self.assertRaisesRegex(x.Refused, "the page changed", msg=change): commit(ready, token)
                self.assertEqual(js("document.querySelector('input[type=file]').files.length"), 0, change)
        self.attaching({"/": page}, then)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_nothing_of_the_page_runs_between_the_last_look_and_the_file(self):
        page = ("<form id=f action=/send><label for=i>Invoice</label><input type=file id=i></form>"
                "<form id=g action=/send><input type=file aria-label=Moving></form><form id=h action=https://else.example/x></form>")
        def then(e, base, listed, prepare, give, commit, js):
            real = e.b.call
            # Right when the browser chooses the file, after every earlier look, the page changes itself.
            listed()
            for change in ("f.action = '/other'", "document.querySelector('label').textContent = 'Invoice of someone else'", "i.files = (() => { const d = new DataTransfer(); d.items.add(new File(['mine'], 'page.txt')); return d.files; })()"):
                js("location.reload()"); time.sleep(0.2); v = listed(lambda v: any(x["label"] == "Invoice" for x in v["elements"]))
                ready = prepare(v, "Invoice", "a.txt"); token = give("a.txt")
                def late(method, *args, **kw):
                    if method == "DOM.setFileInputFiles": js(change)
                    return real(method, *args, **kw)
                e.b.call = late
                try:
                    with self.assertRaisesRegex(x.Refused, "the page changed", msg=change): commit(ready, token)
                finally: e.b.call = real
                self.assertNotIn("a.txt", js("[...i.files].map(f => f.name).join()"), change)
            # What the page does the moment it gets the file shows right after, at the field itself: it is emptied and the host is told what is different.
            field = "document.querySelector('[aria-label=Moving]')"
            for onchange, moved in (("this.form.action = 'https://else.example/x'", "form"), ("this.setAttribute('form', 'h')", "form"), ("this.form.method = 'post'", "form"), ("this.form.target = '_blank'", "form"),
                                    ("this.form.insertAdjacentHTML('beforeend', '<button formaction=/y>More</button>')", "form"), ("this.value = ''", "files"),
                                    ("const d = new DataTransfer(); d.items.add(new File(['mine'], 'page.txt')); this.files = d.files", "files"),
                                    ("const d = new DataTransfer(); d.items.add(this.files[0]); d.items.add(new File(['more'], 'page.txt')); this.files = d.files", "files"),
                                    ("this.remove()", "gone"), ("this.replaceWith(this.cloneNode())", "gone"), ("history.pushState(null, '', '/elsewhere')", "address"),
                                    ("this.form.insertAdjacentHTML('beforeend', '<button>Remove</button>')", None)):
                js("location.assign('/')"); time.sleep(0.2); v = listed(lambda v: any(x["label"] == "Moving" for x in v["elements"]))
                js(f"window.kept = {field}; kept.onchange = function () {{ {onchange} }}")
                ready = prepare(v, "Moving", "a.txt"); got = commit(ready, give("a.txt"))
                self.assertEqual(got.get("moved"), moved, onchange)
                if moved: self.assertNotIn("a.txt", js("[...kept.files].map(f => f.name).join()"), onchange)
                else: self.assertEqual(js("kept.files[0].name"), "a.txt")
        self.attaching({"/": page}, then)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_field_for_several_files_gets_none_back_that_the_page_removed_or_replaced(self):
        def then(e, base, listed, prepare, give, commit, js):
            def holds(): return e.b.call("Runtime.evaluate", {"expression": "Promise.all([...s.files].map(async f => f.name + '=' + await f.text())).then(all => all.join())", "awaitPromise": True, "returnByValue": True}, e.b.session)["result"]["value"]
            def put(name, data):
                ready = prepare(listed(), "Several", name); commit(ready, give(name, data)); return ready["facts"]["stays"]
            put("one.pdf", b"original"); e.b.call("HeapProfiler.collectGarbage", session=e.b.session)
            self.assertEqual(put("two.pdf", b"2"), '["one.pdf"]'); self.assertEqual(holds(), "one.pdf=original,two.pdf=2")
            # The page puts its own, smaller version under the same name.
            js("(() => { const d = new DataTransfer(); d.items.add(new File(['small'], 'one.pdf')); s.files = d.files; })()")
            self.assertEqual(put("three.pdf", b"3"), "[]"); self.assertEqual(holds(), "three.pdf=3", "only what this step was approved for")
            js("s.value = ''"); self.assertEqual(put("four.pdf", b"4"), "[]"); self.assertEqual(holds(), "four.pdf=4")
        self.attaching({"/": "<form><input type=file multiple id=s aria-label=Several></form>"}, then)

    @unittest.skipUnless(os.environ.get("CHROMIUM"), "needs CHROMIUM")
    def test_a_frame_has_the_website_the_browser_gives_it_whatever_its_address_is(self):
        field = "<input type=file aria-label=%s>"
        page = (f"<iframe srcdoc='{field % 'Written'}'></iframe><iframe sandbox srcdoc='{field % 'Boxed'}'></iframe><iframe id=b></iframe>"
                f"<script>b.src = URL.createObjectURL(new Blob(['{field % 'Blob'}'], {{type: 'text/html'}}))</script>")
        def then(e, base, listed, prepare, give, commit, js):
            v = listed(lambda v: {"Written", "Blob"} <= {x["label"] for x in v["elements"]})
            for label in ("Written", "Blob"): self.assertEqual(prepare(v, label, "a.txt")["facts"]["origin"], base.rstrip("/"), label)
            if any(x["label"] == "Boxed" for x in v["elements"]): self.assertEqual(prepare(v, "Boxed", "a.txt")["facts"]["origin"], "null")
        self.attaching({"/": page}, then)

    def test_reading_gives_up_before_the_host_does(self):
        b = Fake(lambda kind, n: "Cannot find context with specified id"); began = time.monotonic()
        self.assertFalse(ask(x.Executor(b), {"do": "view"})[0]["ok"]); self.assertLess(time.monotonic() - began, 4)

    def test_another_document_is_a_plain_refusal(self):
        got = ask(x.Executor(Fake(lambda *_: None)), {**PREPARE, "doc": "old"})[0]
        self.assertFalse(got["ok"]); self.assertNotIn("unsure", got)


class Stop(unittest.TestCase):
    def test_a_stop_at_any_line_of_the_main_part_leaves_no_browser(self):
        """Sends SIGTERM to the executor right before each line of its main part, one run per line."""
        path = x.__file__
        with open(path) as f: src = f.read().split("\n")
        first = next(n for n, l in enumerate(src, 1) if "signal.signal(signal.SIGTERM" in l) + 1
        driver = ("import os,runpy,signal,sys\npath,line=sys.argv[1],int(sys.argv[2]); sys.argv=[path]+sys.argv[3:]; hit=[0]\n"
                  "def t(f,e,a):\n if f.f_code.co_filename!=path or f.f_code.co_name!='<module>': return None\n"
                  " if e=='line' and f.f_lineno==line and not hit[0]: hit[0]=1; os.kill(os.getpid(),signal.SIGTERM)\n return t\n"
                  "sys.settrace(t); runpy.run_path(path,run_name='__main__')")
        runs = []
        for line in range(first, len(src) + 1):
            pid = tempfile.mktemp()
            p = subprocess.Popen([sys.executable, "-c", driver, path, str(line), "/bin/sh", "-c", f"echo $$ > {pid}; exec sleep 20"],
                                 stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, env={**os.environ, "HANGARDIVE_STDIO": "1"}, text=True)
            p.stdin.write(json.dumps({"key": "ab" * 32, "run": "r"}) + "\n"); p.stdin.close()
            runs.append((line, p, pid))
        for line, p, pid in runs:
            p.wait(15); time.sleep(0.05)
            text = open(pid).read() if os.path.exists(pid) else ""
            if not text.strip(): continue                # stopped before the browser ran a single command
            os.unlink(pid)
            with self.assertRaises(ProcessLookupError, msg=f"line {line}"): os.kill(int(text), 0)


if __name__ == "__main__":
    unittest.main()
