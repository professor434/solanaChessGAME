import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import ChessBoard from './ChessBoard';
import { MoveHistory } from './MultiplayerGame';
import { getValidMoves, initializeGame, isGameOver, makeMove, type ChessPosition, type GameState } from '@/lib/chess-logic';
import { rankingSystem } from '@/lib/ranking-system';
import { useThronos } from '@/lib/thronos';

type Difficulty = 'easy' | 'medium' | 'hard';
type BotMove = { from: ChessPosition; to: ChessPosition };
const pick = <T,>(moves: T[]) => moves[Math.floor(Math.random() * moves.length)];

function chooseBotMove(state: GameState, difficulty: Difficulty) {
  const moves: BotMove[] = [];
  state.board.forEach((row, rowIndex) => row.forEach((piece, col) => {
    if (piece?.color !== 'black') return;
    const from = { row: rowIndex, col };
    for (const to of getValidMoves(state, from)) moves.push({ from, to });
  }));
  if (!moves.length || difficulty === 'easy') return pick(moves);
  if (difficulty === 'medium') {
    const captures = moves.filter(({ to }) => state.board[to.row][to.col]);
    return pick(captures.length ? captures : moves);
  }
  const scored = moves.map((move) => {
    const { from, to } = move;
    const isCenter = to.row >= 3 && to.row <= 4 && to.col >= 3 && to.col <= 4;
    const score = (state.board[to.row][to.col] ? 10 : 0) + (isCenter ? 5 : 0) + (to.row > from.row ? 2 : 0);
    return { move, score };
  });
  const best = Math.max(...scored.map(({ score }) => score));
  return pick(scored.filter(({ score }) => score === best)).move;
}

function notation({ from, to }: BotMove) {
  const square = ({ row, col }: ChessPosition) => `${String.fromCharCode(97 + col)}${8 - row}`;
  return `${square(from)}-${square(to)}`;
}

export default function ChessGame({ botDifficulty, playerId, onBack }: { botDifficulty: Difficulty; playerId?: string; onBack: () => void }) {
  const { text } = useThronos();
  const [game, setGame] = useState(initializeGame);
  const [history, setHistory] = useState<string[]>([]);
  const [selected, setSelected] = useState<ChessPosition | null>(null);
  const [resigned, setResigned] = useState(false);
  const finished = isGameOver(game).isGameOver || resigned;
  const playerTurn = game.currentPlayer === 'white' && !finished;
  const choices = selected ? getValidMoves(game, selected) : [];

  useEffect(() => {
    if (finished || game.currentPlayer !== 'black') return;
    const timeout = setTimeout(() => {
      const move = chooseBotMove(game, botDifficulty);
      if (!move) return;
      const next = makeMove(game, move.from, move.to);
      if (next) {
        setGame(next);
        setHistory((previous) => [...previous, notation(move)]);
      }
    }, 1000);
    return () => clearTimeout(timeout);
  }, [game, botDifficulty, finished]);

  useEffect(() => {
    if (!finished || !playerId) return;
    const result = resigned || game.winner === 'black' ? 'loss' : game.winner === 'white' ? 'win' : 'draw';
    rankingSystem.updatePlayerAfterGame(playerId, result, 1000, 0, 0);
  }, [finished, game.winner, playerId, resigned]);

  function clickSquare(position: ChessPosition) {
    if (!playerTurn) return;
    if (selected && choices.some(({ row, col }) => row === position.row && col === position.col)) {
      const next = makeMove(game, selected, position);
      if (next) {
        setGame(next);
        setHistory((previous) => [...previous, notation({ from: selected, to: position })]);
        setSelected(null);
      }
      return;
    }
    setSelected(game.board[position.row][position.col]?.color === 'white' ? position : null);
  }

  const result = resigned ? text.botResigned : game.winner === 'white' ? text.whiteWins
    : game.winner === 'black' ? text.blackWins : text.draw;
  return (
    <section className="space-y-4">
      <Button variant="outline" onClick={onBack}>{text.lobby}</Button>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,35rem)_minmax(0,1fr)]">
        <ChessBoard gameState={game} selectedSquare={selected} validMoves={choices} onSquareClick={clickSquare} interactive={playerTurn} />
        <aside className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Bot aria-hidden="true" />{text.practice} · {text[botDifficulty]}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p role="status">{finished ? result : playerTurn ? text.yourTurn : text.botTurn}</p>
              {!finished && <Button variant="destructive" onClick={() => setResigned(true)}>{text.resign}</Button>}
            </CardContent>
          </Card>
          <MoveHistory moves={history} />
        </aside>
      </div>
    </section>
  );
}
