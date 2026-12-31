import { createHash, createPublicKey, randomBytes, randomUUID, scrypt, timingSafeEqual, verify } from 'node:crypto';
import { promisify } from 'node:util';
import { PublicKey } from '@solana/web3.js';
import { z } from 'zod';
import { transaction } from './database.mjs';
import { ApiError } from './errors.mjs';

const sessionDuration = 30 * 24 * 60 * 60 * 1000;
const challengeDuration = 5 * 60 * 1000;
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const credentials = z.object({
  username: z.string().trim().regex(/^[\w-]{3,32}$/),
  password: z.string().min(12).max(128),
});
const walletAddress = z.object({ address: z.string().min(32).max(44) });
const signedChallenge = z.object({ id: z.string().uuid(), signature: z.string().regex(/^[a-f0-9]{128}$/) });
const deriveKey = promisify(scrypt);
const dummySalt = randomBytes(16).toString('hex');
const ed25519Spki = Buffer.from('302a300506032b6570032100', 'hex');

function parse(schema, body, code) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(400, code);
  return parsed.data;
}

export function accountStore(db, config) {
  const cookie = config.secureCookie ? '__Host-thronos_chess' : 'thronos_chess';
  const attributes = `; Path=/; HttpOnly; SameSite=Lax${config.secureCookie ? '; Secure' : ''}`;
  const byLogin = db.prepare('SELECT * FROM accounts WHERE login = ?');
  const insertAccount = db.prepare('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?, ?)');
  const insertSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const cleanSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const cleanChallenges = db.prepare('DELETE FROM wallet_challenges WHERE expires_at <= ?');
  const lookup = db.prepare(`SELECT accounts.id, accounts.name FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE token_hash = ? AND expires_at > ?`);
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const rateLimits = new Map();
  let runningDerivations = 0;

  function limit(key, maximum) {
    const now = Date.now();
    const entry = rateLimits.get(key);
    if (entry?.until > now) {
      entry.count += 1;
      if (entry.count > maximum) throw new ApiError(429, 'rate_limited');
      return;
    }
    if (rateLimits.size >= 4096) {
      for (const [id, value] of rateLimits) if (value.until <= now) rateLimits.delete(id);
      if (rateLimits.size >= 4096) throw new ApiError(429, 'rate_limited');
    }
    rateLimits.set(key, { count: 1, until: now + 5 * 60_000 });
  }

  function sessionHash(req) {
    const entry = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookie}=`));
    const token = entry?.slice(cookie.length + 1);
    return token && /^[\w-]{43}$/.test(token) ? tokenHash(token) : null;
  }

  function authenticate(req, account) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const old = sessionHash(req);
    transaction(db, () => {
      cleanSessions.run(now);
      if (old) deleteSession.run(old);
      insertSession.run(tokenHash(token), account.id, now + sessionDuration);
    });
    return { user: { id: account.id, name: account.name },
      cookie: `${cookie}=${token}${attributes}; Max-Age=${sessionDuration / 1000}` };
  }

  return {
    current(req) {
      const hash = sessionHash(req);
      return hash ? lookup.get(hash, Date.now()) ?? null : null;
    },
    logout(req) {
      const hash = sessionHash(req);
      if (hash) deleteSession.run(hash);
      return `${cookie}=${attributes}; Max-Age=0`;
    },
    async password(req, body, register) {
      if (config.loginMode === 'wallet') throw new ApiError(403, 'login_disabled');
      limit(`password:${req.socket.remoteAddress}`, 100);
      const { username, password } = parse(credentials, body, 'invalid_credentials');
      const login = `password:${username.toLowerCase()}`;
      limit(login, 12);
      const account = byLogin.get(login);
      const [salt, stored] = register || !account ? [register ? randomBytes(16).toString('hex') : dummySalt, null]
        : account.password.split(':');
      if (runningDerivations >= 8) throw new ApiError(429, 'rate_limited');
      runningDerivations += 1;
      let key;
      try {
        key = await deriveKey(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      } finally {
        runningDerivations -= 1;
      }
      if (register) {
        const created = { id: randomUUID(), name: username };
        if (!insertAccount.run(created.id, login, username, `${salt}:${key.toString('hex')}`).changes) {
          throw new ApiError(409, 'username_taken');
        }
        return authenticate(req, created);
      }
      if (!stored || !timingSafeEqual(key, Buffer.from(stored, 'hex'))) throw new ApiError(401, 'invalid_credentials');
      return authenticate(req, account);
    },
    challenge(req, body, origin) {
      if (config.loginMode === 'password') throw new ApiError(403, 'login_disabled');
      limit(`challenge:${req.socket.remoteAddress}`, 100);
      const { address } = parse(walletAddress, body, 'invalid_wallet');
      try {
        if (new PublicKey(address).toBase58() !== address) throw new Error('address');
      } catch {
        throw new ApiError(400, 'invalid_wallet');
      }
      const id = randomUUID();
      const expiresAt = Date.now() + challengeDuration;
      const message = `Thronos Chess sign-in\nOrigin: ${origin}\nWallet: ${address}\nNonce: ${id}\nExpires: ${new Date(expiresAt).toISOString()}`;
      cleanChallenges.run(Date.now());
      db.prepare('INSERT INTO wallet_challenges VALUES (?, ?, ?, ?)').run(id, address, message, expiresAt);
      return { id, message };
    },
    wallet(req, body) {
      if (config.loginMode === 'password') throw new ApiError(403, 'login_disabled');
      limit(`wallet:${req.socket.remoteAddress}`, 100);
      const { id, signature } = parse(signedChallenge, body, 'invalid_wallet');
      const challenge = db.prepare('SELECT * FROM wallet_challenges WHERE id = ? AND expires_at > ?').get(id, Date.now());
      if (!challenge) throw new ApiError(401, 'invalid_wallet');
      const pubkey = new PublicKey(challenge.address).toBuffer();
      const key = createPublicKey({ key: Buffer.concat([ed25519Spki, pubkey]), format: 'der', type: 'spki' });
      if (!verify(null, Buffer.from(challenge.message), key, Buffer.from(signature, 'hex'))) {
        throw new ApiError(401, 'invalid_wallet');
      }
      const account = transaction(db, () => {
        if (!db.prepare('DELETE FROM wallet_challenges WHERE id = ? AND expires_at > ?').run(id, Date.now()).changes) {
          throw new ApiError(401, 'invalid_wallet');
        }
        const login = `wallet:${challenge.address}`;
        const name = `${challenge.address.slice(0, 6)}…${challenge.address.slice(-4)}`;
        insertAccount.run(randomUUID(), login, name, null);
        return byLogin.get(login);
      });
      return authenticate(req, account);
    },
  };
}
