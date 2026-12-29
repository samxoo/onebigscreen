//! The interface through which a browser calls `onebigscreen-vision`.
//!
//! Everything crosses it as plain numbers, which keeps the module small and free of generated
//! glue code. `web/js/vision.js` is the other half. Only this and `crates/room-wasm` use `unsafe`.

use onebigscreen_vision::{Gray, Observation, Point, Size, WALL_HEIGHT, detect, solve};
use qrcode::{Color, QrCode};
use std::cell::RefCell;
use std::slice;

thread_local! {
    static REPLY: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}

/// Keeps a result until the next call and returns its address. The first number is the count of
/// those that follow.
fn reply(numbers: impl IntoIterator<Item = f64>) -> *const f64 {
    REPLY.with_borrow_mut(|reply| {
        reply.clear();
        reply.push(0.0);
        reply.extend(numbers);
        reply[0] = (reply.len() - 1) as f64;
        reply.as_ptr()
    })
}

/// Sets memory aside for the caller to fill. Pass it to [`release`] afterwards.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(bytes: usize) -> *mut f64 {
    let mut memory = Vec::with_capacity(bytes.div_ceil(size_of::<f64>()));
    let address = memory.as_mut_ptr();
    std::mem::forget(memory);
    address
}

/// Gives back memory from [`reserve`].
///
/// # Safety
/// `address` must come from `reserve(bytes)` and must not be used again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn release(address: *mut f64, bytes: usize) {
    // SAFETY: `reserve` made exactly this vector, and the caller gives up the address.
    drop(unsafe { Vec::from_raw_parts(address, 0, bytes.div_ceil(size_of::<f64>())) });
}

/// Finds the tags in an RGBA photo. Replies with ten numbers for each: the tag, its misread cells,
/// then `x` and `y` of its four corners.
///
/// # Safety
/// `rgba` must point to `width * height * 4` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn find_tags(rgba: *const u8, width: usize, height: usize) -> *const f64 {
    // SAFETY: guaranteed by the caller.
    let rgba = unsafe { slice::from_raw_parts(rgba, width * height * 4) };
    let (pixels, _) = rgba.as_chunks();
    let gray: Vec<u8> = pixels
        .iter()
        .map(|&[r, g, b, _]| {
            ((77 * u32::from(r) + 150 * u32::from(g) + 29 * u32::from(b)) >> 8) as u8
        })
        .collect();
    let found = Gray::new(&gray, width, height).map(|photo| detect(&photo)).unwrap_or_default();
    reply(found.iter().flat_map(|tag| {
        let corners = tag.corners.iter().flat_map(|corner| [corner.x, corner.y]);
        [f64::from(tag.tag), f64::from(tag.errors)].into_iter().chain(corners)
    }))
}

/// Works out where every screen sits.
///
/// Takes the number of screens, a width and a height for each, and then five numbers for each tag
/// corner: the screen, `x` and `y` on that screen, `x` and `y` in the photo. Replies with the
/// width and height of the wall and then eleven numbers for each screen: 0 if it was not found,
/// 1 if it lies flat, 2 if it is tilted; its error in photo pixels; and the nine numbers of its
/// map to the wall. Replies with nothing if there is no solution.
///
/// # Safety
/// `input` must point to `count` numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn place_screens(input: *const f64, count: usize) -> *const f64 {
    // SAFETY: guaranteed by the caller.
    let input = unsafe { slice::from_raw_parts(input, count) };
    let layout = input.split_first().and_then(|(&screens, rest)| {
        let (sizes, corners) = rest.split_at_checked(screens as usize * 2)?;
        let sizes: Vec<_> =
            sizes.as_chunks().0.iter().map(|&[width, height]| Size { width, height }).collect();
        let corners: Vec<_> = corners
            .as_chunks()
            .0
            .iter()
            .map(|&[screen, x, y, photo_x, photo_y]| Observation {
                screen: screen as usize,
                on_screen: Point::new(x, y),
                in_photo: Point::new(photo_x, photo_y),
            })
            .collect();
        solve(&sizes, &corners)
    });
    let Some(layout) = layout else { return reply([]) };
    let screens = layout.placements.iter().flat_map(|placement| {
        let mut numbers = [0.0; 11];
        if let Some(placement) = placement {
            numbers[0] = if placement.flat { 1.0 } else { 2.0 };
            numbers[1] = placement.error;
            numbers[2..].copy_from_slice(&placement.to_wall.0);
        }
        numbers
    });
    reply([layout.width, WALL_HEIGHT].into_iter().chain(screens))
}

/// Makes a QR code of a text. Replies with one number per module, row by row: 1 for black.
///
/// # Safety
/// `text` must point to `length` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qr_code(text: *const u8, length: usize) -> *const f64 {
    // SAFETY: guaranteed by the caller.
    let text = unsafe { slice::from_raw_parts(text, length) };
    let modules = QrCode::new(text).map(|code| code.into_colors()).unwrap_or_default();
    reply(modules.into_iter().map(|module| f64::from(u8::from(module == Color::Dark))))
}
