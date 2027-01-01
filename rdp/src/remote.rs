// One session: a thread that takes in what the computer sends, a queue for the input, and the pictures the app asks for.
use crate::hand::{self, Hand, Held, Stop};
use crate::line::{Fail, Line, closed, fail, lost};
use crate::picture::{Canvas, Cover, jpeg};
use crate::secure::{self, Come, SIZE, To, waiting};
use crate::{Request, lock, no, say, send};
use ironrdp_connector::connection_activation::{ConnectionActivationFactory, ConnectionActivationState};
use ironrdp_connector::{DesktopSize, Sequence};
use ironrdp_core::{Decode, ReadCursor, WriteBuf};
use ironrdp_graphics::image_processing::PixelFormat;
use ironrdp_pdu::fast_path::{FastPathHeader, FastPathUpdatePdu, Fragmentation};
use ironrdp_pdu::geometry::InclusiveRectangle as Rect;
use ironrdp_pdu::input::fast_path::{FastPathInputEvent as Event, SynchronizeFlags};
use ironrdp_pdu::rdp::capability_sets::InputFlags;
use ironrdp_pdu::{Action, find_size};
use ironrdp_session::image::DecodedImage;
use ironrdp_session::{ActiveStage, ActiveStageBuilder, ActiveStageOutput, encode_fastpath_input};
use rustls::ClientConnection;
use serde_json::json;
use std::io::Write;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

const BEAT: Duration = Duration::from_millis(33); // 30 pictures a second are enough, whatever film runs there
const MOST: (u16, u16) = (1920, 1200);
/// An update in several pieces may be this long: the largest screen without any compression, and some room.
const PIECES: usize = 12 * 1024 * 1024;
/// What has begun has to end within this time: a message, an update in several pieces, a new screen up to its first picture.
const PATIENCE: Duration = Duration::from_secs(if cfg!(debug_assertions) { 3 } else { 30 }); // the tests use a debug build

struct State {
    /// The last picture of a whole screen. It stays while the screen is set up anew.
    shown: Canvas,
    /// The size of the screen for the input. It is that of `shown`, or already the next one.
    size: (usize, usize),
    seq: u32,
    stop: u32,
    ending: bool,
    lost: bool,
    /// The first picture of the screen as it is laid out now. None: it has just got another size, and nobody has seen it yet. Nothing goes out for an older one.
    layout: Option<u32>,
    /// Something has come that is not in `shown` yet.
    receiving: bool,
    /// Until then the screen is known to be as in `shown`.
    known: Instant,
    /// How often the whole screen was asked for, and how often all of it has come since.
    asked: u32,
    got: u32,
    /// What the computer can do, with the screen as in `shown`. It may be another answer each time it sets the screen up anew.
    able: Able,
}
#[derive(Clone)]
struct Able {
    /// Asks for the whole screen. Empty: the computer does not know how.
    redraw: Vec<Vec<u8>>,
    /// Takes characters, not only keys.
    unicode: bool,
}
impl Able {
    fn new(stage: &ActiveStage, size: DesktopSize, flags: InputFlags, refresh: bool, suppress: bool) -> Result<Able, Fail> {
        if !flags.intersects(InputFlags::FASTPATH_INPUT | InputFlags::FASTPATH_INPUT_2) { return Err(fail("server", "This computer does not take mouse and keyboard in the way HangarDive sends them.")); }
        Ok(Able { redraw: stage.request_full_redraw(size.width, size.height, refresh, suppress).map_err(|_| lost())?, unicode: flags.contains(InputFlags::UNICODE) })
    }
}
/// The way out: one message after the other, in the order in which TLS counts them.
struct Out {
    line: Line,
    order: Mutex<()>,
    tls: Mutex<ClientConnection>,
}
impl Out {
    fn write(&self, plain: &[u8]) -> Result<(), Fail> {
        let _order = lock(&self.order);
        let mut bytes = Vec::with_capacity(plain.len() + 64);
        {
            let mut tls = lock(&self.tls);
            tls.writer().write_all(plain).map_err(|_| lost())?;
            while tls.wants_write() { tls.write_tls(&mut bytes).map_err(|_| lost())?; }
        }
        self.line.write(&bytes)
    }
}
type Job = Box<dyn FnOnce(&mut Hand) + Send>;
struct Drawn {
    seq: u32,
    data: Vec<u8>,
    look: Look,
}
/// Width and height, and whether the computer takes characters.
type Look = (usize, usize, bool);

