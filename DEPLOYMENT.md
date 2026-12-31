# Deploy Thronos Chess

Run `pnpm build` and `pnpm start` on Node.js 24 or build the supplied Dockerfile. Serve the application behind HTTPS on one origin. The HTTP server serves both the frontend and `/api`. A static frontend deployment alone cannot handle multiplayer.

Mount persistent storage at the directory containing `CHESS_DB_PATH`. Use one service replica and configure the host to restart it on failure. In the container, `/data` is the default mount point and the service runs as UID 1000. Keep database and WAL files on the same local volume. Use a SQLite-aware backup or stop the service before copying the database.

## Service configuration

| Setting | Default | Purpose |
| --- | --- | --- |
| `THRONOS_NAME` | `Thronos Chess` | Page title and header |
| `THRONOS_THEME` | `light` | `light` or `dark` |
| `THRONOS_LANGUAGE` | `en` | `en` or `el` for the lobby and game |
| `THRONOS_LOGIN_MODE` | `password` | `password`, `wallet`, or `both` |
| `THRONOS_PUBLIC_URL` | Current browser origin in development | Production HTTPS origin for invite links and secure cookies |
| `THRONOS_PORTAL_URL` | `https://thronoschain.org` | Thronos link in the footer |
| `THRONOS_SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Public RPC URL for wallet adapters |
| `CHESS_DB_PATH` | `.chess-data/chess.sqlite` locally, `/data/chess.sqlite` in the container | SQLite database on persistent storage |
| `PORT` | `8787` locally, `8080` in the container | Internal HTTP port |

For production set `NODE_ENV=production`, `THRONOS_PUBLIC_URL` and `CHESS_DB_PATH`. The supplied container sets the environment and database path. `GET /api/health` is the health check. `GET /api/config` publishes the shared browser configuration. Keep secrets out of public configuration, including credentials in RPC URLs.

Password sign-in uses account names and passwords of at least 12 characters. Wallet sign-in requires a supported Solana wallet that can sign messages. It verifies a one-time challenge before opening a session. Hosted private games use the backend account as identity.

## Two-device acceptance

1. Open the HTTPS deployment on both devices. Create two distinct accounts and use one per device.
2. Create a 5-minute game on the first device. Use its private invitation on the second and join. Check that the first device plays White and its clock starts at join.
3. Play `f3`, `e5`. Close the second device's tab. Play `g4` on the first device.
4. Open the game from **My games** on the second device, signing in again if required. Play `Qh4#` and confirm both devices show **Black wins · Checkmate** with the same four moves.
5. For a deterministic lost-response test, run `pnpm test:e2e`. It drops the first move response after the database commit, then checks that the original request can be retried after reload without an extra move.
