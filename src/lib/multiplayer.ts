import type { PieceColor } from './chess-logic';

export interface Player { id: string; name: string }
export type Promotion = 'q' | 'r' | 'b' | 'n';
export interface Move { from: string; to: string; promotion?: Promotion; san: string; playedAt: number }
export interface Result {
  winner: PieceColor | null;
  reason: 'checkmate' | 'stalemate' | 'insufficient_material' | 'repetition' | 'fifty_moves' | 'timeout' | 'resignation';
  finishedAt: number;
}
export interface GameSummary {
  id: string;
  version: number;
  color: PieceColor;
  minutes: 3 | 5 | 10;
  status: 'waiting' | 'active' | 'completed';
  players: { white: Player; black: Player | null };
  result: Result | null;
}
export interface GameSnapshot extends GameSummary {
  fen: string;
  history: Move[];
  turn: PieceColor;
  remainingMs: Record<PieceColor, number>;
  runningSince: number | null;
  serverTime: number;
  invite?: string;
}
export type Action = { type: 'create'; minutes: 3 | 5 | 10 }
  | { type: 'join'; gameId: string; invite: string }
  | { type: 'move'; gameId: string; version: number; from: string; to: string; promotion?: Promotion }
  | { type: 'resign'; gameId: string; version: number };
export type Command = Action & { requestId: string };

export class RequestError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export async function api<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(8000);
  let response: Response;
  try {
    response = await fetch(url, {
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      credentials: 'same-origin', cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const data = await response.json();
    if (!response.ok) throw new RequestError(response.status, data.error);
    return data as T;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(0, 'unavailable');
  }
}

export function inviteCode(hash: string) {
  const code = new URLSearchParams(hash.slice(1)).get('invite');
  return code && /^[\w-]{43}$/.test(code) ? code : null;
}