pub struct Remote {
    out: Out,
    state: Mutex<State>,
    news: Condvar,
    /// A new size waits until the message on its way is out, and nothing meant for the old one follows it, neither input nor a request for the screen. The layout of the input on its way; None for letting go, which always may.
    gate: Mutex<Option<u32>>,
    /// Something of the input on its way has gone out.
    sent: AtomicBool,
    jobs: Sender<Job>,
    drawing: Mutex<(Option<Drawn>, Look)>,
    /// One at a time asks for the whole screen.
    asking: Mutex<()>,
}

/// What only the thread that reads uses.
pub struct Reader {
    stage: ActiveStage,
    image: DecodedImage,
    come: Come,
    again: ConnectionActivationFactory,
    /// Parts of the picture that are not in `shown` yet.
    dirty: Vec<Rect>,
    cover: Option<(Cover, u32, Option<Instant>)>,
    /// How many bytes have come, and with which of them everything up to a moment was there.
    total: u64,
    mark: Option<(Instant, u64)>,
    /// A part of a message has come, and since when.
    part: Option<Instant>,
    /// A part of an update in several pieces has come: since when, and how many bytes.
    open: Option<(Instant, usize)>,
    /// Until then the first picture of the screen has to be there, as it is laid out now.
    due: Option<Instant>,
    /// What the computer can do with the new screen, until its first picture is there.
    next: Option<Able>,
    last: Instant,
    why: Option<Fail>,
}

fn fits(s: DesktopSize) -> Result<(usize, usize), Fail> {
    if s.width == 0 || s.height == 0 || s.width > MOST.0 || s.height > MOST.1 { return Err(fail("server", "The screen of this computer is larger than 1920 × 1200, which HangarDive does not show.")); }
    Ok((s.width.into(), s.height.into()))
}

