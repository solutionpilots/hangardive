// A computer with RDP for the tests: fake-rdp cert.pem key.pem nla|tls [refuse 0xc0000234]. It listens on a free port of this Mac and knows the account "tester" with the password "right".
// It writes one line of JSON for everything that happens, and takes one for everything it should do: {"size":[w,h]}, {"paint":[x,y,w,h,colour]}, {"quiet":true}, {"end":"taken"}.
use ironrdp_pdu::rdp::server_error_info::{ErrorInfo, ProtocolIndependentCode as Code};
use ironrdp_server::*;
use serde_json::{Value, json};
use std::num::{NonZeroU16, NonZeroUsize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

fn say(v: Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}").and_then(|()| out.flush());
}

struct Screen {
    size: (u16, u16),
    pixels: Vec<u32>,
    to: Option<UnboundedSender<DisplayUpdate>>,
    /// Does not answer when the whole screen is asked for, as a few servers do.
    quiet: bool,
    keys: u32,
}
impl Screen {
    fn clear(&mut self) { self.pixels = vec![0x0020_4060; usize::from(self.size.0) * usize::from(self.size.1)]; }
    fn send(&self, x: u16, y: u16, w: u16, h: u16) {
        let Some(to) = &self.to else { return };
        // In strips, as Windows does.
        for top in (y..y + h).step_by(64) {
            let high = (y + h - top).min(64);
            let data: Vec<u8> = (top..top + high).flat_map(|row| { let at = usize::from(row) * usize::from(self.size.0) + usize::from(x); self.pixels[at..at + usize::from(w)].iter().flat_map(|p| p.to_le_bytes()) }).collect();
            let _ = to.send(DisplayUpdate::Bitmap(BitmapUpdate { x, y: top, width: NonZeroU16::new(w).unwrap(), height: NonZeroU16::new(high).unwrap(), format: PixelFormat::BgrX32, data: data.into(), stride: NonZeroUsize::new(usize::from(w) * 4).unwrap() }));
        }
    }
    fn all(&self) { self.send(0, 0, self.size.0, self.size.1); }
    fn paint(&mut self, x: u16, y: u16, w: u16, h: u16, colour: u32) {
        for row in y..y + h { let at = usize::from(row) * usize::from(self.size.0) + usize::from(x); self.pixels[at..at + usize::from(w)].fill(colour); }
        self.send(x, y, w, h);
    }
}
#[derive(Clone)]
struct All(Arc<Mutex<Screen>>);

struct Updates(UnboundedReceiver<DisplayUpdate>);
#[async_trait::async_trait]
impl RdpServerDisplayUpdates for Updates {
    async fn next_update(&mut self) -> ServerResult<Option<DisplayUpdate>> { Ok(self.0.recv().await) }
}
#[async_trait::async_trait]
impl RdpServerDisplay for All {
    async fn size(&mut self) -> DesktopSize { let s = self.0.lock().unwrap(); DesktopSize { width: s.size.0, height: s.size.1 } }
    async fn request_initial_size(&mut self, client: DesktopSize) -> DesktopSize { say(json!({ "asks": [client.width, client.height] })); self.size().await }
    async fn updates(&mut self, _: DisplayContext) -> ServerResult<Box<dyn RdpServerDisplayUpdates>> {
        let (to, from) = unbounded_channel();
        let mut s = self.0.lock().unwrap();
        s.to = Some(to);
        s.all();
        Ok(Box::new(Updates(from)))
    }
    fn request_redraw(&mut self, _: ironrdp_pdu::geometry::InclusiveRectangle) { let s = self.0.lock().unwrap(); say(json!({ "redraw": !s.quiet })); if !s.quiet { s.all(); } }
}
impl RdpServerInputHandler for All {
    fn keyboard(&mut self, e: KeyboardEvent) {
        let down = matches!(e, KeyboardEvent::Pressed { .. } | KeyboardEvent::UnicodePressed(_));
        match e {
            KeyboardEvent::Pressed { code, extended, .. } | KeyboardEvent::Released { code, extended, .. } => say(json!({ "key": code, "far": extended, "down": down })),
            KeyboardEvent::UnicodePressed(c) | KeyboardEvent::UnicodeReleased(c) => say(json!({ "unicode": c, "down": down })),
            KeyboardEvent::Synchronize(f) => say(json!({ "sync": f.bits() })),
        }
        // Each key leaves a mark, as a letter would.
        if down { let mut s = self.0.lock().unwrap(); s.keys += 1; let n = s.keys; let x = (n * 10 % 600) as u16; s.paint(x, 300, 8, 16, 0x00ff_0000 | n * 7); }
    }
    fn mouse(&mut self, e: MouseEvent) { say(json!({ "mouse": format!("{e:?}") })); }
}

