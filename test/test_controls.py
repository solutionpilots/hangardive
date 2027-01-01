"""The reader for controls in the ready desktop, with a made-up bus in place of the programs."""
import importlib.util
import json
import pathlib
import unittest

PATH = pathlib.Path(__file__).parent.parent / "guest" / "controls.py"
spec = importlib.util.spec_from_file_location("controls", PATH)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
BIT = {s: i for i, s in c.STATES.items()}


class Bus:
    """Programs as nested tuples: role, name, states, box on the screen, children. `inside`: how far down the window's own places begin."""
    def __init__(self, **apps):
        self.nodes, self.asked, self.until = {}, [], None
        self.apps = [self.add(app, ("application", app, "showing", (0, 0, 0, 0), tops)) for app, tops in apps.items()]

    def add(self, app, x, path=None):
        role, name, states, box, kids, *inside = x
        me = (app, path or c.ROOT)
        self.nodes[me] = dict(role=role, name=name, states=states.split(), box=box, inside=inside[0] if inside else box[1])
        self.nodes[me]["kids"] = [self.add(app, k, f"{me[1]}/{i}") for i, k in enumerate(kids)]
        return me

    def many(self, calls):
        return [self.answer(*x) for x in calls]

    def one(self, *call):
        return self.answer(*call)

    def answer(self, dest, path, iface, member, sig="", args=()):
        self.asked.append((dest, path, member, *args))
        if dest == c.A + "Registry":
            return [self.apps]
        x = self.nodes[(dest, path)]
        if member == "GetState":
            bits = sum(1 << BIT[s] for s in x["states"] if s in BIT)
            return [[bits & 0xffffffff, bits >> 32]]
        if member == "GetChildren":
            return [x["kids"]]
        if member == "GetRoleName":
            return [x["role"]]
        if member == "GetExtents":
            left, top, w, h = x["box"]
            return [(left, x["inside"] if args[0] else top, w, h)]
        return [{"Name": x["name"], "ChildCount": len(x["kids"])}[args[1]]]


ON = "showing enabled"


def ask(bus, line="1 look"):
    n, _, rest = c.answer(c.Screen(bus), line).decode().partition(" ")
    assert n == line.split()[0] and rest.endswith("\n")
    return json.loads(rest)


def window(*kids, states=ON + " active", role="frame", box=(0, 0, 800, 600), name="Window"):
    return (role, name, states, box, kids)


