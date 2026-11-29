// Join codes (made by server.py): the host's network address, port and the
// world's secret, written as XXXXX-XXXXX-XXXXX.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function onlineCode(text) {
  const code = text.trim().toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === 7 && [...code].every((c) => ALPHABET.includes(c)) &&
    /[0-9]/.test(code) && /[A-Z]/.test(code) ? code : '';
}

export function onlineRoom(pathname) {
  return onlineCode(pathname.match(/^\/([^/]{7})\/?$/)?.[1] || '');
}

// Only home-network and private-VPN addresses are accepted, so a code can't
// send someone's browser to an arbitrary website.
function isPrivate([a, b]) {
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || // Tailscale
    a === 25 || a === 26; // Hamachi, Radmin VPN
}

export function decodeCode(text, { allowAnyAddress = false } = {}) {
  const clean = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 15 || [...clean].some((c) => !ALPHABET.includes(c))) return null;
  let value = 0n;
  for (const c of clean) value = (value << 5n) | BigInt(ALPHABET.indexOf(c));
  const check = Number(value & 7n);
  value >>= 3n;
  if (value >> 72n) return null;
  const raw = [];
  for (let i = 8; i >= 0; i--) raw.push(Number((value >> BigInt(i * 8)) & 255n));
  if ((raw.reduce((s, n) => s + n, 0) & 7) !== check) return null;
  if (!allowAnyAddress && !isPrivate(raw)) return null;
  const port = raw[4] * 256 + raw[5];
  if (!port) return null;
  return {
    address: raw.slice(0, 4).join('.'),
    port,
    secret: raw.slice(6).map((n) => n.toString(16).padStart(2, '0')).join(''),
    code: clean.match(/.{5}/g).join('-')
  };
}
