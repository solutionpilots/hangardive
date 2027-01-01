// Controls a Windows computer over RDP. One process for one connection; the app talks to it on descriptor 3, in the same words as to the helper for VNC (Sources/remote).
// The first request is "connect" with the address, the account and the password, so none of it ever stands in the arguments, which every program can read.
mod hand;
mod line;
mod picture;
mod remote;
mod secure;

use hand::{Action, Held};
use line::{Fail, fail};
use remote::Remote;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{ErrorKind, Read, Write};
use std::mem::ManuallyDrop;
use std::os::fd::FromRawFd;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    id: u32,
    r#do: String,
    events: Option<Vec<Action>>,
    after: Option<u32>,
    wait_ms: Option<i64>,
    width: Option<i64>,
    height: Option<i64>,
    host: Option<String>,
    port: Option<u16>,
    user: Option<String>,
    password: Option<String>,
    /// The fingerprint of the certificate that the person has confirmed.
    fingerprint: Option<String>,
    held: Option<Held>,
    /// The picture an input is meant for.
    on: Option<u32>,
    fresh: Option<bool>,
    local: Option<bool>,
    /// With "release": what a helper was sent that ended without a word.
    maybe: Option<Vec<Action>>,
}

/// A thread that failed leaves no lock behind that stops the others.
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn three() -> ManuallyDrop<std::fs::File> {
    // SAFETY: the app opens descriptor 3 for this process, and nothing here ever closes it.
    ManuallyDrop::new(unsafe { std::fs::File::from_raw_fd(3) })
}
pub fn send(kind: u8, body: &[u8]) {
    static ORDER: Mutex<()> = Mutex::new(());
    let mut packet = Vec::with_capacity(body.len() + 5);
    packet.extend_from_slice(&(body.len() as u32 + 1).to_be_bytes());
    packet.push(kind);
    packet.extend_from_slice(body);
    let _order = lock(&ORDER);
    let _ = three().write_all(&packet); // if the app is gone, the reader notices it
}
pub fn say(v: &Value) {
    send(b'J', v.to_string().as_bytes());
}
pub fn no(id: u32, f: &Fail, partial: bool) {
    let mut reply = json!({ "id": id, "ok": false, "why": f.why });
    if !f.code.is_empty() { reply["code"] = f.code.into(); }
    if let Some(p) = &f.print { reply["fingerprint"] = p.as_str().into(); }
    if partial { reply["partial"] = true.into(); }
    say(&reply);
}

fn next() -> Option<Request> {
    let mut head = [0; 4];
    three().read_exact(&mut head).ok()?;
    let n = u32::from_be_bytes(head) as usize;
    if !(2..=1 << 20).contains(&n) { return None; }
    let mut packet = vec![0; n];
    three().read_exact(&mut packet).ok()?;
    if packet[0] != b'J' { return None; }
    serde_json::from_slice(&packet[1..]).ok()
}

fn main() {
    // What a panic says could hold something of the other computer. It is caught where it happens.
    std::panic::set_hook(Box::new(|_| {}));
    if three().metadata().is_err_and(|e| e.kind() != ErrorKind::Interrupted) { std::process::exit(2); }
    static REMOTE: OnceLock<Arc<Remote>> = OnceLock::new();
    let mut connecting = false;
    while let Some(r) = next() {
        if let Some(remote) = REMOTE.get() { remote.handle(r); continue; }
        if r.r#do != "connect" || connecting { no(r.id, &fail("input", "Not connected."), false); continue; }
        connecting = true;
        // On a thread of its own: an app that is gone meanwhile is noticed here.
        std::thread::spawn(move || {
            match std::panic::catch_unwind(|| Remote::open(&r)).unwrap_or_else(|_| Err(fail("server", "What the computer sent could not be read."))) {
                Ok((remote, reader)) => {
                    let remote = REMOTE.get_or_init(|| remote);
                    say(&json!({ "id": r.id, "ok": true }));
                    remote.start(reader);
                }
                Err(f) => { no(r.id, &f, false); std::process::exit(1); }
            }
        });
    }
    if let Some(remote) = REMOTE.get() { remote.end(); }
    std::process::exit(0);
}