class Reader(unittest.TestCase):
    def test_what_is_told(self):
        bus = Bus(app=[window(("push button", "Send", ON, (10, 10, 50, 20), []), ("check box", "All", "showing checked", (10, 40, 50, 20), []), ("label", "A word", ON, (1, 1, 9, 9), []),
                              ("entry", "City", ON + " focused editable", (10, 70, 90, 20), []), ("push button", "Hidden", "enabled", (1, 1, 9, 9), []), ("list item", "of a closed list", ON, (-1, -1, -1, -1), []))])
        r = ask(bus, "7 look")
        self.assertEqual(r, {"window": "Window", "focus": ["entry", "City", 10, 70, 90, 20, []], "more": False, "controls": [
            ["button", "Send", 10, 10, 50, 20, []], ["check box", "All", 10, 40, 50, 20, ["checked", "disabled"]], ["entry", "City", 10, 70, 90, 20, []]]})

    def test_no_text_of_a_field_is_asked_for(self):
        bus = Bus(app=[window(("password text", "what was written", ON + " focused editable", (1, 1, 50, 20), []), ("document text", "Letter", ON + " editable", (0, 30, 800, 500), [("paragraph", "what was written", ON + " editable", (0, 30, 800, 20), [])]))])
        self.assertNotIn("what was written", json.dumps([ask(bus), ask(bus, "2 keyboard 20 40")]))
        self.assertEqual({x[2] for x in bus.asked} - {"GetState", "GetChildren", "GetRoleName", "GetExtents", "Get"}, set())
        self.assertEqual({x[4] for x in bus.asked if x[2] == "Get"}, {"Name", "ChildCount"})
        self.assertEqual([x for x in bus.asked if x[2] == "Get" and x[4] == "Name" and x[1].endswith(("/0/0", "/0/1/0"))], [])

    def test_only_the_window_with_the_keyboard(self):
        field = lambda name: ("entry", name, ON + " focused editable", (0, 0, 50, 20), [])
        bus = Bus(xfwm4=[window(field("nobody sees this"))], a=[window(field("behind"), states=ON)], b=[window(field("in front"))])
        r = ask(bus)
        self.assertEqual((r["focus"][1], [x[1] for x in r["controls"]]), ("in front", ["in front"]))

    def test_an_open_menu_has_the_keyboard(self):
        menu = lambda states, box: ("menu item", "Undo", ON + states, box, [])
        for role in ("menu bar", "window"):
            bus = Bus(app=[window(("table", "Sheet", ON + " focused", (0, 50, 800, 500), []), (role, "", ON, (0, 0, 800, 20), [("menu", "Edit", ON + " selected", (0, 0, 40, 20), [menu(" selected", (0, 20, 90, 20))])]))])
            self.assertEqual(ask(bus)["focus"][:2], ["menu item", "Undo"], role)
        # An entry of a list that is not open has no place.
        bus = Bus(app=[window(("entry", "City", ON + " focused", (0, 50, 80, 20), []), menu(" selected", (-1, -1, -1, -1)))])
        self.assertEqual(ask(bus)["focus"][1], "City")

    def test_the_keyboard_and_the_field_that_was_clicked(self):
        bus = Bus(app=[window(("entry", "Name", ON + " editable", (0, 0, 90, 20), []), ("entry", "City", ON + " focused editable", (0, 100, 90, 20), []),
                              ("document text", "Letter", ON + " editable", (0, 200, 800, 300), [("paragraph", "", ON + " editable", (0, 200, 800, 20), []), ("paragraph", "", ON + " editable", (0, 220, 800, 20), [])]))])
        s = c.Screen(bus)
        say = lambda line: json.loads(c.answer(s, line).decode().partition(" ")[2])
        r = say("1 keyboard 10 10")
        self.assertEqual((r["focus"][1], r["at"][1], r["same"]), ("City", "Name", False))
        self.assertEqual(say("2 keyboard 10 110")["same"], True)
        asked = len(bus.asked)
        say("3 keyboard 10 110")
        self.assertLess(len(bus.asked) - asked, 6)           # it is where it was: nothing else is looked at
        self.assertEqual(say("4 keyboard")["at"], None)
        city = next(x for x in bus.nodes.values() if x["name"] == "City")
        city["role"] = "password text"                       # it hides its text from now on
        self.assertEqual(say("4 keyboard 10 110")["focus"][:2], ["password", ""])
        city["role"] = "entry"
        nodes = [x for x in bus.nodes.values() if x["role"] == "paragraph"]
        next(x for x in bus.nodes.values() if x["name"] == "City")["states"].remove("focused")
        nodes[0]["states"].append("focused")
        self.assertEqual(say("5 keyboard 10 230")["same"], True)    # two paragraphs of one letter
        nodes[0]["states"].remove("focused")
        self.assertEqual(say("6 keyboard 10 230")["focus"], None)

    def test_places_in_libreoffice_after_its_window_opened(self):
        # Inside the window everything is right. On the screen, what it draws itself is too high by the title bar, and ordinary controls in it are not.
        kids = [("tool bar", "", ON, (0, 75, 800, 30), [("push button", "Bold", ON, (10, 80, 30, 20), [], 80)], 75), ("entry", "Find", ON, (10, 525, 90, 20), [], 500),
                ("menu bar", "", ON, (0, 0, 0, 0), [("menu", "second", ON, (5, 5, 9, 9), [])])]
        for app, y in (("soffice", 105), ("other", 80)):
            pane = ("root pane", "", ON, (0, 25, 800, 575), kids, 25)
            bus = Bus(**{app: [("frame", "Calc", ON + " active", (0, 25, 800, 600), [pane], 0)]})
            r = {x[1]: x[3] for x in ask(bus)["controls"]}
            self.assertEqual(r["Bold"], y)
            self.assertEqual(r["Find"], 525)
            self.assertNotIn("second", r)

    def test_what_is_too_much_is_left_out_and_said(self):
        many = [("push button", str(i), ON, (0, i, 9, 9), []) for i in range(c.CHILDREN + 1)]
        r = ask(Bus(app=[window(("table", "Sheet", ON, (0, 0, 9, 9), many), ("push button", "Send", ON, (0, 0, 9, 9), []))]))
        self.assertEqual(([x[1] for x in r["controls"]], r["more"]), (["Send"], True))

    def test_too_late_is_an_answer(self):
        class Slow(Bus):
            def many(self, calls):
                raise c.Late
        self.assertEqual(ask(Slow(app=[]), "3 keyboard 1 1"), {"late": True})

    def test_the_wire(self):
        b = bytearray()
        sig, x = "ssv(so)a(so)au", ["a", "ü", ("b", 1), ("x", "/y"), [(":1", "/a"), (":2", "/b")], [1, 2]]
        c.put(b, sig, x)
        self.assertEqual(c.get(bytes(b), 0, sig)[0], ["a", "ü", 1, *x[3:]])


if __name__ == "__main__":
    unittest.main()
