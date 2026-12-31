import { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { api, RequestError, type Action, type Command, type GameSnapshot } from '@/lib/multiplayer';
import { useThronos } from '@/lib/thronos';

function loadPending(key: string): Command | null {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null'); }
  catch { return null; }
}

export function useMatchAction(player: string, scope: string, onSuccess: (game: GameSnapshot) => void, onUnauthorized: () => void) {
  const { config } = useThronos();
  const key = `thronos:pending:${player}:${scope}`;
  const [pending, setPending] = useState(() => loadPending(key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function remember(command: Command | null) {
    setPending(command);
    try {
      if (command) sessionStorage.setItem(key, JSON.stringify(command));
      else sessionStorage.removeItem(key);
    } catch { /* The same command remains available in this tab's memory. */ }
  }

  async function send(command: Command) {
    if (inFlight.current) return;
    inFlight.current = true;
    remember(command);
    setBusy(true);
    setError(undefined);
    let game: GameSnapshot;
    try {
      game = await api<GameSnapshot>(`${config.services.chessApi}/actions`, command);
    } catch (failure) {
      const { status, code } = failure as RequestError;
      if (status === 401) {
        if (mounted.current) onUnauthorized();
      }
      else if (!status || status >= 500) setError('uncertain');
      else {
        remember(null);
        setError(code);
      }
      return;
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
    remember(null);
    if (mounted.current) onSuccess(game);
  }

  return { busy, pending, error, retry: () => pending && send(pending),
    submit: (action: Action) => {
      if (pending) return;
      // A retry sends the same ID and exact action, including its original state version.
      return send({ ...action, requestId: uuid() });
    } };
}
