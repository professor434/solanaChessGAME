import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { PublicKey } from '@solana/web3.js';
import { createApp } from '../server/index.mjs';
import { readConfig } from '../server/config.mjs';

async function fixture(t, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'thronos-chess-'));
  const config = readConfig({ CHESS_DB_PATH: join(dir, 'game.sqlite'), ...env });
  let now = 1_800_000_000_000;
  let server;
  let origin;
  async function stop() {
    if (!server?.listening) return;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  async function start() {
    server = createApp({ config, clock: () => now });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  t.after(async () => { await stop(); await rm(dir, { recursive: true, force: true }); });
  await start();
  return {
    now: () => now, advance: (ms) => { now += ms; }, restart: async () => { await stop(); await start(); },
    client() {
      let cookie;
      return async (path, body, headers = {}) => {
        const response = await fetch(`${origin}/api${path}`, {
          ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
          headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(cookie ? { Cookie: cookie } : {}), ...headers },
        });
        const setCookie = response.headers.get('set-cookie');
        if (setCookie) cookie = setCookie.split(';')[0];
        return { status: response.status, data: await response.json(), cookie: setCookie };
      };
    },
  };
}

const password = 'Test-only chess account passphrase';
const register = async (client, username) => {
  const response = await client('/register', { username, password });
  assert.equal(response.status, 200);
  assert.match(response.cookie, /HttpOnly; SameSite=Lax/);
  return response.data.user;
};
const post = (client, action) => client('/actions', { requestId: randomUUID(), ...action });
const choose = async (white, black, minutes = 3) => {
  const created = (await post(white, { type: 'create', minutes })).data;
  const started = (await post(black, { type: 'join', gameId: created.id, invite: created.invite })).data;
  assert.equal(started.status, 'active');
  return started;
};
const play = (client, game, from, to, promotion) => post(client, {
  type: 'move', gameId: game.id, version: game.version, from, to, ...(promotion ? { promotion } : {}),
});

await test('private creation, idempotent join, versioned moves, restart, and same checkmate on independent clients', async (t) => {
  const app = await fixture(t);
  const white = app.client();
  const black = app.client();
  const outsider = app.client();
  const anonymous = app.client();
  const [creator, challenger] = await Promise.all([
    register(white, 'White_Player'), register(black, 'Black_Player'), register(outsider, 'Other_Player'),
  ]);
  assert.notEqual(creator.id, challenger.id);
  assert.equal((await post(anonymous, { type: 'create', minutes: 3 })).status, 401);
  assert.equal((await white('/actions', {}, { Origin: 'https://cross-origin.example' })).status, 403);

  const createRequest = { type: 'create', minutes: 5, requestId: randomUUID() };
  const [first, duplicate] = await Promise.all([white('/actions', createRequest), white('/actions', createRequest)]);
  const initial = first.data;
  assert.equal(first.status, 200);
  assert.deepEqual(initial.players.white, creator);
  assert.equal(initial.id, duplicate.data.id);
  assert.equal(initial.invite, duplicate.data.invite);
  assert.equal(initial.version, 1);
  assert.deepEqual(initial.remainingMs, { white: 300_000, black: 300_000 });
  assert.equal(initial.runningSince, null);
  assert.equal(initial.status, 'waiting');
  assert.equal((await white('/actions', { ...createRequest, minutes: 10 })).data.error, 'request_id_reused');
  assert.deepEqual((await outsider('/games')).data, []);
  assert.equal((await outsider(`/games/${initial.id}`)).status, 404);
  assert.equal((await post(black, { type: 'join', gameId: initial.id, invite: 'x'.repeat(43) })).status, 404);
  assert.equal((await post(white, { type: 'join', gameId: initial.id, invite: initial.invite })).data.error, 'own_invite');
  app.advance(30_000);
  const joinRequest = { type: 'join', gameId: initial.id, invite: initial.invite, requestId: randomUUID() };
  const [joined, retryJoin] = await Promise.all([black('/actions', joinRequest), black('/actions', joinRequest)]);
  assert.equal(joined.data.runningSince, app.now());
  assert.equal(joined.data.version, 2);
  assert.equal(retryJoin.data.version, 2);
  assert.equal(joined.data.invite, undefined);
  assert.equal((await post(outsider, { type: 'join', gameId: initial.id, invite: initial.invite })).data.error, 'game_full');

  app.advance(1500);
  assert.equal((await play(black, joined.data, 'e7', 'e5')).data.error, 'wrong_turn');
  assert.equal((await play(white, joined.data, 'e2', 'e5')).data.error, 'illegal_move');
  assert.equal((await play(white, initial, 'e2', 'e4')).data.error, 'stale_version');
  const firstMove = { type: 'move', gameId: initial.id, version: 2, from: 'f2', to: 'f3', requestId: randomUUID() };
  const [played, retry] = await Promise.all([white('/actions', firstMove), white('/actions', firstMove)]);
  assert.equal(played.data.remainingMs.white, 298_500);
  assert.equal(played.data.version, 3);
  assert.equal(retry.data.history.length, 1);
  assert.equal(retry.data.version, 3);

  await app.restart();
  const mobile = app.client();
  const session = await mobile('/login', { username: 'black_player', password });
  assert.deepEqual(session.data.user, challenger);
  assert.equal((await white('/session')).data.user.id, creator.id);
  let game = (await mobile(`/games/${initial.id}`)).data;
  assert.equal(game.fen, played.data.fen);
  assert.deepEqual(game.history, played.data.history);
  for (const [client, from, to] of [[mobile, 'e7', 'e5'], [white, 'g2', 'g4'], [mobile, 'd8', 'h4']]) {
    const move = await play(client, game, from, to);
    assert.equal(move.status, 200);
    game = move.data;
  }
  assert.equal(game.version, 6);
  assert.equal(game.history.at(-1).san, 'Qh4#');
  assert.deepEqual(game.result, { winner: 'black', reason: 'checkmate', finishedAt: app.now() });
  const reconnected = (await white(`/games/${game.id}`)).data;
  assert.deepEqual(reconnected.result, game.result);
  assert.deepEqual(reconnected.history, game.history);
  assert.equal(reconnected.fen, game.fen);
  assert.deepEqual((await white('/actions', firstMove)).data.result, game.result);
  assert.equal((await play(mobile, game, 'h4', 'h5')).data.error, 'game_inactive');
});

