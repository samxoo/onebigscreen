//! The interface through which `worker/party.js` calls `onebigscreen-room`.
//!
//! One instance of this module is one room. Texts go in and out as UTF-8 in its memory.

use onebigscreen_room::{Outgoing, Party, Seat};
use serde::Serialize;
use std::cell::RefCell;
use std::ptr;

thread_local! {
    static PARTY: RefCell<Party> = RefCell::new(Party::new(0.0));
    static REPLY: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// The answer to most calls.
#[derive(Serialize)]
struct Answer {
    seat: Option<Seat>,
    /// Pairs of a recipient, or nothing for everyone, and a text.
    send: Vec<Outgoing>,
    /// Whether the party has to be saved again.
    changed: bool,
}

/// Keeps a text until the next call and returns its address. Its length comes first, in four
/// bytes.
fn reply<T: Serialize>(value: &T) -> *const u8 {
    let text = serde_json::to_vec(value).expect("plain data");
    REPLY.with_borrow_mut(|reply| {
        reply.clear();
        reply.extend((text.len() as u32).to_le_bytes());
        reply.extend(text);
        reply.as_ptr()
    })
}

fn act(action: impl FnOnce(&mut Party, &mut Vec<Outgoing>) -> Option<Seat>) -> *const u8 {
    let mut send = Vec::new();
    let (seat, changed) = PARTY.with_borrow_mut(|party| {
        let seat = action(party, &mut send);
        (seat, party.take_changed())
    });
    reply(&Answer { seat, send, changed })
}

/// Sets memory aside for a text. The next call that takes one gives it back.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(bytes: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; bytes].into_boxed_slice()).cast()
}

/// # Safety
/// `text` must come from `reserve(bytes)` and must not be used again.
unsafe fn take(text: *mut u8, bytes: usize) -> Box<[u8]> {
    // SAFETY: `reserve` made exactly this box, and the caller gives it up.
    unsafe { Box::from_raw(ptr::slice_from_raw_parts_mut(text, bytes)) }
}

/// Starts a new party, or goes on with a saved one if there is a text.
///
/// # Safety
/// See [`take`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn start(saved: *mut u8, bytes: usize, now: f64) {
    // SAFETY: guaranteed by the caller.
    let saved = unsafe { take(saved, bytes) };
    PARTY.set(serde_json::from_slice(&saved).unwrap_or_else(|_| Party::new(now)));
}

/// Lets a device in. `hello` is the first message it sent.
///
/// # Safety
/// See [`take`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn join(hello: *mut u8, bytes: usize) -> *const u8 {
    // SAFETY: guaranteed by the caller.
    let hello = unsafe { take(hello, bytes) };
    act(|party, out| party.join(serde_json::from_slice(&hello).ok()?, out))
}

/// Takes in a later message.
///
/// # Safety
/// See [`take`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hear(id: u32, message: *mut u8, bytes: usize, now: f64) -> *const u8 {
    // SAFETY: guaranteed by the caller.
    let message = unsafe { take(message, bytes) };
    act(|party, out| {
        party.hear(id, serde_json::from_slice(&message).ok()?, now, out);
        None
    })
}

/// Says goodbye to a device.
#[unsafe(no_mangle)]
pub extern "C" fn leave(id: u32, session: f64, now: f64) -> *const u8 {
    act(|party, out| {
        party.leave(Seat { id, session: session as u64 }, now, out);
        None
    })
}

/// Everything there is to know, for [`start`].
#[unsafe(no_mangle)]
pub extern "C" fn save() -> *const u8 {
    PARTY.with_borrow(reply::<Party>)
}
