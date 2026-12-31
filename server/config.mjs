function choice(value, options, fallback) {
  if (!value) return fallback;
  if (!options.includes(value)) throw new Error(`Expected one of ${options.join(', ')}`);
  return value;
}

function webUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Expected an HTTP(S) URL');
  }
  return url;
}

export function readConfig(env = process.env) {
  const publicUrl = env.THRONOS_PUBLIC_URL ? webUrl(env.THRONOS_PUBLIC_URL) : null;
  if (publicUrl && publicUrl.href !== `${publicUrl.origin}/`) {
    throw new Error('THRONOS_PUBLIC_URL must be an origin');
  }
  if (env.NODE_ENV === 'production' && (publicUrl?.protocol !== 'https:' || !env.CHESS_DB_PATH)) {
    throw new Error('Production requires an HTTPS THRONOS_PUBLIC_URL and CHESS_DB_PATH');
  }
  return {
    name: env.THRONOS_NAME?.trim() || 'Thronos Chess',
    theme: choice(env.THRONOS_THEME, ['light', 'dark'], 'light'),
    language: choice(env.THRONOS_LANGUAGE, ['en', 'el'], 'en'),
    loginMode: choice(env.THRONOS_LOGIN_MODE, ['password', 'wallet', 'both'], 'password'),
    services: {
      publicOrigin: publicUrl?.origin ?? null,
      chessApi: '/api',
      portal: webUrl(env.THRONOS_PORTAL_URL || 'https://thronoschain.org').href,
      solanaRpc: webUrl(env.THRONOS_SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').href,
    },
    secureCookie: publicUrl?.protocol === 'https:',
    databasePath: env.CHESS_DB_PATH || '.chess-data/chess.sqlite',
  };
}
