// server/lib/login-limit.js — a limit on wrong passwords and login codes.
//
// Five wrong tries from one address and that address waits fifteen minutes.
// Counted per address, so a stranger guessing can't lock the real person out.
// Kept in memory: a restart clears it.

const MAX_TRIES = 5;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * The visitor's address. Through the Cloudflare tunnel every connection comes
 * from cloudflared, so the real one is in CF-Connecting-IP. An IPv6 visitor
 * usually has a whole /64 to pick from, so those count as one address.
 */
function clientKey(req) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').trim();
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...gap, ...right].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

class LoginLimit {
  constructor(maxTries = MAX_TRIES) {
    this.maxTries = maxTries;
    this.failures = new Map(); // address -> times of recent wrong tries
  }

  recent(key, now) {
    return (this.failures.get(key) || []).filter((t) => now - t < WINDOW_MS);
  }

  /** Seconds this address still has to wait, or 0 if it may try. */
  wait(key, now = Date.now()) {
    const times = this.recent(key, now);
    return times.length < this.maxTries ? 0 : Math.ceil((times[0] + WINDOW_MS - now) / 1000);
  }

  fail(key, now = Date.now()) {
    for (const k of this.failures.keys()) if (!this.recent(k, now).length) this.failures.delete(k);
    this.failures.set(key, [...this.recent(key, now), now]);
  }

  clear(key) {
    this.failures.delete(key);
  }
}

/** What to tell someone who has to wait. */
function waitMessage(seconds, what = 'passwords') {
  const minutes = Math.ceil(seconds / 60);
  return `Too many wrong ${what}. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

export { LoginLimit, clientKey, waitMessage, MAX_TRIES, WINDOW_MS };
