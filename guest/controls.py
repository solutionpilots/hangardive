#!/usr/bin/python3
"""Tells the app on the Mac which controls are on the screen of the ready desktop, and which one has the keyboard.

It asks the accessibility interface (AT-SPI) of the programs and answers over a socket. It only reads: it presses nothing, and it never asks for the text in a field.
One line per question, "7 look" or "7 keyboard 320 200", one line per answer, "7 {...}". The app believes none of it: see src/core/controls.ts.
"""
import json
import os
import socket
import struct
import time

PORT = 5003
LOOK, KEYBOARD = 0.4, 0.25        # seconds an answer may take. After that it says what it has
MOST, CHILDREN = 1500, 400        # controls that are looked at, and children of one of them. A sheet has millions
A, P = "org.a11y.atspi.", "org.freedesktop.DBus.Properties"
ROOT, NONE = "/org/a11y/atspi/accessible/root", "/org/a11y/atspi/null"
STATES = {1: "active", 4: "checked", 7: "editable", 8: "enabled", 10: "expanded", 12: "focused", 20: "pressed", 23: "selected", 25: "showing"}
SKIP = {"xfwm4", "xfsettingsd", "xfce4-session"}        # the window manager has an invisible window that says it is the active one
# What a person can use. Everything else, such as a label or a frame around others, is left out.
KINDS = {"push button": "button", "button": "button", "toggle button": "toggle button", "push button menu": "button", "check box": "check box", "radio button": "radio button", "switch": "switch",
         "combo box": "combo box", "entry": "entry", "text": "entry", "password text": "password", "spin button": "entry", "slider": "slider", "page tab": "tab", "link": "link",
         "menu": "menu", "menu item": "menu item", "check menu item": "menu item", "radio menu item": "menu item", "list item": "list item", "tree item": "list item", "icon": "icon"}
MENUS = {"menu", "menu item", "check menu item", "radio menu item"}
UNNAMED = {"paragraph", "password text"}        # what is written in it could be given as its name
PAPER = {"document text", "document spreadsheet", "document presentation", "table", "tree table"}


class Late(Exception):
    """The time for this answer is over."""


# D-Bus, as far as it is needed here. Python's own library has none.
ALIGN = {"y": 1, "b": 4, "n": 2, "q": 2, "i": 4, "u": 4, "x": 8, "t": 8, "d": 8, "s": 4, "o": 4, "g": 1, "a": 4, "(": 8, "{": 8, "v": 1, "h": 4}
PLAIN = {"y": "B", "b": "I", "n": "h", "q": "H", "i": "i", "u": "I", "x": "q", "t": "Q", "d": "d", "h": "I"}


def split(sig):
    """The single types of a signature."""
    out, i = [], 0
    while i < len(sig):
        j = i
        while sig[j] == "a":
            j += 1
        if sig[j] in "({":
            deep = 0
            while True:
                deep += (sig[j] in "({") - (sig[j] in ")}")
                if not deep:
                    break
                j += 1
        out.append(sig[i:j + 1])
        i = j + 1
    return out


def put(b, sig, values):
    for s, v in zip(split(sig), values):
        c = s[0]
        b += bytes(-len(b) % ALIGN[c])
        if c in PLAIN:
            b += struct.pack("<" + PLAIN[c], v)
        elif c in "so":
            e = v.encode()
            b += struct.pack("<I", len(e)) + e + b"\0"
        elif c == "g":
            b += bytes([len(v)]) + v.encode() + b"\0"
        elif c == "v":
            put(b, "g", [v[0]])
            put(b, v[0], [v[1]])
        elif c == "a":
            at = len(b)
            b += bytes(4)
            b += bytes(-len(b) % ALIGN[s[1]])
            start = len(b)
            for x in v:
                put(b, s[1:], [x])
            struct.pack_into("<I", b, at, len(b) - start)
        else:
            put(b, s[1:-1], v)


def get(b, o, sig):
    out = []
    for s in split(sig):
        c = s[0]
        o += -o % ALIGN[c]
        if c in PLAIN:
            out.append(struct.unpack_from("<" + PLAIN[c], b, o)[0])
            o += struct.calcsize(PLAIN[c])
        elif c in "so":
            n = struct.unpack_from("<I", b, o)[0]
            out.append(b[o + 4:o + 4 + n].decode("utf8", "replace"))
            o += 5 + n
        elif c == "g":
            n = b[o]
            out.append(b[o + 1:o + 1 + n].decode())
            o += 2 + n
        elif c == "v":
            (inner,), o = get(b, o, "g")
            (x,), o = get(b, o, inner)
            out.append(x)
        elif c == "a":
            n = struct.unpack_from("<I", b, o)[0]
            o += 4
            o += -o % ALIGN[s[1]]
            end, items = o + n, []
            while o < end:
                (x,), o = get(b, o, s[1:])
                items.append(x)
            out.append(items)
        else:
            x, o = get(b, o, s[1:-1])
            out.append(tuple(x))
    return out, o


