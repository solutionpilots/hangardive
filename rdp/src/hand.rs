// Mouse and keyboard for the other computer. Keys go out by their place on a US keyboard, text as the characters themselves, whatever keyboard is set there. The counterpart of Sources/remote/Hand.swift.
use crate::line::{Fail, fail};
use ironrdp_pdu::input::fast_path::{FastPathInputEvent as Event, KeyboardFlags};
use ironrdp_pdu::input::mouse::{MousePdu, PointerFlags};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Clone)]
pub struct Action {
    pub t: String,
    pub x: Option<i64>,
    pub y: Option<i64>,
    pub ms: Option<i64>,
    pub dx: Option<f64>,
    pub dy: Option<f64>,
    pub button: Option<String>,
    pub key: Option<String>,
    pub text: Option<String>,
    pub down: Option<bool>,
}
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Pressed {
    name: String,
    code: u16,
}
/// What a lost connection leaves pressed. The next one lets it go first. `wheel` is always false here: over RDP a notch is no button.
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Held {
    keys: Vec<Pressed>,
    buttons: Vec<String>,
    #[serde(default)]
    wheel: bool,
    x: i64,
    y: i64,
}
pub enum Stop {
    Fail(Fail),
    Resized,
    Cancelled,
}
impl From<Fail> for Stop {
    fn from(f: Fail) -> Self {
        Stop::Fail(f)
    }
}
type Done = Result<(), Stop>;

const FAR: u16 = 0x100; // a key with the prefix E0
fn code(name: &str) -> Option<u16> {
    Some(match name {
        "escape" => 0x01, "backspace" => 0x0e, "tab" => 0x0f, "enter" => 0x1c, "ctrl" => 0x1d, "shift" => 0x2a, "alt" => 0x38, "space" => 0x39,
        "home" => FAR | 0x47, "up" => FAR | 0x48, "pageup" => FAR | 0x49, "left" => FAR | 0x4b, "right" => FAR | 0x4d, "end" => FAR | 0x4f,
        "down" => FAR | 0x50, "pagedown" => FAR | 0x51, "delete" => FAR | 0x53, "super" => FAR | 0x5b, "f11" => 0x57, "f12" => 0x58,
        _ => {
            if let Some(n) = name.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=10).contains(n)) { return Some(0x3a + n); }
            let mut all = name.chars();
            let (c, None) = (all.next()?, all.next()) else { return None };
            return [(0x02, "1234567890-="), (0x10, "qwertyuiop[]"), (0x1e, "asdfghjkl;'`"), (0x2b, "\\zxcvbnm,./")].iter().find_map(|(from, row)| row.find(c).map(|n| from + n as u16));
        }
    })
}
/// The key that writes this character on a US keyboard, with Shift or without.
fn stroke(c: char) -> Option<(String, bool)> {
    const UP: &str = "~!@#$%^&*()_+{}|:\"<>?";
    const LOW: &str = "`1234567890-=[]\\;',./";
    match c {
        ' ' => Some(("space".into(), false)),
        '\t' => Some(("tab".into(), false)),
        '\n' | '\r' => Some(("enter".into(), false)),
        'A'..='Z' => Some((c.to_ascii_lowercase().into(), true)),
        _ => UP.find(c).map(|n| (LOW[n..=n].into(), true)).or_else(|| code(c.encode_utf8(&mut [0; 4])).map(|_| (c.into(), false))),
    }
}
fn button(name: &str) -> Option<PointerFlags> {
    Some(match name { "left" => PointerFlags::LEFT_BUTTON, "middle" => PointerFlags::MIDDLE_BUTTON_OR_WHEEL, "right" => PointerFlags::RIGHT_BUTTON, _ => return None })
}

