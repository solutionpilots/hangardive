// The way to a signed-in session: negotiation, TLS, the certificate, Network Level Authentication, and the rest of the handshake.
// Nothing about the person goes out before the certificate is known, and nothing weaker is taken instead: without Network Level Authentication there is no connection.
use crate::line::{Fail, Line, closed, fail, lost};
use ironrdp_connector::credssp::{CredsspAuth, CredsspSequence};
use ironrdp_connector::sspi::credssp::TsRequest;
use ironrdp_connector::sspi::generator::GeneratorState;
use ironrdp_connector::{ClientConnector, Config, ConnectionOutcome, ConnectionResult, ConnectorError, ConnectorErrorKind, Credentials, DesktopSize, Sequence, ServerName};
use ironrdp_core::WriteBuf;
use ironrdp_pdu::rdp::client_info::{PerformanceFlags, TimezoneInfo};
use ironrdp_pdu::rdp::server_error_info::{ErrorInfo, ProtocolIndependentCode as Code};
use ironrdp_pdu::{PduHint, gcc, nego, rdp::capability_sets as caps};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, ring, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName as Name, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, Error as TlsError, SignatureScheme};
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The size of HangarDive's own machines. Windows makes the session as large as it is asked to.
pub const SIZE: (u16, u16) = (1280, 800);

/// So much of one message is kept before the session stands.
const MOST: usize = 256 * 1024;

pub struct To {
    pub user: String,
    pub password: String,
    /// The certificate that the person has confirmed.
    pub print: Option<String>,
}

