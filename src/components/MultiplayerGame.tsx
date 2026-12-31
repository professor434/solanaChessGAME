import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chess, type Square } from 'chess.js';
import ChessBoard from '@/components/ChessBoard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useMatchAction } from '@/hooks/use-match-action';
import type { ChessPosition, GameState, PieceColor, PieceType } from '@/lib/chess-logic';
import { api, RequestError, type GameSnapshot, type Move, type Player, type Promotion } from '@/lib/multiplayer';
import { useThronos } from '@/lib/thronos';

const pieceTypes: Record<string, PieceType> = { p: 'pawn', r: 'rook', n: 'knight', b: 'bishop', q: 'queen', k: 'king' };
const toSquare = ({ row, col }: ChessPosition) => `${String.fromCharCode(97 + col)}${8 - row}` as Square;
const toPosition = (square: Square) => ({ row: 8 - Number(square[1]), col: square.charCodeAt(0) - 97 });
const promotions: Promotion[] = ['q', 'r', 'b', 'n'];

function clockLabel(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function MoveHistory({ moves }: { moves: string[] }) {
  const { text } = useThronos();
  return (
    <Card>
      <CardHeader><CardTitle>{text.history}</CardTitle></CardHeader>
      <CardContent>
        {moves.length ? (
          <ol className="max-h-48 overflow-auto space-y-1 font-mono text-sm" aria-label={text.history}>
            {moves.map((move, index) => <li key={index}>{Math.floor(index / 2) + 1}{index % 2 ? '…' : '.'} {move}</li>)}
          </ol>
        ) : <p className="text-sm text-muted-foreground">{text.noMoves}</p>}
      </CardContent>
    </Card>
  );
}

type TimedSnapshot = { game: GameSnapshot; receivedAt: number };

function keepLatest(previous: TimedSnapshot | null, game: GameSnapshot) {
  if (previous && (previous.game.version > game.version ||
    (previous.game.version === game.version && previous.game.serverTime > game.serverTime))) return previous;
  return { game, receivedAt: performance.now() };
}

export default function MultiplayerGame({ id, user, onUnauthorized }: { id: string; user: Player; onUnauthorized: () => void }) {
  const { config, text, errorText } = useThronos();
  const [snapshot, setSnapshot] = useState<TimedSnapshot | null>(null);
  const [connectionError, setConnectionError] = useState<string>();
  const [selection, setSelection] = useState<{ square: Square; version: number } | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square; version: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [renderTime, setRenderTime] = useState(() => performance.now());
  const receive = (game: GameSnapshot) => setSnapshot((previous) => keepLatest(previous, game));
  const command = useMatchAction(user.id, id, receive, onUnauthorized);
  const game = snapshot?.game;
  const fen = game?.fen;
  const board = useMemo(() => fen ? new Chess(fen) : null, [fen]);

  useEffect(() => {
    const abort = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<GameSnapshot>(`${config.services.chessApi}/games/${id}`, undefined, abort.signal);
        if (abort.signal.aborted) return;
        setSnapshot((previous) => keepLatest(previous, data));
        setConnectionError(undefined);
        if (data.status === 'completed') return;
      } catch (failure) {
        if (abort.signal.aborted) return;
        const { status, code } = failure as RequestError;
        if (status === 401) return onUnauthorized();
        setConnectionError(status === 404 ? code : 'reconnecting');
        if (status === 404) return;
      }
      next = setTimeout(poll, 750);
    }
    void poll();
    return () => { abort.abort(); clearTimeout(next); };
  }, [config.services.chessApi, id, onUnauthorized]);

  useEffect(() => {
    if (game?.status !== 'active') return;
    const timer = setInterval(() => setRenderTime(performance.now()), 200);
    return () => clearInterval(timer);
  }, [game?.status]);

  const selected = game && selection?.version === game.version ? selection.square : null;
  const choices = selected ? board?.moves({ square: selected, verbose: true }) ?? [] : [];
  const validMoves = [...new Set(choices.map((move) => move.to))].map(toPosition);
  const promoting = game && promotion?.version === game.version ? promotion : null;

  if (!game || !board) return (
    <div className="space-y-3">
      <Link to="/" className="underline">{text.lobby}</Link>
      <p role="status">{connectionError ? errorText(connectionError) : text.loading}</p>
    </div>
  );

  const serverNow = game.serverTime + Math.max(0, renderTime - snapshot.receivedAt);
  const remaining = (color: PieceColor) => game.remainingMs[color] - (color === game.turn && game.runningSince !== null
    ? Math.max(0, serverNow - game.runningSince) : 0);
  const canAct = game.status === 'active' && !command.pending && !connectionError;
  const canMove = canAct && game.turn === game.color && remaining(game.color) > 0;
  const boardState: GameState = {
    board: board.board().map((row) => row.map((piece) => piece ? {
      type: pieceTypes[piece.type], color: piece.color === 'w' ? 'white' : 'black',
    } : null)),
    currentPlayer: game.turn,
    moveCount: game.history.length,
    gameStatus: board.isCheckmate() ? 'checkmate' : board.isCheck() ? 'check' : 'playing',
    winner: game.result?.winner ?? null,
  };
  const invitation = game.invite ? `${config.services.publicOrigin || window.location.origin}/games/${game.id}#invite=${game.invite}` : null;

  function move(from: Square, to: Square, piece?: Promotion) {
    setSelection(null);
    setPromotion(null);
    void command.submit({ type: 'move', gameId: id, version: game.version, from, to, promotion: piece });
  }

  function clickSquare(position: ChessPosition) {
    if (!canMove || promoting) return;
    const square = toSquare(position);
    if (selected && choices.some((choice) => choice.to === square)) {
      if (choices.some((choice) => choice.to === square && choice.promotion)) {
        setPromotion({ from: selected, to: square, version: game.version });
      } else move(selected, square);
    } else {
      setSelection(board.get(square)?.color === board.turn() ? { square, version: game.version } : null);
    }
  }

  return (
    <section className="space-y-4">
      <Button variant="outline" asChild><Link to="/">{text.lobby}</Link></Button>
      {connectionError && <p role="status">{errorText(connectionError)}</p>}
      {command.error && <p role="alert" className="text-destructive">{errorText(command.error)}</p>}
      {command.pending && !command.busy && <Button onClick={command.retry}>{text.retryRequest}</Button>}
      {game.result && (
        <p role="status" className="rounded-lg border bg-card p-4 text-lg font-semibold">
          {game.result.winner === 'white' ? text.whiteWins : game.result.winner === 'black' ? text.blackWins : text.draw} · {text[game.result.reason]}
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,35rem)_minmax(0,1fr)]">
        <ChessBoard gameState={boardState} selectedSquare={selected ? toPosition(selected) : null} validMoves={validMoves}
          isFlipped={game.color === 'black'} interactive={canMove && !promoting} onSquareClick={clickSquare} />
        <aside className="space-y-4">
          <Card>
            <CardHeader><CardTitle>{text[game.status]}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {(['white', 'black'] as const).map((color) => (
                <div key={color} className="flex items-center justify-between gap-2">
                  <span>{text[color]}{game.players[color] ? ` · ${game.players[color].name}` : ''}</span>
                  <time className={`font-mono tabular-nums ${game.status === 'active' && color === game.turn ? 'font-bold' : ''}`}>
                    {clockLabel(remaining(color))}
                  </time>
                </div>
              ))}
              {canMove && <p className="font-medium">{text.yourTurn}</p>}
              {invitation && (
                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span>{text.inviteLink}</span>
                    <Input value={invitation} readOnly onFocus={(event) => event.target.select()} />
                  </label>
                  {navigator.clipboard && <Button type="button" variant="outline" onClick={async () => {
                    try { await navigator.clipboard.writeText(invitation); setCopied(true); }
                    catch { setCopied(false); }
                  }}>{copied ? text.copied : text.copyInvite}</Button>}
                </div>
              )}
              {promoting && (
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="mb-2">{text.promote}</legend>
                  {promotions.map((piece) => <Button key={piece} variant="outline" disabled={!canMove}
                    onClick={() => move(promoting.from, promoting.to, piece)}>{text[piece]}</Button>)}
                  <Button variant="ghost" onClick={() => setPromotion(null)}>{text.cancel}</Button>
                </fieldset>
              )}
              {game.status === 'active' && <Button variant="destructive" disabled={!canAct}
                onClick={() => command.submit({ type: 'resign', gameId: id, version: game.version })}>{text.resign}</Button>}
            </CardContent>
          </Card>
          <MoveHistory moves={game.history.map((entry: Move) => entry.san)} />
        </aside>
      </div>
    </section>
  );
}