/// Everything is checked before the first key goes out.
pub fn check(events: &[Action], width: i64, height: i64, unicode: bool) -> Result<(), Fail> {
    for e in events {
        match e.t.as_str() {
            "text" => {
                let text = e.text.as_ref().ok_or_else(|| fail("input", "Missing text."))?;
                if text.chars().any(|c| stroke(c).is_none() && (!unicode || c.is_control())) { return Err(fail("input", "Text needs a US keyboard character.")); }
            }
            "key" => if e.down.is_none() || e.key.as_ref().and_then(|k| code(&k.to_lowercase())).is_none() { return Err(fail("input", "Unknown key.")); },
            "pause" => if !e.ms.is_some_and(|ms| (0..=60_000).contains(&ms)) { return Err(fail("input", "Invalid pause.")); },
            "move" | "down" | "up" | "wheel" => {
                if !(e.x.is_some_and(|x| (0..width).contains(&x)) && e.y.is_some_and(|y| (0..height).contains(&y))) { return Err(fail("input", "Point outside the screen.")); }
                if (e.t == "down" || e.t == "up") && e.button.as_deref().and_then(button).is_none() { return Err(fail("input", "Unknown button.")); }
                if e.t == "wheel" && !(e.dx.is_some_and(|d| d.abs() <= 1000.0) && e.dy.is_some_and(|d| d.abs() <= 1000.0)) { return Err(fail("input", "Invalid wheel distance.")); }
            }
            _ => return Err(fail("input", "Unknown input.")),
        }
    }
    Ok(())
}

/// Sends these events in one message. It gets the size of the screen in that moment, to keep the pointer inside.
pub type Write = Box<dyn Fn(&mut dyn FnMut(i64, i64) -> Vec<Event>) -> Done + Send>;

pub struct Hand {
    write: Write,
    /// The other computer takes characters, not only keys. It may say something else when it changes its screen.
    pub unicode: bool,
    held: Held,
    /// Let go, but nobody knows yet whether that has arrived.
    loose: Held,
    rest: (f64, f64),
}

fn stick(code: u16, up: bool) -> Event {
    let mut f = KeyboardFlags::empty();
    if code & FAR != 0 { f |= KeyboardFlags::EXTENDED; }
    if up { f |= KeyboardFlags::RELEASE; }
    Event::KeyboardEvent(f, code as u8)
}
fn mouse(flags: PointerFlags, wheel: i16, x: i64, y: i64) -> Event {
    Event::MouseEvent(MousePdu { flags, number_of_wheel_rotation_units: wheel, x_position: x as u16, y_position: y as u16 })
}

impl Hand {
    pub fn new(write: Write) -> Hand {
        Hand { write, unicode: false, held: Held::default(), loose: Held::default(), rest: (0.0, 0.0) }
    }
    /// What may still be pressed there if the connection breaks now.
    pub fn open(&self) -> Held {
        let mut all = self.held.clone();
        for k in &self.loose.keys { if !all.keys.contains(k) { all.keys.push(k.clone()); } }
        for b in &self.loose.buttons { if !all.buttons.contains(b) { all.buttons.push(b.clone()); } }
        all
    }
    pub fn landed(&mut self) {
        self.loose = Held::default();
    }
    pub fn is_down(&self, name: &str) -> bool {
        self.held.keys.iter().any(|k| k.name == name)
    }

    pub fn key(&mut self, name: &str, down: bool) -> Done {
        if let Some(k) = self.held.keys.iter().find(|k| k.name == name).cloned() { return if down { Ok(()) } else { self.let_go(&k) }; }
        if !down { return Ok(()); }
        let k = Pressed { name: name.into(), code: code(name).unwrap_or_default() };
        let one = stick(k.code, false);
        self.held.keys.push(k); // before it goes out: if that fails, nobody knows
        (self.write)(&mut |_, _| vec![one.clone()])
    }
    fn let_go(&mut self, k: &Pressed) -> Done {
        if !self.loose.keys.contains(k) { self.loose.keys.push(k.clone()); }
        (self.write)(&mut |_, _| vec![stick(k.code, true)])?;
        self.held.keys.retain(|h| h != k);
        Ok(())
    }
    /// A character goes down and up in one message, so nothing of it can stay pressed.
    pub fn type_one(&mut self, c: char) -> Done {
        let (name, shift) = stroke(c).unwrap_or_default(); // enter, tab and space are keys; all else is written as it is
        if self.unicode && name.len() < 2 {
            self.key("shift", false)?;
            let mut units = [0; 2];
            let all: Vec<Event> = c.encode_utf16(&mut units).iter().flat_map(|u| [Event::UnicodeKeyboardEvent(KeyboardFlags::empty(), *u), Event::UnicodeKeyboardEvent(KeyboardFlags::RELEASE, *u)]).collect();
            return (self.write)(&mut |_, _| all.clone());
        }
        self.key("shift", shift)?;
        self.key(&name, true)?;
        self.key(&name, false)
    }