await test('server clock persists a flag fall; a late move and retry cannot modify the result', async (t) => {
  const app = await fixture(t);
  const white = app.client();
  const black = app.client();
  await Promise.all([register(white, 'clock_white'), register(black, 'clock_black')]);
  const started = await choose(white, black);
  const finish = app.now() + 180_000;
  app.advance(181_000);
  const request = { type: 'move', gameId: started.id, version: started.version, from: 'e2', to: 'e4', requestId: randomUUID() };
  const expired = (await white('/actions', request)).data;
  assert.deepEqual(expired.result, { reason: 'timeout', winner: 'black', finishedAt: finish });
  assert.equal(expired.history.length, 0);
  assert.equal(expired.remainingMs.white, 0);
  await app.restart();
  assert.deepEqual((await black(`/games/${started.id}`)).data.result, expired.result);
  assert.equal((await white('/actions', request)).data.version, expired.version);
});

await test('replay of persisted moves detects repetition and legal castling and en passant survive snapshots', async (t) => {
  const app = await fixture(t);
  const white = app.client();
  const black = app.client();
  await Promise.all([register(white, 'rules_white'), register(black, 'rules_black')]);
  let game = await choose(white, black);
  for (const [index, [from, to]] of Array.from({ length: 2 }, () => [
    ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'],
  ]).flat().entries()) {
    const move = await play(index % 2 ? black : white, game, from, to);
    assert.equal(move.status, 200);
    game = move.data;
  }
  assert.equal(game.result.reason, 'repetition');
  assert.equal(game.result.winner, null);
  game = await choose(white, black);
  const sequence = [['e2','e4'], ['a7','a6'], ['e4','e5'], ['d7','d5'], ['e5','d6'],
    ['g8','f6'], ['g1','f3'], ['b7','b6'], ['f1','e2'], ['b6','b5'], ['e1','g1']];
  for (const [index, [from, to]] of sequence.entries()) {
    const move = await play(index % 2 ? black : white, game, from, to);
    assert.equal(move.status, 200);
    game = move.data;
  }
  assert.equal(game.history[4].san, 'exd6');
  assert.equal(game.history.at(-1).san, 'O-O');
  game = await choose(white, black);
  const promotionSequence = [['a2', 'a4'], ['h7', 'h5'], ['a4', 'a5'], ['h5', 'h4'],
    ['a5', 'a6'], ['h4', 'h3'], ['a6', 'b7'], ['h3', 'g2']];
  for (const [index, [from, to]] of promotionSequence.entries()) {
    const move = await play(index % 2 ? black : white, game, from, to);
    assert.equal(move.status, 200);
    game = move.data;
  }
  assert.equal((await play(white, game, 'b7', 'a8')).data.error, 'illegal_move');
  const promoted = await play(white, game, 'b7', 'a8', 'n');
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.history.at(-1).san, 'bxa8=N');
});

await test('config controls language, appearance and sign-in; a verified wallet challenge is single-use', async (t) => {
  const app = await fixture(t, { THRONOS_LANGUAGE: 'el', THRONOS_THEME: 'dark', THRONOS_LOGIN_MODE: 'wallet', THRONOS_NAME: 'Thronos Test' });
  const client = app.client();
  const { data: config } = await client('/config');
  assert.equal(config.language, 'el');
  assert.equal(config.theme, 'dark');
  assert.equal(config.name, 'Thronos Test');
  assert.equal(config.loginMode, 'wallet');
  assert.equal((await client('/register', { username: 'disabled', password })).status, 403);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const address = new PublicKey(publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)).toBase58();
  const { data: { id, message } } = await client('/wallet/challenge', { address });
  assert.equal((await client('/wallet/login', { id, signature: '0'.repeat(128) })).status, 401);
  const signed = { id, signature: sign(null, Buffer.from(message), privateKey).toString('hex') };
  const verified = await client('/wallet/login', signed);
  assert.equal(verified.status, 200);
  assert.equal((await client('/wallet/login', signed)).status, 401);
  assert.deepEqual((await client('/session')).data.user, verified.data.user);
  await client('/logout', {});
  assert.equal((await client('/session')).data.user, null);
});

await test('an invitation seats exactly one of two simultaneous challengers', async (t) => {
  const app = await fixture(t);
  const owner = app.client();
  const first = app.client();
  const second = app.client();
  await Promise.all([register(owner, 'race_owner'), register(first, 'race_first'), register(second, 'race_second')]);
  const game = (await post(owner, { type: 'create', minutes: 3 })).data;
  const join = { type: 'join', gameId: game.id, invite: game.invite };
  const results = await Promise.all([post(first, join), post(second, join)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const winner = results.find(({ status }) => status === 200).data;
  assert.equal(winner.version, 2);
  assert.equal((await owner(`/games/${game.id}`)).data.players.black.id, winner.players.black.id);
});