/// Any certificate passes here, as Windows makes its own. Who it is gets decided afterwards by its fingerprint. That the computer really has the key to it is checked here.
#[derive(Debug)]
struct Any(Arc<CryptoProvider>);
impl ServerCertVerifier for Any {
    fn verify_server_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &Name<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, TlsError> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, s: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(m, c, s, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, s: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(m, c, s, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// What has come and is not used yet: TLS as it came, and RDP out of it.
#[derive(Default)]
pub struct Come {
    pub raw: Vec<u8>,
    pub plain: Vec<u8>,
    /// Since when the record at the front of `raw` has been waiting for its end.
    pub part: Option<Instant>,
    /// The other side has said that nothing more comes. Everything before that is in `plain`.
    pub closed: bool,
}
impl Come {
    /// Opens every whole TLS record. A part of one stays in `raw`.
    pub fn open(&mut self, tls: &mut ClientConnection) -> Result<(), Fail> {
        let mut at = 0;
        while !self.closed && let Some(head) = self.raw.get(at..at + 5) {
            let end = at + 5 + usize::from(u16::from_be_bytes([head[3], head[4]]));
            let Some(mut record) = self.raw.get(at..end) else { break };
            at = end;
            while !record.is_empty() { if tls.read_tls(&mut record).map_err(|_| lost())? == 0 { return Err(lost()); } }
            self.closed = tls.process_new_packets().map_err(|_| lost())?.peer_has_closed();
            match tls.reader().read_to_end(&mut self.plain) {
                Err(e) if e.kind() != ErrorKind::WouldBlock => return Err(lost()),
                _ => {}
            }
        }
        self.raw.drain(..at);
        if self.closed { self.raw.clear(); }
        self.part = waiting(self.part, at > 0, !self.raw.is_empty());
        Ok(())
    }
}

/// Since when something begun waits for its end. `moved`: the last one is done, so what is there now is another one.
pub fn waiting(since: Option<Instant>, moved: bool, part: bool) -> Option<Instant> {
    part.then(|| since.filter(|_| !moved).unwrap_or_else(Instant::now))
}

/// The line during the handshake, when only one thread uses it.
struct Talk<'a> {
    line: &'a Line,
    tls: Option<ClientConnection>,
    come: Come,
    until: Instant,
}
impl Talk<'_> {
    fn more(&mut self) -> Result<(), Fail> {
        let mut part = [0; 16384];
        loop {
            if Instant::now() >= self.until { return Err(fail("server", "The computer stopped in the middle of an answer.")); }
            if !self.line.wait(250) { continue; }
            let Some(n) = self.line.take(&mut part)? else { continue };
            let into = if self.tls.is_some() { &mut self.come.raw } else { &mut self.come.plain };
            into.extend_from_slice(&part[..n]);
            return Ok(());
        }
    }
    fn flush(&mut self) -> Result<(), Fail> {
        let mut out = Vec::new();
        if let Some(tls) = &mut self.tls { while tls.wants_write() { tls.write_tls(&mut out).map_err(|_| lost())?; } }
        self.line.write(&out)
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), Fail> {
        match &mut self.tls {
            None => self.line.write(bytes),
            Some(tls) => { tls.writer().write_all(bytes).map_err(|_| lost())?; self.flush() }
        }
    }
    fn read(&mut self, hint: &dyn PduHint) -> Result<Vec<u8>, Fail> {
        loop {
            if let Some((_, n)) = hint.find_size(&self.come.plain).map_err(|_| odd())? && n <= self.come.plain.len() { return Ok(self.come.plain.drain(..n).collect()); }
            if self.come.closed { return Err(closed()); }
            // No message before the session is nearly as long as this.
            if self.come.plain.len() > MOST { return Err(odd()); }
            self.more()?;
            if let Some(tls) = &mut self.tls { self.come.open(tls)?; self.flush()?; }
        }
    }
    /// TLS 1.2 or 1.3, as rustls does nothing older.
    fn secure(&mut self) -> Result<Vec<u8>, Fail> {
        let weak = || fail("security", "This computer does not offer an encryption that HangarDive accepts. It needs TLS 1.2 or newer, as in Windows 10 and Windows Server 2016 or later.");
        #[expect(deprecated, reason = "Windows knows no post-quantum key exchange yet, and the other provider is several times as large")]
        let provider = Arc::new(ring::default_provider());
        let mut config = ClientConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().map_err(|_| weak())?
            .dangerous().with_custom_certificate_verifier(Arc::new(Any(provider))).with_no_client_auth();
        config.enable_sni = false;
        config.resumption = rustls::client::Resumption::disabled();
        let mut tls = ClientConnection::new(Arc::new(config), Name::try_from("computer").map_err(|_| weak())?).map_err(|_| weak())?;
        self.come.raw = std::mem::take(&mut self.come.plain);
        loop {
            let mut out = Vec::new();
            while tls.wants_write() { tls.write_tls(&mut out).map_err(|_| lost())?; }
            self.line.write(&out)?;
            if !tls.is_handshaking() { break; }
            let mut part = [0; 16384];
            if Instant::now() >= self.until { return Err(fail("server", "The computer stopped in the middle of an answer.")); }
            if !self.line.wait(250) { continue; }
            let Some(n) = self.line.take(&mut part).map_err(|_| weak())? else { continue };
            let mut rest = &part[..n];
            while !rest.is_empty() { if tls.read_tls(&mut rest).map_err(|_| weak())? == 0 { return Err(weak()); } }
            // An alert goes out as well, so that the other side knows why.
            if tls.process_new_packets().is_err() { let mut out = Vec::new(); let _ = tls.write_tls(&mut out); let _ = self.line.write(&out); return Err(weak()); }
        }
        let cert = tls.peer_certificates().and_then(|all| all.first()).ok_or_else(weak)?.to_vec();
        self.tls = Some(tls);
        Ok(cert)
    }
}

/// As `[BitConverter]::ToString` writes it in PowerShell, so that it can be compared by eye.
fn print(cert: &[u8]) -> String {
    Sha256::digest(cert).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join("-")
}

fn odd() -> Fail {
    fail("server", "What answers there is no Remote Desktop, or one that HangarDive does not know.")
}
fn unsafe_sign_in() -> Fail {
    fail("security", "This computer does not offer Network Level Authentication. HangarDive signs in only with it, so that nobody in between gets the password. Switch it on in the Remote Desktop settings of Windows.")
}

/// Why the computer ended the session. None: it only says that all is well.
pub fn ended(e: ErrorInfo) -> Option<Fail> {
    Some(match e {
        ErrorInfo::ProtocolIndependentCode(c) => match c {
            Code::None => return None,
            Code::DisconnectedByOtherconnection => fail("taken", "Somebody else has signed in to this computer and taken over its screen. Continue takes it back."),
            Code::RpcInitiatedDisconnect | Code::RpcInitiatedDisconnectByuser => fail("lost", "The connection was ended on the computer itself."),
            Code::RpcInitiatedLogoff | Code::LogoffByUser => fail("lost", "The account was signed out on the computer."),
            Code::IdleTimeout | Code::LogonTimeout => fail("lost", "The computer ended the connection because its time was up."),
            Code::ServerDeniedConnection | Code::ServerInsufficientPrivileges => denied(),
            Code::ServerShutdown => fail("lost", "The computer is shutting down."),
            Code::ServerReboot => fail("lost", "The computer is restarting."),
            _ => lost(),
        },
        ErrorInfo::ProtocolIndependentLicensingCode(_) => fail("server", "The computer has no license left for a Remote Desktop session."),
        _ => lost(),
    })
}
fn denied() -> Fail {
    fail("denied", "This account may not use Remote Desktop on this computer. Add it to the Remote Desktop users in the Windows settings.")
}

fn wrong(e: &ConnectorError) -> Fail {
    match e.kind() {
        ConnectorErrorKind::AccessDenied => denied(),
        ConnectorErrorKind::EntraAuth(_) => fail("security", "This computer only takes a sign-in through Microsoft Entra, which HangarDive does not do."),
        ConnectorErrorKind::Negotiation(n) if n.code() == nego::FailureCode::ENTRA_AUTH_REQUIRED_BY_SERVER => fail("security", "This computer only takes a sign-in through Microsoft Entra, which HangarDive does not do."),
        ConnectorErrorKind::Negotiation(_) => unsafe_sign_in(),
        ConnectorErrorKind::Credssp(e) => account(e.nstatus.map_or(0, |n| n.0)),
        // The library names the reason the computer gave only in a text, made of its own words for each code.
        ConnectorErrorKind::Reason(text) => [Code::DisconnectedByOtherconnection, Code::ServerDeniedConnection, Code::ServerInsufficientPrivileges, Code::ServerShutdown, Code::ServerReboot].into_iter()
            .map(ErrorInfo::ProtocolIndependentCode).find(|c| text.contains(&*c.description())).and_then(ended).unwrap_or_else(odd),
        _ => odd(),
    }
}
/// What Windows answers to a name and password it does not take.
fn account(status: u32) -> Fail {
    fail("password", match status {
        0xc000_0234 => "This account is locked for now, because of too many wrong passwords.",
        0xc000_0072 => "This account is switched off on the computer.",
        0xc000_0071 | 0xc000_0224 => "The password of this account has expired. Sign in on the computer itself and set a new one.",
        0xc000_0193 => "This account has expired.",
        0xc000_006e => "Windows does not let this account sign in from elsewhere. An account without a password cannot.",
        0xc000_006f | 0xc000_0070 | 0xc000_015b => "Windows does not let this account sign in at this time, from here, or in this way.",
        0xc000_005e => "The computer could not reach the server that knows this account.",
        _ => "The computer did not accept this user name and password.",
    })
}

fn config(to: &To) -> Config {
    // "DOMAIN\name", or "name@domain", which goes along as it is. A dot stands for the computer itself.
    let (domain, username) = to.user.split_once('\\').map_or((None, to.user.as_str()), |(d, u)| (Some(d).filter(|d| !d.is_empty() && *d != "."), u));
    #[expect(deprecated, reason = "every field has to be there")]
    Config {
        credentials: Credentials::UsernamePassword { username: username.into(), password: to.password.clone() },
        domain: domain.map(Into::into),
        enable_tls: false,
        enable_credssp: true,
        enable_standard_rdp_security: false,
        // Without this the name of the account would go out in the very first message, which nothing protects yet.
        request_data: Some(nego::NegoRequestData::cookie("user".into())),
        desktop_size: DesktopSize { width: SIZE.0, height: SIZE.1 },
        keyboard_type: gcc::KeyboardType::IBM_ENHANCED,
        keyboard_subtype: 0,
        keyboard_functional_keys_count: 12,
        keyboard_layout: 0x409, // US, as keys go out by their place on it
        connection_type: gcc::ConnectionType::Lan,
        client_name: "HangarDive".into(),
        performance_flags: PerformanceFlags::DISABLE_WALLPAPER | PerformanceFlags::DISABLE_FULLWINDOWDRAG | PerformanceFlags::DISABLE_MENUANIMATIONS | PerformanceFlags::DISABLE_CURSOR_SHADOW | PerformanceFlags::ENABLE_FONT_SMOOTHING,
        // Plain pictures without loss, and no sound. Clipboard, drives and printers are channels of their own, and none is ever opened.
        bitmap: None,
        compression_type: None,
        support_dyn_vc_gfx_protocol: false,
        audio_playback_mode: Some(ironrdp_connector::AudioPlaybackMode::Disabled),
        enable_audio_playback: false,
        enable_audio_capture: false,
        redirect_multiple_audio_devices: false,
        enable_server_pointer: false,
        pointer_software_rendering: false,
        monitor_layout: None,
        desktop_scale_factor: 0,
        desktop_physical_size: None,
        desktop_orientation: None,
        device_scale_factor: None,
        monitor_extended_layout: None,
        relative_mouse_input: false,
        client_build: 0,
        ime_file_name: String::new(),
        dig_product_id: String::new(),
        client_dir: String::new(),
        alternate_shell: String::new(),
        work_dir: String::new(),
        remote_application_mode: false,
        rail_support_level: caps::RailSupportLevel::empty(),
        platform: caps::MajorPlatformType::MACINTOSH,
        hardware_id: None,
        autologon: false,
        license_cache: None,
        timezone_info: TimezoneInfo::default(),
        dynamic_time_zone: None,
        multitransport_flags: None,
        rdp_version: gcc::RdpVersion::V5_PLUS,
    }
}

/// Everything up to a session that sends pictures.
pub fn sign_in(line: &Line, to: &To) -> Result<(ConnectionResult, ClientConnection, Come), Fail> {
    let mut talk = Talk { line, tls: None, come: Come::default(), until: Instant::now() + Duration::from_secs(20) };
    let mut rdp = ClientConnector::new(config(to), SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)));
    let mut out = WriteBuf::new();
    while !rdp.should_perform_security_upgrade() { step(&mut talk, &mut rdp, &mut out).map_err(|f| if f.code == "lost" { odd() } else { f })?; }
    let cert = talk.secure()?;
    let print = print(&cert);
    if to.print.as_deref() != Some(&print) {
        line.close();
        return Err(Fail { print: Some(print), ..if to.print.is_some() { fail("certificate", "This computer shows another certificate than the one you confirmed. Somebody may be in between, or Windows has made a new one, as it does twice a year. Nothing was sent to it. To go on, end the job and test the connection again in the settings.") } else { fail("certificate", "The certificate of this computer is not confirmed yet.") } });
    }
    rdp.mark_security_upgrade_as_done();
    nla(&mut talk, &mut rdp, &cert, &mut out)?;
    let result = loop {
        if rdp.should_perform_multitransport() {
            out.clear();
            rdp.skip_multitransport(&mut out).map_err(|e| wrong(&e))?;
            talk.write(out.filled())?;
            continue;
        }
        step(&mut talk, &mut rdp, &mut out)?;
        match rdp.state.take_outcome() {
            Some(ConnectionOutcome::Connected(r)) => break r,
            Some(ConnectionOutcome::Redirected(_)) => return Err(fail("server", "This computer passes the connection on to another one. HangarDive only connects to the computer itself.")),
            None => {}
        }
    };
    Ok((result, talk.tls.ok_or_else(lost)?, talk.come))
}