impl Remote {
    pub fn open(r: &Request) -> Result<(Arc<Remote>, Reader), Fail> {
        let (Some(host), Some(port @ 1..), Some(user), Some(password)) = (&r.host, r.port, &r.user, &r.password) else { return Err(fail("input", "Missing address.")) };
        let line = Line::open(host, port, r.local == Some(true))?;
        let (c, tls, come) = secure::sign_in(&line, &To { user: user.clone(), password: password.clone(), print: r.fingerprint.clone().filter(|p| !p.is_empty()) })?;
        let (w, h) = fits(c.desktop_size)?;
        let stage = ActiveStageBuilder {
            static_channels: c.static_channels, user_channel_id: c.user_channel_id, io_channel_id: c.io_channel_id, message_channel_id: c.message_channel_id,
            share_id: c.share_id, compression_type: c.compression_type, enable_server_pointer: false, pointer_software_rendering: false,
        }.build();
        let able = Able::new(&stage, c.desktop_size, c.input_flags, c.refresh_rect_support, c.suppress_output_support)?;
        let now = Instant::now();
        let reader = Reader { stage, image: picture(c.desktop_size), come, again: c.activation_factory, dirty: vec![], cover: Some((Cover::new(w, h), 0, None)), total: 0, mark: None, part: None, open: None, due: Some(now + Duration::from_secs(10)), next: None, last: now, why: None };
        let (jobs, todo) = channel::<Job>();
        let remote = Arc::new_cyclic(|me: &Weak<Remote>| {
            let (me, other) = (me.clone(), me.clone());
            // The input, one after the other. The hand lives here alone.
            std::thread::spawn(move || {
                let mut hand = Hand::new(Box::new(move |make| me.upgrade().ok_or(Stop::Cancelled)?.put(make)));
                for job in todo { if catch_unwind(AssertUnwindSafe(|| job(&mut hand))).is_err() && let Some(all) = other.upgrade() { all.broke(lost()); } }
            });
            Remote {
                out: Out { line, order: Mutex::new(()), tls: Mutex::new(tls) },
                state: Mutex::new(State { shown: Canvas::new(w, h), size: (w, h), seq: 0, stop: 0, ending: false, lost: false, layout: None, receiving: true, known: now, asked: 0, got: 0, able }),
                news: Condvar::new(), gate: Mutex::new(None), sent: AtomicBool::new(false), jobs, drawing: Mutex::new((None, (0, 0, false))), asking: Mutex::new(()),
            }
        });
        let mut reader = reader;
        remote.first(&mut reader)?;
        Ok((remote, reader))
    }
    fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.state)
    }
    fn wait<'a>(&self, s: MutexGuard<'a, State>, end: Instant) -> MutexGuard<'a, State> {
        self.news.wait_timeout(s, end.saturating_duration_since(Instant::now())).unwrap_or_else(|e| e.into_inner()).0
    }

    /// The first whole picture.
    fn first(&self, r: &mut Reader) -> Result<(), Fail> {
        self.out.write(&encode_fastpath_input(&[Event::SyncEvent(SynchronizeFlags::empty())]).map_err(|_| lost())?.concat())?; // Caps Lock and the like are off, so that keys write what they say
        while self.state().layout.is_none() { self.turn(r)?; }
        Ok(())
    }

    pub fn start(self: &Arc<Self>, mut r: Reader) {
        let why = catch_unwind(AssertUnwindSafe(|| loop { if let Err(f) = self.turn(&mut r) { break f; } })).unwrap_or_else(|_| fail("lost", "What the computer sent could not be read."));
        self.broke(why);
    }

    /// One round of the reader: what has come, and the picture out of it.
    fn turn(&self, r: &mut Reader) -> Result<(), Fail> {
        let late = r.last + BEAT;
        // With something to show it only waits until the next picture is due.
        let ms = if r.dirty.is_empty() { 1000 } else { late.saturating_duration_since(Instant::now()).as_micros().div_ceil(1000) as i32 };
        let ms = if self.state().layout.is_some() { ms } else { 100 };
        let before = r.dirty.len();
        let mut drained = true;
        if self.out.line.wait(ms) {
            let mut part = [0; 65536];
            {
                let mut s = self.state();
                s.receiving = true;
                // Somebody has asked for the whole screen: from here on it is counted what comes of it. Each request begins anew, as nobody waits for an earlier one any more.
                if s.layout.is_some() && s.asked != s.got && r.cover.as_ref().is_none_or(|(_, n, _)| *n != s.asked) { r.cover = Some((Cover::new(s.shown.width, s.shown.height), s.asked, None)); }
            }
            let now = Instant::now();
            if let Some(n) = self.out.line.take(&mut part).map_err(|f| r.why.take().unwrap_or(f))? {
                drained = n < part.len();
                r.total += n as u64;
                r.come.raw.extend_from_slice(&part[..n]);
                if drained && r.mark.is_none() { r.mark = Some((now, r.total)); }
            }
        }
        {
            let wants = { let mut tls = lock(&self.out.tls); r.come.open(&mut tls)?; tls.wants_write() };
            if wants { self.out.write(&[])?; }
        }
        self.apply(r)?;
        if r.come.closed { return Err(r.why.take().unwrap_or_else(closed)); }
        self.stuck(r)?;
        // Some computers send only what there is to see. For the first picture a while of silence counts as all. Who asked for the whole screen gets no such answer.
        let whole = self.state().layout.is_some();
        let (mut full, mut first) = (None, false);
        if let Some((cover, n, silent)) = &mut r.cover {
            if r.dirty.len() != before { *silent = Some(Instant::now() + Duration::from_millis(1500)); }
            if cover.whole() { full = Some(*n); } else { first = !whole && silent.is_some_and(|t| Instant::now() >= t); }
            if full.is_some() || first { r.cover = None; }
        }
        // A new screen is shown once all of it has come, anything else at the next beat.
        if full.is_some() || first || whole && (r.dirty.is_empty() || drained && Instant::now() >= late || Instant::now() >= late + BEAT) { self.show(r, full); } else { self.settle(r, false); }
        Ok(())
    }

    /// A computer that stops in the middle is as good as gone, though the line still stands.
    fn stuck(&self, r: &Reader) -> Result<(), Fail> {
        if r.due.is_some_and(|t| Instant::now() >= t) { return Err(fail("server", "The computer does not send a picture of its screen.")); }
        let over = |t: Option<Instant>| t.is_some_and(|t| t.elapsed() >= PATIENCE);
        if over(r.come.part) || over(r.part) || over(r.open.map(|o| o.0)) { return Err(fail("lost", "The computer stopped in the middle of a picture.")); }
        Ok(())
    }

    /// Applies every whole message.
    fn apply(&self, r: &mut Reader) -> Result<(), Fail> {
        // Each time the screen is set up anew it takes what comes up to there, and the rest is for the new one.
        let mut moved = false;
        while self.messages(r, &mut moved)? { self.anew(r)?; }
        r.part = waiting(r.part, moved, !r.come.plain.is_empty());
        Ok(())
    }
    /// true: the computer sets the screen up anew, and the answers to that come next.
    fn messages(&self, r: &mut Reader, moved: &mut bool) -> Result<bool, Fail> {
        let odd = || fail("lost", "What the computer sent could not be read.");
        let mut at = 0;
        let all = std::mem::take(&mut r.come.plain);
        while let Some(pdu) = find_size(&all[at..]).map_err(|_| odd())? {
            let Some(bytes) = all.get(at..at + pdu.length) else { break };
            at += pdu.length;
            *moved = true;
            if pdu.action == Action::FastPath { r.open = pieces(bytes, r.open).ok_or_else(odd)?; }
            let outputs = r.stage.process(&mut r.image, pdu.action, bytes, None).map_err(|_| odd())?;
            for d in r.stage.take_damage_regions() {
                if let Some((cover, ..)) = &mut r.cover { cover.add(&d); }
                r.dirty.push(d);
            }
            if let Some(f) = r.stage.take_server_error_info().and_then(secure::ended) { r.why = Some(f); }
            for o in outputs {
                match o {
                    ActiveStageOutput::ResponseFrame(b) => if !b.is_empty() { self.out.write(&b)?; },
                    ActiveStageOutput::Terminate(_) => return Err(r.why.take().unwrap_or_else(|| fail("lost", "The computer ended the connection."))),
                    ActiveStageOutput::ServerRedirection(_) => return Err(fail("lost", "The computer passes the connection on to another one.")),
                    ActiveStageOutput::DeactivateAll => {
                        r.come.plain = all[at..].to_vec();
                        return Ok(true);
                    }
                    _ => {}
                }
            }
        }
        r.come.plain = all[at..].to_vec();
        Ok(false)
    }

    /// The computer sets the screen up anew, mostly with another size. No input goes out until the new picture is there.
    fn anew(&self, r: &mut Reader) -> Result<(), Fail> {
        { let _gate = lock(&self.gate); self.state().layout = None; self.news.notify_all(); }
        // Another one before the picture of the last has come gets no more time.
        r.due = r.due.or_else(|| Some(Instant::now() + PATIENCE));
        r.open = None;
        let (mut again, mut out) = (r.again.create(), WriteBuf::new());
        let odd = || fail("lost", "The computer changed its screen in a way that HangarDive does not know.");
        loop {
            self.stuck(r)?;
            if let ConnectionActivationState::Finalized { desktop_size, share_id, input_flags, static_channel_chunk_size, refresh_rect_support, suppress_output_support, .. } = again.connection_activation_state() {
                let (w, h) = fits(desktop_size).map_err(|f| fail("lost", f.why))?;
                if !r.stage.reactivate(r.again.io_channel_id(), r.again.user_channel_id(), share_id, false, false, static_channel_chunk_size) { return Err(odd()); }
                let able = Able::new(&r.stage, desktop_size, input_flags, refresh_rect_support, suppress_output_support)?;
                r.image = picture(desktop_size);
                r.dirty.clear();
                let mut s = self.state();
                r.cover = Some((Cover::new(w, h), s.asked, None));
                s.size = (w, h);
                r.next = Some(able);
                return Ok(());
            }
            out.clear();
            match again.next_pdu_hint() {
                None => again.step_no_input(&mut out).map_err(|_| odd())?,
                Some(hint) => loop {
                    if let Some((_, n)) = hint.find_size(&r.come.plain).map_err(|_| odd())? && n <= r.come.plain.len() {
                        let pdu: Vec<u8> = r.come.plain.drain(..n).collect();
                        // Pictures of the old screen may still be on their way.
                        if pdu.first().is_some_and(|b| b & 3 == 0) { continue; }
                        break again.step(&pdu, None, &mut out).map_err(|_| odd())?;
                    }
                    if r.come.closed { return Err(r.why.take().unwrap_or_else(closed)); }
                    self.stuck(r)?;
                    if !self.out.line.wait(250) { continue; }
                    let mut part = [0; 65536];
                    if let Some(n) = self.out.line.take(&mut part)? { r.total += n as u64; r.come.raw.extend_from_slice(&part[..n]); r.come.open(&mut lock(&self.out.tls))?; }
                },
            };
            if !out.filled().is_empty() { self.out.write(out.filled())?; }
        }
    }

    /// Puts what has come into `shown`. `full`: with it the whole screen has come that was asked for.
    fn show(&self, r: &mut Reader, full: Option<u32>) {
        let mut s = self.state();
        let mut new = false;
        if s.layout.is_none() {
            s.shown = Canvas::new(s.size.0, s.size.1);
            if let Some(able) = r.next.take() { s.able = able; }
        }
        for d in r.dirty.drain(..) { new |= s.shown.take(r.image.data(), &d); }
        if let Some(n) = full { s.got = s.got.max(n); }
        if s.layout.is_none() { s.layout = Some(s.seq.wrapping_add(1)); new = true; r.due = None; }
        if new { s.seq = s.seq.wrapping_add(1); r.last = Instant::now(); }
        drop(s);
        self.settle(r, true);
    }
    /// `done`: all that was applied can be seen.
    fn settle(&self, r: &mut Reader, done: bool) {
        // Up to the last whole message, with nothing behind it that has only come in part.
        let clean = done && r.come.plain.is_empty() && r.open.is_none();
        let mut s = self.state();
        if clean && let Some((t, at)) = r.mark && r.total - r.come.raw.len() as u64 >= at { s.known = s.known.max(t); r.mark = None; }
        s.receiving = !(clean && r.come.raw.is_empty());
        self.news.notify_all();
    }

    /// Sends input, unless the screen it was meant for is no longer there.
    fn put(&self, make: &mut dyn FnMut(i64, i64) -> Vec<Event>) -> Result<(), Stop> {
        let aim = lock(&self.gate);
        let (now, w, h) = { let s = self.state(); (s.layout, s.size.0 as i64, s.size.1 as i64) };
        if aim.is_some() && *aim != now { return Err(Stop::Resized); }
        self.sent.store(true, Ordering::Relaxed);
        for m in encode_fastpath_input(&make(w, h)).map_err(|_| lost())? { self.out.write(&m)?; }
        Ok(())
    }

    /// The connection is gone. What was still pressed goes along, so that the next connection can let it go.
    fn broke(&self, f: Fail) {
        {
            let mut s = self.state();
            let first = !s.lost && !s.ending;
            s.lost = true;
            self.news.notify_all();
            if !first { return; } // during Stop `end` closes it, once the keys are let go
        }
        self.out.line.close();
        // After the step on its way has its answer.
        let _ = self.jobs.send(Box::new(move |hand| {
            say(&json!({ "event": "dropped", "why": f.why, "held": hand.open() }));
            // Not gone at once: a request of the app that then finds nobody would throw away the message above before it is read. The app closes its end once it has read it.
            // SAFETY: only says that nothing more is written.
            unsafe { libc::shutdown(3, libc::SHUT_WR) };
            std::thread::spawn(|| { std::thread::sleep(Duration::from_secs(5)); std::process::exit(1) });
        }));
    }

    pub fn handle(self: &Arc<Self>, r: Request) {
        let me = self.clone();
        match r.r#do.as_str() {
            "frame" => { std::thread::spawn(move || if catch_unwind(AssertUnwindSafe(|| me.frame(&r))).is_err() { no(r.id, &fail("server", "The picture of the computer cannot be shown."), false); }); }
            "input" => { let mine = self.state().stop; let _ = self.jobs.send(Box::new(move |hand| me.input(hand, &r, mine))); }
            "release" => {
                { self.state().stop += 1; self.news.notify_all(); }
                let _ = self.jobs.send(Box::new(move |hand| {
                    let done = (|| { if let Some(h) = &r.held { hand.take(Held::clone(h))?; } if let Some(m) = &r.maybe { hand.free(m)?; } hand.release()?; me.land(hand) })();
                    match done {
                        Ok(()) => say(&json!({ "id": r.id, "ok": true })),
                        Err(Stop::Fail(f)) => { no(r.id, &f, false); me.broke(f); }
                        Err(_) => no(r.id, &cancelled(), false),
                    }
                }));
            }
            _ => no(r.id, &fail("input", "Unknown command."), false),
        }
    }

    /// Waits until the other side has everything. A line that is lost has nothing left to send either, so that alone says nothing. Stop does not wait for that, and it is no lost connection either: `end` still needs it, to let go of the keys.
    fn land(&self, hand: &mut Hand) -> Result<(), Stop> {
        let over = || { let s = self.state(); s.ending || s.lost };
        let there = self.out.line.arrived(5000, over);
        let s = self.state();
        if there && !s.lost { hand.landed(); return Ok(()); }
        Err(if s.ending { Stop::Cancelled } else { lost().into() })
    }

    /// Asks for the whole screen as it is now. Twice, as the first answer may have been on its way already, and both for the same layout, which it gives: if the screen is set up anew meanwhile, it begins again. None: not all of it has come.
    fn renew(&self, end: Instant) -> Option<u32> {
        let _one = lock(&self.asking);
        let (mut times, mut on) = (0, None);
        loop {
            let mut s = self.state();
            while !s.lost && !s.ending && s.layout.is_none() && Instant::now() < end { s = self.wait(s, end); }
            if s.lost || s.ending || s.layout.is_none() || Instant::now() >= end { s.got = s.asked; return None; } // nobody waits for it any more
            if s.layout != on { (times, on) = (0, s.layout); }
            if times == 2 { return on; }
            drop(s);
            {
                // No new layout begins before the request is out, and none for the old one goes out after that.
                let _gate = lock(&self.gate);
                let redraw = { let mut s = self.state(); if s.layout != on { continue; } s.asked += 1; s.able.redraw.clone() };
                if redraw.is_empty() || redraw.iter().any(|m| self.out.write(m).is_err()) { let mut s = self.state(); s.got = s.asked; return None; }
            }
            s = self.state();
            let need = s.asked;
            while !s.lost && !s.ending && s.layout == on && s.got < need && Instant::now() < end { s = self.wait(s, end); }
            if s.layout == on && s.got >= need { times += 1; }
        }
    }

    /// With nothing on its way, the picture is true up to now. The time first: something may come while it looks.
    fn confirm(&self, s: &mut State) {
        let now = Instant::now();
        if !s.receiving && s.layout.is_some() && self.out.line.silent() { s.known = now; }
    }

    fn frame(&self, r: &Request) {
        let came = Instant::now();
        let (fresh, until) = (r.fresh == Some(true), came + Duration::from_secs(10));
        let (mut d, old) = loop {
            let on = if fresh { self.renew(until) } else { None };
            // An older picture would prove nothing, so there is none at all.
            if fresh && on.is_none() {
                return no(r.id, &if self.state().lost { lost() } else { fail("server", "The computer does not send a new picture, so HangarDive cannot check that it is not this Mac.") }, false);
            }
            let end = Instant::now() + Duration::from_millis(r.wait_ms.unwrap_or(0).clamp(0, 60_000) as u64);
            let mut s = self.state();
            self.confirm(&mut s);
            while !s.lost && !s.ending && r.after == Some(s.seq) && Instant::now() < end { s = self.wait(s, end); }
            self.confirm(&mut s);
            if s.lost { drop(s); return no(r.id, &lost(), false); }
            let old = came.saturating_duration_since(s.known).as_micros().div_ceil(1000) as u32;
            let seq = s.seq;
            drop(s);
            let mut d = lock(&self.drawing);
            // Several may wait for the same picture. An older one is not drawn again after a newer one. Who needs a new one gets the latest of the same layout, or asks again.
            let s = self.state();
            if fresh && s.layout != on { continue; }
            if d.0.as_ref().is_none_or(|j| (if fresh { s.seq } else { seq }).wrapping_sub(j.seq) as i32 > 0) {
                let (shown, seq, text) = (s.shown.clone(), s.seq, s.able.unicode);
                drop(s);
                let Some(data) = jpeg(&shown) else { return no(r.id, &fail("server", "The picture of the computer cannot be shown."), false) };
                d.0 = Some(Drawn { seq, data, look: (shown.width, shown.height, text) });
            }
            break (d, old);
        };
        let (Some(j), told) = &mut *d else { return };
        if *told != j.look { *told = j.look; say(&json!({ "event": "size", "width": j.look.0, "height": j.look.1, "text": j.look.2 })); }
        send(b'P', &[&r.id.to_be_bytes()[..], &j.seq.to_be_bytes(), &old.to_be_bytes(), &j.data].concat());
    }

    fn input(&self, hand: &mut Hand, r: &Request, mine: u32) {
        self.sent.store(false, Ordering::Relaxed);
        let done = self.steps(hand, r, mine);
        *lock(&self.gate) = None;
        let part = self.sent.load(Ordering::Relaxed);
        match done.and_then(|()| self.land(hand)) {
            Ok(()) => say(&json!({ "id": r.id, "ok": true })),
            Err(Stop::Resized) => {
                let _ = hand.release();
                if part { no(r.id, &fail("partial", "The screen size changed after part of the input was sent."), true) } else { no(r.id, &fail("", "The screen size changed."), false) }
            }
            Err(Stop::Cancelled) => no(r.id, &cancelled(), false),
            Err(Stop::Fail(f)) => { no(r.id, &f, false); if f.code == "lost" { self.broke(f); } }
        }
    }
    fn steps(&self, hand: &mut Hand, r: &Request, mine: u32) -> Result<(), Stop> {
        let now = || { let s = self.state(); if s.lost { Err(Stop::Fail(lost())) } else if s.ending || s.stop != mine { Err(Stop::Cancelled) } else { Ok(s) } };
        let (Some(events), Some(w), Some(h)) = (&r.events, r.width, r.height) else { return Err(fail("input", "Missing input.").into()) };
        let full = || {
            let s = now()?;
            match s.layout { Some(first) if r.on.is_none_or(|on| on >= first) && (s.shown.width as i64, s.shown.height as i64) == (w, h) => Ok(first), _ => Err(Stop::Resized) }
        };
        let first = full()?;
        *lock(&self.gate) = Some(first);
        hand.unicode = self.state().able.unicode;
        hand::check(events, w, h, hand.unicode)?;
        for e in events {
            drop(now()?);
            let (x, y) = (e.x.unwrap_or(0), e.y.unwrap_or(0));
            match e.t.as_str() {
                "text" => {
                    let shift = hand.is_down("shift");
                    for c in e.text.as_deref().unwrap_or("").replace("\r\n", "\n").chars() { full()?; hand.type_one(c)?; std::thread::sleep(Duration::from_millis(2)); }
                    hand.key("shift", shift)?;
                }
                "key" => { full()?; hand.key(&e.key.as_deref().unwrap_or("").to_lowercase(), e.down == Some(true))?; std::thread::sleep(Duration::from_millis(2)); }
                "pause" => {
                    let end = Instant::now() + Duration::from_millis(e.ms.unwrap_or(0) as u64);
                    let mut s = self.state();
                    while !s.lost && !s.ending && s.stop == mine && Instant::now() < end { s = self.wait(s, end); }
                }
                "down" | "up" => { full()?; hand.press(e.button.as_deref().unwrap_or(""), e.t == "down", x, y)?; }
                _ => {
                    full()?;
                    hand.go(x, y)?;
                    if e.t == "wheel" { hand.wheel(e.dx.unwrap_or(0.0), e.dy.unwrap_or(0.0), || { full()?; std::thread::sleep(Duration::from_millis(5)); Ok(()) })?; }
                }
            }
        }
        drop(now()?);
        Ok(())
    }

    /// The app has closed its end, for Stop or because it is gone. Nothing stays pressed on the other computer, which keeps running with the session open.
    pub fn end(self: &Arc<Self>) {
        let dead = { let mut s = self.state(); s.ending = true; self.news.notify_all(); s.lost };
        self.out.line.ending.store(true, Ordering::Relaxed);
        let (done, wait) = channel();
        let me = self.clone();
        let _ = self.jobs.send(Box::new(move |hand| {
            if !dead { let _ = hand.release(); me.out.line.arrived(1000, || me.state().lost); } // over a lost connection nothing can be let go
            let _ = done.send(());
        }));
        let _ = wait.recv_timeout(Duration::from_secs(7)); // also a write that is stuck may still come through
        self.out.line.close();
    }
}