    /// Letting go may come after the screen has become smaller, so the place is kept inside it.
    fn pointer(&mut self, events: impl Fn(i64, i64) -> Vec<Event>) -> Done {
        let held = &mut self.held;
        (self.write)(&mut |w, h| {
            (held.x, held.y) = (held.x.clamp(0, w - 1), held.y.clamp(0, h - 1));
            events(held.x, held.y)
        })
    }
    pub fn go(&mut self, x: i64, y: i64) -> Done {
        (self.held.x, self.held.y) = (x, y);
        self.pointer(|x, y| vec![mouse(PointerFlags::MOVE, 0, x, y)])
    }
    /// Place and button in one message, so that the button never goes down at the place before.
    pub fn press(&mut self, name: &str, down: bool, x: i64, y: i64) -> Done {
        let bit = button(name).unwrap_or(PointerFlags::LEFT_BUTTON);
        let list = if down { &mut self.held.buttons } else { &mut self.loose.buttons };
        if !list.iter().any(|b| b == name) { list.push(name.into()); }
        (self.held.x, self.held.y) = (x, y);
        self.pointer(|x, y| vec![mouse(PointerFlags::MOVE, 0, x, y), mouse(if down { bit | PointerFlags::DOWN } else { bit }, 0, x, y)])?;
        if !down { self.held.buttons.retain(|b| b != name); }
        Ok(())
    }
    /// Parts of a notch, from a trackpad, add up.
    pub fn wheel(&mut self, dx: f64, dy: f64, mut go: impl FnMut() -> Done) -> Done {
        if self.rest.0 * dx < 0.0 { self.rest.0 = 0.0; }
        if self.rest.1 * dy < 0.0 { self.rest.1 = 0.0; }
        self.rest = (self.rest.0 + dx, self.rest.1 + dy);
        let (x, y) = (self.rest.0.trunc(), self.rest.1.trunc());
        self.rest = (self.rest.0 - x, self.rest.1 - y);
        // Down is a negative turn in Windows, right is a positive one.
        for (n, flag, turn) in [(y, PointerFlags::VERTICAL_WHEEL, if y < 0.0 { 120 } else { -120 }), (x, PointerFlags::HORIZONTAL_WHEEL, if x < 0.0 { -120 } else { 120 })] {
            for _ in 0..n.abs() as i64 { go()?; self.pointer(|x, y| vec![mouse(flag, turn, x, y)])?; }
        }
        Ok(())
    }

    pub fn release(&mut self) -> Done {
        for k in self.held.keys.clone().iter().rev() { self.let_go(k)?; }
        for b in self.held.buttons.clone() { let (x, y) = (self.held.x, self.held.y); self.press(&b, false, x, y)?; }
        Ok(())
    }
    /// Lets go of everything that these events may have left pressed. For a key that is up already that does nothing.
    pub fn free(&mut self, events: &[Action]) -> Done {
        let (mut names, mut all) = (Vec::<String>::new(), Held::default());
        for e in events {
            if let (Some(x), Some(y)) = (e.x, e.y) { (all.x, all.y) = (x, y); }
            match e.t.as_str() {
                "text" => for (name, _) in e.text.iter().flat_map(|t| t.chars()).filter_map(stroke) { names.push(name); names.push("shift".into()); },
                "key" => if e.down == Some(true) { names.extend(e.key.as_ref().map(|k| k.to_lowercase())); },
                "down" => all.buttons.extend(e.button.clone().filter(|b| button(b).is_some())),
                _ => {}
            }
        }
        names.sort(); names.dedup(); all.buttons.sort(); all.buttons.dedup();
        all.keys = names.into_iter().filter_map(|name| code(&name).map(|code| Pressed { name, code })).collect();
        self.held = all;
        self.release()
    }
    pub fn take(&mut self, mut from: Held) -> Done {
        from.keys.retain(|k| code(&k.name) == Some(k.code));
        from.buttons.retain(|b| button(b).is_some());
        self.held = from;
        self.release()
    }
}
