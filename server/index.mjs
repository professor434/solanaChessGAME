import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountStore } from './accounts.mjs';
import { readConfig } from './config.mjs';
import { openDatabase } from './database.mjs';
import { ApiError } from './errors.mjs';
import { matchStore } from './matches.mjs';

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };

function json(res, status, data, cookie) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    ...(cookie ? { 'Set-Cookie': cookie } : {}) });
  res.end(JSON.stringify(data));
}

async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new ApiError(415, 'json_required');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 4096) {
      req.resume();
      throw new ApiError(413, 'body_too_large');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalid_json');
  }
}

function serveStatic(req, res, path, dist) {
  if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, 'method_not_allowed');
  const file = resolve(dist, `.${decodeURIComponent(path)}`);
  if (!file.startsWith(`${dist}${sep}`) && file !== dist) throw new ApiError(404, 'not_found');
  const target = statSync(file, { throwIfNoEntry: false })?.isFile() ? file : resolve(dist, 'index.html');
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) throw new ApiError(404, 'frontend_not_built');
  res.writeHead(200, { 'Content-Type': mime[extname(target)] ?? 'application/octet-stream',
    'Cache-Control': target.startsWith(`${dist}${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (req.method === 'HEAD') res.end();
  else createReadStream(target).on('error', () => res.destroy()).pipe(res);
}

export function createApp({ config = readConfig(), clock, dist = fileURLToPath(new URL('../dist', import.meta.url)) } = {}) {
  const db = openDatabase(config.databasePath);
  const accounts = accountStore(db, config);
  const games = matchStore(db, clock);
  const publicConfig = { name: config.name, theme: config.theme, language: config.language,
    loginMode: config.loginMode, services: config.services };
  const server = createServer({ requestTimeout: 15_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (!path.startsWith('/api/')) return serveStatic(req, res, path, dist);
      if (req.method === 'GET') {
        if (path === '/api/health') return json(res, 200, { ok: true });
        if (path === '/api/config') return json(res, 200, publicConfig);
        if (path === '/api/session') return json(res, 200, { user: accounts.current(req) });
      }
      if (req.method === 'POST') {
        const origin = config.services.publicOrigin || `http://${req.headers.host}`;
        if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== origin)) {
          throw new ApiError(403, 'origin_forbidden');
        }
        const body = await jsonBody(req);
        if (path === '/api/logout') return json(res, 200, { user: null }, accounts.logout(req));
        let session;
        if (path === '/api/register' || path === '/api/login') {
          session = await accounts.password(req, body, path === '/api/register');
        }
        if (path === '/api/wallet/challenge') return json(res, 200, accounts.challenge(req, body, origin));
        if (path === '/api/wallet/login') session = accounts.wallet(req, body);
        if (session) return json(res, 200, { user: session.user }, session.cookie);
        if (path === '/api/actions') {
          const user = accounts.current(req);
          if (!user) throw new ApiError(401, 'sign_in_required');
          return json(res, 200, games.apply(user, body));
        }
      }
      const match = /^\/api\/games\/([\da-f-]{36})$/i.exec(path);
      if (req.method === 'GET' && (path === '/api/games' || match)) {
        const user = accounts.current(req);
        if (!user) throw new ApiError(401, 'sign_in_required');
        return json(res, 200, match ? games.get(match[1], user) : games.list(user));
      }
      throw new ApiError(404, 'not_found');
    } catch (error) {
      if (error instanceof ApiError) return json(res, error.status, { error: error.code });
      if (error instanceof URIError) return json(res, 400, { error: 'invalid_url' });
      console.error('Chess request failed', error);
      return json(res, 500, { error: 'server_error' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const port = Number(process.env.PORT || 8787);
  createApp().listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Thronos Chess listening on port ${port}`));
}
