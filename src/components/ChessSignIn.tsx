import { useState, type FormEvent } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api, RequestError, type Player } from '@/lib/multiplayer';
import { useThronos } from '@/lib/thronos';

export default function ChessSignIn({ onSignIn, invited }: { onSignIn: (user: Player) => void; invited: boolean }) {
  const { config, text, errorText } = useThronos();
  const { publicKey, signMessage } = useWallet();
  const { setVisible } = useWalletModal();
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function signIn(load: () => Promise<{ user: Player }>) {
    setBusy(true);
    setError(undefined);
    try { onSignIn((await load()).user); }
    catch (failure) { setError(failure instanceof RequestError ? failure.code : 'wallet_rejected'); }
    finally { setBusy(false); }
  }

  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void signIn(() => api(`${config.services.chessApi}/${register ? 'register' : 'login'}`, {
      username: values.get('username'), password: values.get('password'),
    }));
  }

  function submitWallet() {
    if (!publicKey) return setVisible(true);
    if (!signMessage) return setError('invalid_wallet');
    void signIn(async () => {
      const { id, message } = await api<{ id: string; message: string }>(`${config.services.chessApi}/wallet/challenge`, {
        address: publicKey.toBase58(),
      });
      const signature = await signMessage(new TextEncoder().encode(message));
      const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return api(`${config.services.chessApi}/wallet/login`, { id, signature: hex });
    });
  }

  return (
    <Card>
      <CardHeader><CardTitle>{invited ? text.joinInvite : text.privateGames}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {config.loginMode !== 'wallet' && (
          <form onSubmit={submitPassword} className="space-y-3">
            <label className="block space-y-1">
              <span>{text.username}</span>
              <Input name="username" autoComplete="username" minLength={3} maxLength={32}
                pattern="[A-Za-z0-9_\-]{3,32}" required />
              {register && <span className="block text-xs text-muted-foreground">{text.usernameHelp}</span>}
            </label>
            <label className="block space-y-1">
              <span>{text.password}</span>
              <Input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'}
                minLength={12} maxLength={128} required />
              {register && <span className="block text-xs text-muted-foreground">{text.passwordHelp}</span>}
            </label>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy}>{register ? text.register : text.signIn}</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setRegister(!register); setError(undefined); }}>
                {register ? text.signIn : text.register}
              </Button>
            </div>
          </form>
        )}
        {config.loginMode !== 'password' && (
          <Button type="button" variant="outline" disabled={busy} onClick={submitWallet}>
            {publicKey ? text.signWallet : text.wallet}
          </Button>
        )}
        {error && <p role="alert" className="text-destructive">{errorText(error)}</p>}
      </CardContent>
    </Card>
  );
}
