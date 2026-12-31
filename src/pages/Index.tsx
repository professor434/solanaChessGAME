import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Crown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import ChessGame from '@/components/ChessGame';
import ChessSignIn from '@/components/ChessSignIn';
import MultiplayerGame from '@/components/MultiplayerGame';
import RankingDisplay from '@/components/RankingDisplay';
import { useMatchAction } from '@/hooks/use-match-action';
import { api, inviteCode, RequestError, type GameSnapshot, type GameSummary, type Player } from '@/lib/multiplayer';
import { useThronos } from '@/lib/thronos';

const gamePath = /^\/games\/([\da-f-]{36})$/i;
const difficulties = ['easy', 'medium', 'hard'] as const;

function GameLobby({ user, onUnauthorized }: { user: Player; onUnauthorized: () => void }) {
  const { config, text, errorText } = useThronos();
  const navigate = useNavigate();
  const [minutes, setMinutes] = useState<3 | 5 | 10>(10);
  const [invalidInvite, setInvalidInvite] = useState(false);
  const games = useQuery({ queryKey: ['games', user.id],
    queryFn: ({ signal }) => api<GameSummary[]>(`${config.services.chessApi}/games`, undefined, signal), retry: false });
  const action = useMatchAction(user.id, 'lobby', (game) => navigate(`/games/${game.id}`), onUnauthorized);

  useEffect(() => {
    if (games.error instanceof RequestError && games.error.status === 401) onUnauthorized();
  }, [games.error, onUnauthorized]);

  function openInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const invite = new URL(String(new FormData(event.currentTarget).get('invite')), window.location.origin);
      if (!gamePath.test(invite.pathname) || !inviteCode(invite.hash)) throw new Error('invite');
      navigate(`${invite.pathname}${invite.hash}`);
    } catch { setInvalidInvite(true); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>{text.privateGames}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
            event.preventDefault();
            void action.submit({ type: 'create', minutes });
          }}>
            <label className="space-y-1">
              <span className="block">{text.timeControl}</span>
              <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value) as typeof minutes)}
                className="h-10 w-full rounded-md border bg-background px-3">
                {[3, 5, 10].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <Button disabled={Boolean(action.pending)}>{text.newGame}</Button>
          </form>
          <form className="flex flex-wrap items-end gap-3" onSubmit={openInvite}>
            <label className="min-w-0 flex-1 space-y-1">
              <span className="block">{text.inviteLink}</span>
              <Input name="invite" maxLength={1024} required onChange={() => setInvalidInvite(false)} />
            </label>
            <Button variant="outline">{text.joinGame}</Button>
          </form>
          {(invalidInvite || action.error) && <p role="alert" className="text-destructive">{errorText(action.error ?? 'invalid_action')}</p>}
          {action.pending && !action.busy && <Button onClick={action.retry}>{text.retryRequest}</Button>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{text.myGames}</CardTitle></CardHeader>
        <CardContent>
          {games.isPending && <p role="status">{text.loading}</p>}
          {games.isError && <Button variant="outline" onClick={() => games.refetch()}>{text.retry}</Button>}
          {games.data?.length === 0 && <p className="text-sm text-muted-foreground">{text.noGames}</p>}
          <ul className="space-y-2">
            {games.data?.map((game) => (
              <li key={game.id}>
                <Link to={`/games/${game.id}`} className="flex flex-wrap justify-between gap-2 rounded-md border px-3 py-2 hover:bg-muted">
                  <span>{game.players.white.name} ♔ / ♚ {game.players.black?.name ?? '…'}</span>
                  <span className="text-muted-foreground">{text[game.status]} · {game.minutes}′</span>
                </Link>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function MatchRoute({ id, invite, user, onUnauthorized }: { id: string; invite: string | null; user: Player; onUnauthorized: () => void }) {
  const navigate = useNavigate();
  const { text, errorText } = useThronos();
  const action = useMatchAction(user.id, `${id}:join`, (game: GameSnapshot) => navigate(`/games/${game.id}`, { replace: true }), onUnauthorized);
  if (!invite) return <MultiplayerGame id={id} user={user} onUnauthorized={onUnauthorized} />;
  return (
    <Card>
      <CardHeader><CardTitle>{text.joinInvite}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button disabled={action.busy} onClick={() => action.pending ? action.retry() : action.submit({ type: 'join', gameId: id, invite })}>
            {action.pending ? text.retryRequest : text.joinGame}
          </Button>
          <Button asChild variant="outline"><Link to="/">{text.lobby}</Link></Button>
        </div>
        {action.error && <p role="alert" className="text-destructive">{errorText(action.error)}</p>}
      </CardContent>
    </Card>
  );
}

export default function Index() {
  const { config, text, errorText } = useThronos();
  const { id } = useParams();
  const location = useLocation();
  const invite = inviteCode(location.hash);
  const [user, setUser] = useState<Player | null | undefined>(undefined);
  const [error, setError] = useState<string>();
  const [bot, setBot] = useState<typeof difficulties[number] | null>(null);
  const [rankings, setRankings] = useState(false);
  const onUnauthorized = useCallback(() => setUser(null), []);
  const service = config.services.chessApi;

  const restore = useCallback(async (signal?: AbortSignal) => {
    setError(undefined);
    try {
      const session = await api<{ user: Player | null }>(`${service}/session`, undefined, signal);
      if (!signal?.aborted) setUser(session.user);
    } catch {
      if (!signal?.aborted) setError('unavailable');
    }
  }, [service]);

  useEffect(() => {
    const abort = new AbortController();
    void restore(abort.signal);
    return () => abort.abort();
  }, [restore]);

  async function signOut() {
    try {
      await api(`${service}/logout`, {});
      setUser(null);
      setRankings(false);
    } catch { setError('unavailable'); }
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-purple-50 dark:from-background dark:via-background dark:to-muted">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:py-10">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-3" onClick={() => { setBot(null); setRankings(false); }}>
            <span className="rounded-full bg-gradient-to-r from-blue-600 to-purple-600 p-2 text-white"><Crown aria-hidden="true" /></span>
            <h1 className="text-2xl font-bold sm:text-3xl">{config.name}</h1>
          </Link>
          {user && <div className="flex items-center gap-2"><span>{user.name}</span>
            <Button variant="outline" size="sm" onClick={signOut}>{text.signOut}</Button></div>}
        </header>
        {error && <div className="space-y-2"><p role="alert">{errorText(error)}</p>
          {user === undefined && <Button onClick={() => restore()}>{text.retry}</Button>}</div>}
        {id ? (
          user ? <MatchRoute key={`${user.id}:${id}:${invite ?? ''}`} id={id} invite={invite} user={user} onUnauthorized={onUnauthorized} />
            : user === null ? <ChessSignIn onSignIn={setUser} invited={Boolean(invite)} />
              : !error && <p role="status">{text.loading}</p>
        ) : bot ? (
          <ChessGame botDifficulty={bot} playerId={user?.id} onBack={() => setBot(null)} />
        ) : rankings && user ? (
          <RankingDisplay playerPublicKey={user.id} onClose={() => setRankings(false)} />
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            {user ? <GameLobby key={user.id} user={user} onUnauthorized={onUnauthorized} />
              : user === null ? <ChessSignIn onSignIn={setUser} invited={false} /> : <p role="status">{text.loading}</p>}
            <Card>
              <CardHeader><CardTitle>{text.playBot}</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {difficulties.map((difficulty) => <Button key={difficulty} variant="outline" onClick={() => setBot(difficulty)}>{text[difficulty]}</Button>)}
                </div>
                {user && <Button variant="ghost" onClick={() => setRankings(true)}>{text.localRankings}</Button>}
              </CardContent>
            </Card>
          </div>
        )}
        <footer className="text-sm text-muted-foreground"><a href={config.services.portal} className="underline">{text.portal}</a></footer>
      </div>
    </main>
  );
}
