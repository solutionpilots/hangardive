// The TCP connection to the computer: every read and write has a limit in time, so nothing here waits for ever. The counterpart of Sources/remote/Line.swift.
use std::io::{Error, ErrorKind};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// What went wrong, in our own words: nothing that the other computer says ends up in them.
#[derive(Debug, Clone)]
pub struct Fail {
    pub code: &'static str,
    pub why: String,
    /// With "certificate": the one the computer showed.
    pub print: Option<String>,
}
pub fn fail(code: &'static str, why: impl Into<String>) -> Fail {
    Fail { code, why: why.into(), print: None }
}
pub fn lost() -> Fail {
    fail("lost", "The connection to the computer was lost.")
}

pub fn closed() -> Fail {
    fail("lost", "The computer closed the connection.")
}

pub struct Line {
    tcp: TcpStream,
    /// Stop was pressed: a write that is stuck then goes on trying, as the keys are let go behind it. The process ends soon anyway.
    pub ending: AtomicBool,
}

impl Line {
    /// Tries every address of the name, IPv4 and IPv6.
    pub fn open(host: &str, port: u16, local: bool) -> Result<Line, Fail> {
        let all: Vec<SocketAddr> = (host, port).to_socket_addrs().map_err(|_| fail("unreachable", "There is no computer with this name or address."))?.collect();
        let mut last: Option<Error> = None;
        for to in all {
            match TcpStream::connect_timeout(&to, Duration::from_secs(8)) {
                Ok(tcp) => {
                    // `local`: the person was told that the address is on this Mac, so it has to be.
                    if local && !tcp.peer_addr().is_ok_and(|a| a.ip().to_canonical().is_loopback()) {
                        return Err(fail("unreachable", "This address does not lead to this Mac itself. Enter the address of the other computer."));
                    }
                    let line = Line { tcp, ending: AtomicBool::new(false) };
                    line.set();
                    return Ok(line);
                }
                Err(e) => last = Some(e),
            }
        }
        Err(match last.as_ref().and_then(Error::raw_os_error) {
            Some(libc::ECONNREFUSED) => fail("refused", format!("Nothing answers on port {port} of this computer. Check that Remote Desktop is on there, and the port.")),
            Some(libc::EHOSTUNREACH | libc::ENETUNREACH | libc::EHOSTDOWN | libc::EPERM | libc::EACCES) => fail("unreachable", "This computer cannot be reached. Check the address and the network, and that macOS allows HangarDive in System Settings, Privacy & Security, Local Network."),
            _ => fail("unreachable", "This computer does not answer. Check the address, the network and whether the computer is on."),
        })
    }

    fn option(&self, level: i32, name: i32, value: i32) {
        // SAFETY: a valid descriptor and an int of the size given.
        unsafe { libc::setsockopt(self.tcp.as_raw_fd(), level, name, (&raw const value).cast(), 4) };
    }
    fn set(&self) {
        let _ = self.tcp.set_nodelay(true);
        // A computer that is gone without a word is noticed after 14 seconds.
        self.option(libc::SOL_SOCKET, libc::SO_KEEPALIVE, 1);
        self.option(libc::IPPROTO_TCP, libc::TCP_KEEPALIVE, 5);
        self.option(libc::IPPROTO_TCP, libc::TCP_KEEPINTVL, 3);
        self.option(libc::IPPROTO_TCP, libc::TCP_KEEPCNT, 3);
        // A write wakes up this often, to look whether its time is over.
        let _ = self.tcp.set_write_timeout(Some(Duration::from_secs(1)));
    }

    /// Waits until something can be read. false: nothing came within this time.
    pub fn wait(&self, ms: i32) -> bool {
        let mut p = libc::pollfd { fd: self.tcp.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: one pollfd that lives through the call.
        unsafe { libc::poll(&raw mut p, 1, ms) > 0 }
    }
    /// What is there right now, without waiting. None: nothing.
    pub fn take(&self, into: &mut [u8]) -> Result<Option<usize>, Fail> {
        // SAFETY: the buffer is ours and as long as said.
        let n = unsafe { libc::recv(self.tcp.as_raw_fd(), into.as_mut_ptr().cast(), into.len(), libc::MSG_DONTWAIT) };
        match n {
            1.. => Ok(Some(n as usize)),
            0 => Err(closed()),
            _ => match Error::last_os_error().kind() {
                ErrorKind::Interrupted | ErrorKind::WouldBlock => Ok(None),
                _ => Err(lost()),
            },
        }
    }
    pub fn write(&self, bytes: &[u8]) -> Result<(), Fail> {
        let (mut at, mut end) = (0, Instant::now() + Duration::from_secs(5));
        while at < bytes.len() {
            match std::io::Write::write(&mut &self.tcp, &bytes[at..]) {
                Ok(n) if n > 0 => (at, end) = (at + n, Instant::now() + Duration::from_secs(5)),
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) && (Instant::now() < end || self.ending.load(Ordering::Relaxed)) => {}
                _ => return Err(lost()),
            }
        }
        Ok(())
    }

    fn unsent(&self) -> Option<i32> {
        let (mut left, mut n) = (0i32, 4);
        // SAFETY: an int and its size.
        (unsafe { libc::getsockopt(self.tcp.as_raw_fd(), libc::SOL_SOCKET, libc::SO_NWRITE, (&raw mut left).cast(), &raw mut n) } == 0).then_some(left)
    }
    /// Waits until the other end has everything that was sent. With a tunnel that is the end of the tunnel on this Mac.
    pub fn arrived(&self, ms: u64, off: impl Fn() -> bool) -> bool {
        let end = Instant::now() + Duration::from_millis(ms);
        loop {
            match self.unsent() {
                Some(0) => return true,
                None => return false,
                _ if off() || Instant::now() >= end => return false,
                _ => std::thread::sleep(Duration::from_micros(500)),
            }
        }
    }
    /// Nothing is on its way that is known here: all that was sent has arrived, and nothing has come that was not read yet.
    pub fn silent(&self) -> bool {
        let mut come = 0i32;
        // SAFETY: FIONREAD writes one int.
        unsafe { libc::ioctl(self.tcp.as_raw_fd(), libc::FIONREAD, &raw mut come) == 0 && come == 0 && self.unsent() == Some(0) }
    }
    pub fn close(&self) {
        let _ = self.tcp.shutdown(std::net::Shutdown::Both);
    }
}
