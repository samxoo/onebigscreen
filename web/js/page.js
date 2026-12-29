/** The room that everyone on a home network shares. Its link is just the address. */
export const HOME = 'home';

/** Puts the page from a `<template>` into `root` and returns its elements by their `data-ref`. */
export function open(id, root = document.body) {
  root.replaceChildren(document.getElementById(id).content.cloneNode(true));
  return refs(root);
}

/** @returns {Record<string, HTMLElement>} */
export const refs = (root) =>
  Object.fromEntries([...root.querySelectorAll('[data-ref]')].map((it) => [it.dataset.ref, it]));

/** What to call this device when it is missing from a photo. */
export function deviceName() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? 'Android phone' : 'Android tablet';
  if (/Mac/.test(agent)) return 'Mac';
  if (/Windows/.test(agent)) return 'Windows computer';
  return 'Computer';
}

/** The link with which others get into a room. */
export async function joinLink(room) {
  let origin = location.origin;
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    // Only this computer can use that address, so ask for the one that works for everyone.
    const { url } = await fetch('/api/lan').then((response) => response.json());
    origin = url ?? origin;
  }
  return room === HOME ? origin : `${origin}/r/${room}`;
}
