import { useEffect, useMemo, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Routes, Route } from 'react-router-dom';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import '@solana/wallet-adapter-react-ui/styles.css';
import { api } from './lib/multiplayer';
import { ThronosContext, useThronos, type ThronosConfig } from './lib/thronos';
import Index from './pages/Index';
import { Button } from './components/ui/button';

const queryClient = new QueryClient();

function NotFound() {
  const { text } = useThronos();
  return <main className="space-y-3 p-6"><h1>{text.notFound}</h1><Link to="/" className="underline">{text.lobby}</Link></main>;
}

export default function App() {
  const wallets = useMemo(() => [], []);
  const [config, setConfig] = useState<ThronosConfig>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    api<ThronosConfig>('/api/config', undefined, abort.signal).then((value) => {
      if (abort.signal.aborted) return;
      document.title = value.name;
      document.documentElement.lang = value.language;
      document.documentElement.classList.toggle('dark', value.theme === 'dark');
      setConfig(value);
    }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [attempt]);

  if (!config) return (
    <main className="space-y-3 p-6">
      {failed ? <><p role="alert">Chess service unavailable.</p>
        <Button onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Retry</Button></>
        : <p role="status">Loading…</p>}
    </main>
  );

  return (
    <ThronosContext.Provider value={config}>
      <ConnectionProvider endpoint={config.services.solanaRpc}>
        <WalletProvider wallets={wallets} autoConnect={config.loginMode !== 'password'}>
          <WalletModalProvider>
            <QueryClientProvider client={queryClient}>
              <TooltipProvider>
                <BrowserRouter>
                  <Routes>
                    <Route path="/" element={<Index />} />
                    <Route path="/games/:id" element={<Index />} />
                    <Route path="*" element={<NotFound />} />
                  </Routes>
                </BrowserRouter>
              </TooltipProvider>
            </QueryClientProvider>
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </ThronosContext.Provider>
  );
}
