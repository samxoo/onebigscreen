/**
 * Sends the live screen of one computer to all others, from device to device. The server only
 * passes on the few messages it takes to connect them.
 *
 * Viewers ask, and the sender answers. That way it does not matter who joins when: a phone that
 * comes back simply asks again.
 */

/** Devices on different networks need help to find each other. No video goes through it. */
const NETWORK = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };
/** How far screens stay behind the sender, in ms. If all are equally late, nobody notices. */
const DELAY = 100;

const signal = (room, to, data) => room.send({ t: 'signal', to, data });

/** Prepares a connection that passes on its own addresses. */
function connect(room, to) {
  const peer = new RTCPeerConnection(NETWORK);
  peer.onicecandidate = ({ candidate }) => candidate && signal(room, to, { candidate });
  return peer;
}

const lost = (peer) => ['failed', 'closed'].includes(peer.connectionState);

/** Answers everyone who asks to watch. Returns a function that ends it. */
export function broadcast(room, stream) {
  const viewers = new Map();
  const answer = async ({ detail: { from, data } }) => {
    if (data.watch) {
      viewers.get(from)?.close();
      const peer = connect(room, from);
      viewers.set(from, peer);
      peer.onconnectionstatechange = () => {
        if (lost(peer) && viewers.get(from) === peer) viewers.delete(from);
      };
      for (const track of stream.getTracks()) peer.addTrack(track, stream);
      await peer.setLocalDescription();
      signal(room, from, { description: peer.localDescription });
    } else if (data.description) {
      await viewers.get(from)?.setRemoteDescription(data.description);
    } else if (data.candidate) {
      await viewers
        .get(from)
        ?.addIceCandidate(data.candidate)
        .catch(() => {});
    }
  };
  // Messages have to be handled in the order in which they came.
  let queue = Promise.resolve();
  const listen = (event) => (queue = queue.then(() => answer(event)).catch(console.warn));
  room.addEventListener('signal', listen);
  return () => {
    room.removeEventListener('signal', listen);
    viewers.forEach((peer) => peer.close());
    stream.getTracks().forEach((track) => track.stop());
  };
}

/** Asks to watch, again and again if need be. Returns a function that ends it. */
export function watch(room, from, onStream) {
  let peer = null;
  let asked = 0;
  const ask = () => {
    asked = performance.now();
    peer?.close();
    peer = null;
    signal(room, from, { watch: true });
  };
  const answer = async ({ detail }) => {
    if (detail.from !== from) return;
    const { description, candidate } = detail.data;
    if (description) {
      peer?.close();
      peer = connect(room, from);
      peer.ontrack = ({ streams, receiver }) => {
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = DELAY;
        onStream(streams[0]);
      };
      await peer.setRemoteDescription(description);
      await peer.setLocalDescription();
      signal(room, from, { description: peer.localDescription });
    } else if (candidate) {
      await peer?.addIceCandidate(candidate).catch(() => {});
    }
  };
  let queue = Promise.resolve();
  const listen = (event) => (queue = queue.then(() => answer(event)).catch(console.warn));
  room.addEventListener('signal', listen);
  ask();
  const timer = setInterval(() => {
    const waiting = !peer || lost(peer);
    if (waiting && performance.now() - asked > 2500) ask();
  }, 500);
  return () => {
    clearInterval(timer);
    room.removeEventListener('signal', listen);
    peer?.close();
  };
}
