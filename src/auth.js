// Password hashing (crypto.scrypt) and session tokens.
const crypto = require('crypto');

const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 }; // ~32 MB memory per hash; stored in each hash, so older hashes still verify

function scrypt(password, salt, p = SCRYPT) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, p.keylen, { N: p.N, r: p.r, p: p.p, maxmem: 64 * 1024 * 1024 }, (err, key) => err ? reject(err) : resolve(key)));
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('hex'), key.toString('hex')].join('$');
}

async function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, saltHex, keyHex] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(keyHex, 'hex');
    const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), { N: +N, r: +r, p: +p, keylen: expected.length });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');

module.exports = { hashPassword, verifyPassword, newToken, hashToken };