class Bus:
    """One connection. `many` has up to 200 questions on their way at once: one after the other takes three to five times as long."""

    def __init__(self, address):
        kv = dict(x.split("=", 1) for x in address.split(";")[0].split(":", 1)[1].split(","))
        self.s = socket.socket(socket.AF_UNIX)
        self.s.settimeout(5)
        self.s.connect(kv["path"] if "path" in kv else "\0" + kv["abstract"])
        self.s.sendall(b"\0AUTH EXTERNAL " + str(os.getuid()).encode().hex().encode() + b"\r\n")
        if not self.s.recv(999).startswith(b"OK"):
            raise OSError("refused")
        self.s.sendall(b"BEGIN\r\n")
        self.n, self.buf = 0, bytearray()
        self.until = time.monotonic() + 5
        self.one("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "Hello")

    def call(self, dest, path, iface, member, sig="", args=()):
        self.n += 1
        body = bytearray()
        put(body, sig, args)
        head = [(1, ("o", path)), (2, ("s", iface)), (3, ("s", member)), (6, ("s", dest))] + ([(8, ("g", sig))] if sig else [])
        b = bytearray(b"l\1\2\1") + struct.pack("<II", len(body), self.n)        # 2: starts no program that does not run
        put(b, "a(yv)", [head])
        b += bytes(-len(b) % 8)
        return self.n, bytes(b + body)

    def message(self):
        while True:
            b = self.buf
            if len(b) >= 16:
                body, _, fields = struct.unpack_from("<III", b, 4)
                head = 16 + fields + -fields % 8
                if len(b) >= head + body:
                    m = bytes(b[:head + body])
                    del b[:head + body]
                    h = dict(get(m, 12, "a(yv)")[0][0])
                    return m[1], h, get(m[head:], 0, h[8])[0] if 8 in h else []
            left = self.until - time.monotonic()
            if left <= 0:
                raise Late
            self.s.settimeout(left)
            try:
                d = self.s.recv(1 << 20)
            except TimeoutError:
                raise Late from None
            if not d:
                raise EOFError
            self.buf += d

    def many(self, calls):
        """The answers in the order of the questions, None for an error."""
        out, wait, i = [None] * len(calls), {}, 0
        while i < len(calls) or wait:
            d = b""
            while i < len(calls) and len(wait) < 200:
                n, x = self.call(*calls[i])
                wait[n] = i
                d += x
                i += 1
            if d:
                self.s.settimeout(5)
                self.s.sendall(d)
            kind, h, body = self.message()
            k = wait.pop(h.get(5), None) if kind in (2, 3) else None        # also the late answer to an earlier question comes by here
            if k is not None and kind == 2:
                out[k] = body
        return out

    def one(self, *call):
        return self.many([call])[0]


class Node:
    """A control, with what is known of it so far."""
    __slots__ = ("ref", "up", "app", "role", "states", "kids", "box", "name", "shift")

    def __init__(self, ref, up, app):
        self.ref, self.up, self.app = ref, up, app
        self.role, self.states, self.kids, self.box, self.name, self.shift = "", frozenset(), 0, None, "", up.shift if up else 0

    def line(self):
        """Itself and everything around it."""
        x = self
        while x:
            yield x
            x = x.up


def named(x):
    return (*x.ref, P, "Get", "ss", [A + "Accessible", "Name"])


def extents(x, by=0):
    return (*x.ref, A + "Component", "GetExtents", "u", [by])


class Screen:
    def __init__(self, bus):
        self.bus, self.names, self.last, self.more = bus, {}, None, False

    def states(self, nodes):
        for x, r in zip(nodes, self.bus.many([(*x.ref, A + "Accessible", "GetState") for x in nodes])):
            bits = r[0][0] if r and r[0] else 0
            x.states = frozenset(s for i, s in STATES.items() if bits >> i & 1)

    def children(self, nodes):
        r = self.bus.many([(*x.ref, A + "Accessible", "GetChildren") for x in nodes])
        return [Node(tuple(c), x, x.app) for x, k in zip(nodes, r) for c in (k[0] if k else []) if c[1] != NONE]

    def tops(self):
        """The window that has the keyboard, and menus that hang over it."""
        apps = [tuple(c) for c in (self.bus.one(A + "Registry", ROOT, A + "Accessible", "GetChildren") or [[]])[0]]
        new = [a for a in apps if a not in self.names]
        for a, n in zip(new, self.bus.many([(*a, P, "Get", "ss", [A + "Accessible", "Name"]) for a in new])):
            if n and n[0]:
                self.names[a] = n[0]
        self.names = {a: n for a, n in self.names.items() if a in apps}
        tops = self.children([Node(a, None, self.names.get(a, "")) for a in apps if self.names.get(a) not in SKIP])
        for x in tops:
            x.up = None
        self.states(tops)
        tops = [x for x in tops if "showing" in x.states]
        for x, r in zip(tops, self.bus.many([(*x.ref, A + "Accessible", "GetRoleName") for x in tops])):
            x.role = r[0] if r else ""
        return [x for x in tops if "active" in x.states or x.role == "window"]

    def walk(self, tops, until):
        """Everything that shows, from the outside in. Yields it level by level."""
        level, seen, self.more = tops, 0, False
        while level and seen < MOST:
            level = level[:MOST - seen]
            seen += len(level)
            r = self.bus.many([c for x in level for c in ((*x.ref, A + "Accessible", "GetRoleName"), (*x.ref, P, "Get", "ss", [A + "Accessible", "ChildCount"]))])
            for i, x in enumerate(level):
                role, kids = r[2 * i], r[2 * i + 1]
                x.role, x.kids = role[0] if role else "", kids[0] if kids else 0
            self.straighten(level)
            yield level
            self.more = self.more or seen >= MOST or any(x.kids > CHILDREN for x in level)
            # A menu that is not open still names its entries.
            level = self.children([x for x in level if 0 < x.kids <= CHILDREN and not (x.up and (x.up.role == "menu bar" and not x.states & {"selected", "expanded", "focused"} or x.up.role == "root pane" and x.role == "menu bar"))])
            self.states(level)
            level = [x for x in level if "showing" in x.states]
            if time.monotonic() > until:
                raise Late

    def straighten(self, level):
        """After a window opened or changed its size, LibreOffice says places of what it draws itself as if the window had no title bar, until the pointer moves over it.
        The place inside the window is right all the time, and that of the window, too. Its second menu bar, right in this part, is one nobody sees."""
        panes = [x for x in level if x.role == "root pane" and x.app == "soffice"]
        for x in panes:
            top = list(x.line())[-1]
            r = self.bus.many([extents(top), extents(x), extents(x, 1)])
            if all(r):
                x.shift = r[0][0][1] + r[2][0][1] - r[1][0][1]

    def places(self, nodes):
        for x, r in zip(nodes, self.bus.many([extents(x) for x in nodes])):
            x.box = tuple(r[0]) if r else None
        # Inside such a part there are also ordinary controls, whose places are right.
        off = [x for x in nodes if x.shift and x.box]
        for x, r in zip(off, self.bus.many([extents(x, 1) for x in off])):
            root = next(y for y in x.line() if y.role == "root pane")
            if root.box is None:
                a, b = self.bus.many([extents(root), extents(root, 1)])
                root.box = (a[0][1] - b[0][1],) if a and b else ()
            if r and root.box and x.box[1] - r[0][1] == root.box[0]:
                x.box = (x.box[0], x.box[1] + x.shift, *x.box[2:])

    def named(self, nodes):
        for x, r in zip(nodes, self.bus.many([named(x) for x in nodes])):
            x.name = r[0] if r and isinstance(r[0], str) else ""

    def keyboard(self, found):
        """Where the keyboard goes. An open menu comes first: behind it a cell or a field still says it has the keyboard. Else the innermost."""
        menus = [x for x in found if x.role in MENUS and ("selected" in x.states or x.role == "menu" and "focused" in x.states)]
        if menus:                 # the entries of a closed list on a web page have no place
            self.places(menus)
            menus = [x for x in menus if x.box and x.box[2] > 1]
        plain = [x for x in found if "focused" in x.states and "active" in list(x.line())[-1].states]
        return (menus or plain or [None])[-1]

    def tell(self, x):
        box = x.box if x.box and len(x.box) == 4 else (0, 0, 0, 0)
        return [KINDS.get(x.role, x.role), x.name[:200], *box, [s for s in ("checked", "pressed", "selected", "expanded") if s in x.states] + ([] if "enabled" in x.states else ["disabled"])]

    def look(self):
        end = self.bus.until = time.monotonic() + LOOK
        found, late, tops = [], False, []
        try:
            tops = self.tops()
            for level in self.walk(tops, end - LOOK / 4):
                found += level
        except Late:
            late = True
        self.bus.until = end + LOOK / 4
        focus = self.keyboard(found)
        use = [x for x in found if x.role in KINDS]
        top = next((x for x in tops if "active" in x.states), None)
        self.places(use + ([focus] if focus and focus not in use else []))
        self.named([x for x in {*use, focus, top} if x and x.role not in UNNAMED])
        self.last = focus
        shown = [x for x in use if x.box and x.box[2] > 1 and x.box[3] > 1]
        return {"window": top.name[:200] if top else "", "focus": self.tell(focus) if focus else None, "controls": [self.tell(x) for x in shown], "more": late or self.more}

    def where(self, at):
        """The control that has the keyboard, and the one to write in at a place. `same`: both belong together, such as two paragraphs of a letter."""
        end = self.bus.until = time.monotonic() + KEYBOARD
        x = self.last
        if x:                     # mostly it is where it was, and then nothing else has to be looked at
            top = list(x.line())[-1]
            self.states([x, top] if x is not top else [x])
            role = self.bus.one(*x.ref, A + "Accessible", "GetRoleName")      # a field can begin to hide what is in it
            x.role = role[0] if role else ""
            x.name = "" if x.role in UNNAMED else x.name
            if {"focused", "showing"} <= x.states and "active" in top.states and x.role not in MENUS:
                self.places([x])
                if x.box and len(x.box) == 4 and (not at or far(x.box, at) <= 20):
                    return {"focus": self.tell(x), "at": None, "same": True}
        found = []
        for level in self.walk(self.tops(), end):
            found += level
        self.last = focus = self.keyboard(found)
        if not focus:
            return {"focus": None, "at": None, "same": False}
        fields = [x for x in found if "editable" in x.states] if at else []
        self.places([*fields, *([] if focus in fields else [focus])])
        here = [x for x in fields if x.box and len(x.box) == 4 and far(x.box, at) <= 0]
        field = here[-1] if here else None
        self.named([x for x in {focus, field} if x and x.role not in UNNAMED])
        return {"focus": self.tell(focus), "at": self.tell(field) if field else None, "same": bool(field) and self.together(focus, field)}

    @staticmethod
    def together(a, b):
        one, two = list(a.line()), list(b.line())
        if a in two or b in one:
            return True
        # The outermost that can be written in, or the document around it. A web page is neither.
        paper = [next((x for x in reversed(line) if x.role in PAPER or "editable" in x.states), None) for line in (one, two)]
        return paper[0] is not None and paper[0] is paper[1]


def far(box, at):
    """How far a place is from a box, 0 inside."""
    x, y, w, h = box
    return max(x - at[0], at[0] - x - w, y - at[1], at[1] - y - h, 0)


def connect():
    """The bus of the programs. Firefox reports nothing until somebody says that it is wanted."""
    session = Bus(os.environ["DBUS_SESSION_BUS_ADDRESS"])
    session.one("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "StartServiceByName", "su", ["org.a11y.Bus", 0])
    session.until = time.monotonic() + 5
    address = session.one("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress")
    session.one("org.a11y.Bus", "/org/a11y/bus", P, "Set", "ssv", ["org.a11y.Status", "IsEnabled", ("b", True)])
    if not address:
        raise OSError("no accessibility bus")
    return Screen(Bus(address[0]))


def answer(screen, line):
    n, what, *at = line.split()
    try:
        r = screen.look() if what == "look" else screen.where([int(v) for v in at[:2]] if len(at) > 1 else None) if what == "keyboard" else {}
    except Late:
        r = {"late": True}
    return f"{int(n)} {json.dumps(r, ensure_ascii=True, separators=(',', ':'))}\n".encode()


def main():
    # Only a machine whose controls the app wants to know has this socket.
    for _ in range(20):
        try:
            host = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)
            host.connect((2, PORT))
            break
        except OSError:
            time.sleep(0.5)
    else:
        return
    screen = connect()
    with host, host.makefile("rb") as lines:
        for line in lines:
            try:
                host.sendall(answer(screen, line.decode()))
            except (EOFError, ConnectionError, OSError):        # the bus is gone, or the app
                screen = connect()


if __name__ == "__main__":
    main()