fn step(talk: &mut Talk<'_>, rdp: &mut ClientConnector, out: &mut WriteBuf) -> Result<(), Fail> {
    out.clear();
    match rdp.next_pdu_hint() {
        Some(hint) => { let pdu = talk.read(hint)?; rdp.step(&pdu, None, out) }
        None => rdp.step_no_input(out),
    }.map_err(|e| wrong(&e))?;
    talk.write(out.filled())
}

/// Network Level Authentication: both sides prove that they know the password, bound to the key of this very TLS connection. Only then the password itself goes out.
fn nla(talk: &mut Talk<'_>, rdp: &mut ClientConnector, cert: &[u8], out: &mut WriteBuf) -> Result<(), Fail> {
    if !rdp.should_perform_credssp() { return Err(unsafe_sign_in()); }
    let key = <x509_cert::Certificate as x509_cert::der::Decode>::from_der(cert).ok().and_then(|c| c.tbs_certificate().subject_public_key_info().subject_public_key.as_bytes().map(<[u8]>::to_vec)).ok_or_else(odd)?;
    let (mut sequence, mut ask) = CredsspSequence::init_for_connector(rdp, ServerName::new("computer"), key, CredsspAuth::Ntlm).map_err(|_| fail("password", "This is no user name that Windows knows."))?;
    loop {
        let state = match sequence.process_ts_request(ask).start() {
            GeneratorState::Completed(state) => state.map_err(|e| account(e.nstatus.map_or(0, |n| n.0)))?,
            GeneratorState::Suspended(_) => return Err(odd()), // would ask another server, which NTLM never does
        };
        out.clear();
        sequence.handle_process_result(state, out).map_err(|e| wrong(&e))?;
        talk.write(out.filled())?;
        let Some(hint) = sequence.next_pdu_hint() else { break };
        // Some servers only hang up when the password is wrong.
        let pdu = talk.read(hint).map_err(|f| if f.code == "lost" { account(0) } else { f })?;
        // Versions before 5 can be tricked by somebody in between (CVE-2018-0886).
        if TsRequest::from_buffer(&pdu).is_ok_and(|r| r.version < 5) { return Err(fail("security", "The sign-in of this computer is too old to be safe. Install the Windows updates on it.")); }
        match sequence.decode_server_message(&pdu).map_err(|e| wrong(&e))? {
            Some(next) => ask = next,
            None => break,
        }
    }
    rdp.complete_credssp(sequence).map_err(|e| wrong(&e))
}
