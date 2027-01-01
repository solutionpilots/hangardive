// The picture of the other screen, and JPEG by macOS itself, in the same quality as for the other computers.
use ironrdp_pdu::geometry::InclusiveRectangle as Rect;
use std::ffi::{c_char, c_void};
use std::ptr::null;

/// Blue, green, red and one byte nobody looks at, for each pixel.
#[derive(Clone, Default)]
pub struct Canvas {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
}
impl Canvas {
    pub fn new(width: usize, height: usize) -> Canvas {
        Canvas { width, height, pixels: vec![0; width * height * 4] }
    }
    /// Takes over this part of a picture of the same size. true: something looks different now.
    pub fn take(&mut self, from: &[u8], r: &Rect) -> bool {
        let mut new = false;
        for (at, end) in rows(r, self.width, self.height) {
            let (old, now) = (&mut self.pixels[at * 4..end * 4], &from[at * 4..end * 4]);
            if old != now { old.copy_from_slice(now); new = true; }
        }
        new
    }
}
fn rows(r: &Rect, width: usize, height: usize) -> impl Iterator<Item = (usize, usize)> + use<> {
    let (left, right, top, bottom) = (usize::from(r.left), (usize::from(r.right) + 1).min(width), usize::from(r.top), (usize::from(r.bottom) + 1).min(height));
    (top..bottom).filter(move |_| left < right).map(move |y| (y * width + left, y * width + right))
}

/// Which parts of the screen have come since it was asked for as a whole.
pub struct Cover {
    width: usize,
    height: usize,
    seen: Vec<bool>,
    missing: usize,
}
impl Cover {
    pub fn new(width: usize, height: usize) -> Cover {
        Cover { width, height, seen: vec![false; width * height], missing: width * height }
    }
    pub fn add(&mut self, r: &Rect) {
        for (at, end) in rows(r, self.width, self.height) {
            for p in &mut self.seen[at..end] { if !std::mem::replace(p, true) { self.missing -= 1; } }
        }
    }
    pub fn whole(&self) -> bool {
        self.missing == 0
    }
}

type Ref = *const c_void;
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
    fn CFRelease(r: Ref);
    fn CFDataCreate(a: Ref, bytes: *const u8, n: isize) -> Ref;
    fn CFDataCreateMutable(a: Ref, n: isize) -> Ref;
    fn CFDataGetBytePtr(d: Ref) -> *const u8;
    fn CFDataGetLength(d: Ref) -> isize;
    fn CFStringCreateWithCString(a: Ref, s: *const c_char, encoding: u32) -> Ref;
    fn CFNumberCreate(a: Ref, kind: isize, value: *const c_void) -> Ref;
    fn CFDictionaryCreate(a: Ref, keys: *const Ref, values: *const Ref, n: isize, k: Ref, v: Ref) -> Ref;
}
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    static kCGColorSpaceSRGB: Ref;
    fn CGColorSpaceCreateWithName(name: Ref) -> Ref;
    fn CGDataProviderCreateWithCFData(data: Ref) -> Ref;
    fn CGImageCreate(w: usize, h: usize, bits: usize, pixel: usize, row: usize, space: Ref, info: u32, from: Ref, decode: *const f64, smooth: bool, intent: i32) -> Ref;
}
#[link(name = "ImageIO", kind = "framework")]
unsafe extern "C" {
    static kCGImageDestinationLossyCompressionQuality: Ref;
    fn CGImageDestinationCreateWithData(data: Ref, kind: Ref, n: usize, options: Ref) -> Ref;
    fn CGImageDestinationAddImage(to: Ref, image: Ref, options: Ref);
    fn CGImageDestinationFinalize(to: Ref) -> bool;
}
/// Lets go of what macOS made, in every case.
struct Own(Ref);
impl Own {
    fn new(r: Ref) -> Option<Own> { (!r.is_null()).then_some(Own(r)) }
}
impl Drop for Own {
    // SAFETY: made by a Create function, never null, and let go of only here.
    fn drop(&mut self) { unsafe { CFRelease(self.0) } }
}

pub fn jpeg(c: &Canvas) -> Option<Vec<u8>> {
    if c.width == 0 || c.height == 0 || c.pixels.len() != c.width * c.height * 4 { return None; }
    // SAFETY: each object is checked before it is used and lives until the end. CFDataCreate copies the pixels, whose length is checked above.
    unsafe {
        let data = Own::new(CFDataCreate(null(), c.pixels.as_ptr(), c.pixels.len() as isize))?;
        let from = Own::new(CGDataProviderCreateWithCFData(data.0))?;
        let space = Own::new(CGColorSpaceCreateWithName(kCGColorSpaceSRGB))?;
        let image = Own::new(CGImageCreate(c.width, c.height, 8, 32, c.width * 4, space.0, 2 << 12 | 6, from.0, null(), false, 0))?; // 32 bits little-endian, the first one skipped: B G R x in memory
        let out = Own::new(CFDataCreateMutable(null(), 0))?;
        let kind = Own::new(CFStringCreateWithCString(null(), c"public.jpeg".as_ptr(), 0x0800_0100))?; // UTF-8
        let to = Own::new(CGImageDestinationCreateWithData(out.0, kind.0, 1, null()))?;
        let quality = Own::new(CFNumberCreate(null(), 13, (&raw const QUALITY).cast()))?; // 13: a double
        let options = Own::new(CFDictionaryCreate(null(), &raw const kCGImageDestinationLossyCompressionQuality, &raw const quality.0, 1, &raw const kCFTypeDictionaryKeyCallBacks, &raw const kCFTypeDictionaryValueCallBacks))?;
        CGImageDestinationAddImage(to.0, image.0, options.0);
        if !CGImageDestinationFinalize(to.0) { return None; }
        Some(std::slice::from_raw_parts(CFDataGetBytePtr(out.0), CFDataGetLength(out.0) as usize).to_vec())
    }
}
static QUALITY: f64 = 0.9;
