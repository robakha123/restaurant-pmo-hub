'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const PREFIX = 'scrypt-v1';
const OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const FORMAT = /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/;
function normalizeCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9_-]{3,40}$/.test(code) ? code : null;
}
function validPassword(value) {
  return typeof value === 'string' && value.length >= 15 && value.length <= 128;
}
function isCredential(value) {
  return typeof value === 'string' && FORMAT.test(value);
}
async function hashPassword(password) {
  if (!validPassword(password)) throw new Error('Password must be 15–128 characters.');
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 32, OPTIONS);
  return [PREFIX, salt.toString('hex'), hash.toString('hex')].join('$');
}
// Fixed dummy value keeps unknown/reset-required accounts on the same KDF path.
const DUMMY = PREFIX + '$' + '00'.repeat(16) + '$' + '00'.repeat(32);
async function verifyPassword(password, stored) {
  if (!validPassword(password)) return false;
  const valid = isCredential(stored);
  const [, salt, expected] = (valid ? stored : DUMMY).split('$');
  const hash = await scrypt(password, Buffer.from(salt, 'hex'), 32, OPTIONS);
  return crypto.timingSafeEqual(hash, Buffer.from(expected, 'hex')) && valid;
}
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
module.exports = { normalizeCode, validPassword, hashPassword, verifyPassword, hashToken, isCredential };