struct Door(Option<u32>);
impl ConnectionHandler for Door {
    fn logon_refusal(&mut self, _: std::net::SocketAddr) -> Option<NStatusCode> { self.0.map(NStatusCode) }
    fn on_connection_info(&mut self, i: &ConnectionInfo) { say(json!({ "client": i.client_name, "token": i.routing_token, "flags": format!("{:?}", i.client_info_flags), "look": format!("{:?}", i.performance_flags) })); }
    fn on_disconnected(&mut self, _: std::net::SocketAddr, _: Duration, _: Option<&ServerError>) -> PostConnectionAction { say(json!({ "gone": true })); PostConnectionAction::Continue }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let id = TlsIdentityCtx::init_from_paths(Path::new(&args[1]), Path::new(&args[2])).unwrap();
    let refuse = args.get(5).map(|c| u32::from_str_radix(c.trim_start_matches("0x"), 16).unwrap());
    let mut screen = Screen { size: (1280, 800), pixels: vec![], to: None, quiet: false, keys: 0 };
    screen.clear();
    let all = All(Arc::new(Mutex::new(screen)));
    let start = RdpServer::builder().with_addr(([127, 0, 0, 1], 0));
    let tls = id.make_acceptor().unwrap();
    let handler = if args[3] == "nla" { start.with_hybrid(tls, id.pub_key) } else { start.with_tls(tls) };
    let mut server = handler.with_input_handler(all.clone()).with_display_handler(all.clone()).with_connection_handler(Some(Box::new(Door(refuse)))).build();
    server.set_credentials(Some(Credentials { username: "tester".into(), password: "right".into(), domain: None }));
    let (handle, end) = (server.handle().clone(), server.error_info_disconnect_handle());
    let work = async {
        let port = loop { if let Ok(Some(a)) = handle.local_addr().await { break a.port(); } tokio::time::sleep(Duration::from_millis(5)).await; };
        say(json!({ "port": port }));
        let mut lines = BufReader::new(tokio::io::stdin()).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let v: Value = serde_json::from_str(&line).unwrap();
            let n = |k: &str, i: usize| v[k][i].as_u64().unwrap() as u16;
            let mut s = all.0.lock().unwrap();
            if v["size"].is_array() { s.size = (n("size", 0), n("size", 1)); s.clear(); let size = DesktopSize { width: s.size.0, height: s.size.1 }; if let Some(to) = &s.to { let _ = to.send(DisplayUpdate::Resize(size)); } }
            if v["paint"].is_array() { s.paint(n("paint", 0), n("paint", 1), n("paint", 2), n("paint", 3), v["paint"][4].as_u64().unwrap() as u32); }
            if let Some(q) = v["quiet"].as_bool() { s.quiet = q; }
            if let Some(why) = v["end"].as_str() { let _ = end.disconnect(ErrorInfo::ProtocolIndependentCode(match why { "taken" => Code::DisconnectedByOtherconnection, "restart" => Code::ServerReboot, _ => Code::None })); }
        }
    };
    tokio::select! { _ = server.run() => {}, () = work => {} }
}