fn cancelled() -> Fail {
    fail("", "Input was cancelled.")
}
fn picture(s: DesktopSize) -> DecodedImage {
    DecodedImage::new(PixelFormat::BgrX32, s.width, s.height)
}
/// Goes along with the updates that come in several pieces: how much of one is there after this message. None: the message cannot be read, or the update is longer than agreed. The decoder itself would go on collecting.
fn pieces(pdu: &[u8], mut open: Option<(Instant, usize)>) -> Option<Option<(Instant, usize)>> {
    let mut at = ReadCursor::new(pdu);
    FastPathHeader::decode(&mut at).ok()?;
    while !at.is_empty() {
        let Ok(u) = FastPathUpdatePdu::decode(&mut at) else { return Some(None) }; // the decoder decides what becomes of it, and keeps nothing
        open = match u.fragmentation {
            Fragmentation::First => Some((Instant::now(), u.data.len())),
            Fragmentation::Next => Some(open.map_or((Instant::now(), u.data.len()), |(t, n)| (t, n + u.data.len()))),
            Fragmentation::Single | Fragmentation::Last => None,
        };
        if open.is_some_and(|(_, n)| n > PIECES) { return None; }
    }
    Some(open)
}
const _: () = assert!(SIZE.0 <= MOST.0 && SIZE.1 <= MOST.1);
