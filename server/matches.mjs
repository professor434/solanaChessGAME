import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Chess } from 'chess.js';
import { z } from 'zod';
import { transaction } from './database.mjs';
import { ApiError } from './errors.mjs';

const colorOf = (turn) => turn === 'w' ? 'white' : 'black';
const opposite = (color) => color === 'white' ? 'black' : 'white';
const uuid = z.string().uuid();
const square = z.string().regex(/^[a-h][1-8]$/);
const version = z.number().int().positive().safe();
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), requestId: uuid, minutes: z.union([z.literal(3), z.literal(5), z.literal(10)]) }),
  z.object({ type: z.literal('join'), requestId: uuid, gameId: uuid, invite: z.string().regex(/^[\w-]{43}$/) }),
  z.object({ type: z.literal('move'), requestId: uuid, gameId: uuid, version, from: square, to: square,
    promotion: z.enum(['q', 'r', 'b', 'n']).optional() }),
  z.object({ type: z.literal('resign'), requestId: uuid, gameId: uuid, version }),
]);

function finish(game, now, reason, winner = null) {
  game.status = 'completed';
  game.runningSince = null;
  game.result = { winner, reason, finishedAt: now };
}

function expire(game, now) {
  if (game.status !== 'active') return false;
  const color = game.turn;
  const deadline = game.runningSince + game.remainingMs[color];
  if (now < deadline) return false;
  const opponent = opposite(color);
  const canMate = new Chess(game.fen).board().flat().some((piece) =>
    piece && colorOf(piece.color) === opponent && piece.type !== 'k');
  game.remainingMs[color] = 0;
  finish(game, deadline, 'timeout', canMate ? opponent : null);
  return true;
}

function playMove(game, command, now) {
  // Replaying the whole game preserves repetition history, which a FEN alone cannot provide.
  const board = new Chess();
  for (const { from, to, promotion } of game.history) board.move({ from, to, promotion });
  let move;
  try {
    const { from, to, promotion } = command;
    move = board.move({ from, to, promotion });
    if (promotion && move.promotion !== promotion) throw new Error('Unexpected promotion');
  } catch {
    throw new ApiError(422, 'illegal_move');
  }
  game.history.push({ from: move.from, to: move.to, promotion: move.promotion, san: move.san, playedAt: now });
  game.fen = board.fen();
  game.turn = colorOf(board.turn());
  game.runningSince = now;
  if (board.isCheckmate()) finish(game, now, 'checkmate', colorOf(move.color));
  else if (board.isStalemate()) finish(game, now, 'stalemate');
  else if (board.isInsufficientMaterial()) finish(game, now, 'insufficient_material');
  else if (board.isThreefoldRepetition()) finish(game, now, 'repetition');
  else if (board.isDrawByFiftyMoves()) finish(game, now, 'fifty_moves');
}

export function matchStore(db, clock = Date.now) {
  db.prepare("INSERT OR IGNORE INTO settings VALUES ('invite_secret', ?)").run(randomBytes(32).toString('hex'));
  const inviteSecret = Buffer.from(db.prepare("SELECT value FROM settings WHERE key = 'invite_secret'").get().value, 'hex');
  const inviteFor = (id) => createHmac('sha256', inviteSecret).update(id).digest('base64url');
  const find = db.prepare('SELECT state FROM games WHERE id = ?');
  const byPlayer = db.prepare(`SELECT state FROM games WHERE white_id = ? OR black_id = ?
    ORDER BY updated_at DESC, id DESC`);
  const insert = db.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE games SET black_id = ?, updated_at = ?, state = ? WHERE id = ?');
  const getAction = db.prepare('SELECT fingerprint, game_id FROM actions WHERE account_id = ? AND id = ?');
  const saveAction = db.prepare('INSERT INTO actions VALUES (?, ?, ?, ?)');

  function getGame(id) {
    const row = find.get(id);
    if (!row) throw new ApiError(404, 'game_not_found');
    return JSON.parse(row.state);
  }

  function seat(game, actor) {
    if (game.players.white.id === actor.id) return 'white';
    if (game.players.black?.id === actor.id) return 'black';
    throw new ApiError(404, 'game_not_found');
  }

  function snapshot(game, actor, now) {
    const color = seat(game, actor);
    return { ...game, color, serverTime: now,
      ...(color === 'white' && game.status === 'waiting' ? { invite: inviteFor(game.id) } : {}) };
  }

  function save(game, now) {
    game.version += 1;
    update.run(game.players.black?.id ?? null, now, JSON.stringify(game), game.id);
  }

  function readGame(game, actor, now) {
    seat(game, actor);
    if (expire(game, now)) save(game, now);
    return snapshot(game, actor, now);
  }

  return {
    get(id, actor) {
      return transaction(db, () => readGame(getGame(id), actor, clock()));
    },
    list(actor) {
      return transaction(db, () => {
        const now = clock();
        return byPlayer.all(actor.id, actor.id).map(({ state }) => {
          const { id, status, color, players, version, result, minutes } = readGame(JSON.parse(state), actor, now);
          return { id, status, color, players, version, result, minutes };
        });
      });
    },
    apply(actor, input) {
      const parsed = action.safeParse(input);
      if (!parsed.success) throw new ApiError(400, 'invalid_action');
      const { requestId, ...command } = parsed.data;
      const fingerprint = createHmac('sha256', inviteSecret).update(JSON.stringify(command)).digest('hex');
      return transaction(db, () => {
        const now = clock();
        const previous = getAction.get(actor.id, requestId);
        if (previous) {
          if (previous.fingerprint !== fingerprint) throw new ApiError(409, 'request_id_reused');
          return readGame(getGame(previous.game_id), actor, now);
        }
        if (command.type === 'create') {
          const id = randomUUID();
          const remaining = command.minutes * 60_000;
          const game = { id, version: 1, minutes: command.minutes, status: 'waiting', fen: new Chess().fen(), history: [],
            players: { white: actor, black: null }, turn: 'white', remainingMs: { white: remaining, black: remaining },
            runningSince: null, result: null };
          insert.run(id, actor.id, null, now, JSON.stringify(game));
          saveAction.run(actor.id, requestId, fingerprint, id);
          return snapshot(game, actor, now);
        }
        const game = getGame(command.gameId);
        if (command.type === 'join') {
          if (!timingSafeEqual(Buffer.from(inviteFor(game.id)), Buffer.from(command.invite))) {
            throw new ApiError(404, 'game_not_found');
          }
          if (game.players.white.id === actor.id) throw new ApiError(409, 'own_invite');
          if (game.players.black?.id !== actor.id) {
            if (game.status !== 'waiting') throw new ApiError(409, 'game_full');
            game.players.black = actor;
            game.status = 'active';
            game.runningSince = now;
            save(game, now);
          }
        } else {
          const color = seat(game, actor);
          if (expire(game, now)) {
            save(game, now);
          } else {
            if (game.status !== 'active') throw new ApiError(409, 'game_inactive');
            if (game.version !== command.version) throw new ApiError(409, 'stale_version');
            if (command.type === 'move' && game.turn !== color) throw new ApiError(409, 'wrong_turn');
            game.remainingMs[game.turn] -= Math.max(0, now - game.runningSince);
            if (command.type === 'move') playMove(game, command, now);
            else finish(game, now, 'resignation', opposite(color));
            save(game, now);
          }
        }
        saveAction.run(actor.id, requestId, fingerprint, game.id);
        return readGame(game, actor, now);
      });
    },
  };
}
