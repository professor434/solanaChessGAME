# Thronos Chess

Play a private game by invitation, or use the existing board and three bot difficulties for practice. Private matches are free to play. Practice rankings stay in the browser.

## Run locally

Requires Node.js 24 and pnpm 8.10.0. From the repository directory:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open `http://localhost:8787`. The Node server serves the frontend and API on the same origin. For frontend development run `pnpm start` in one terminal and `pnpm dev` in another. Vite proxies `/api` to port 8787.

## Play and reconnect

1. Sign in, choose 3, 5 or 10 minutes per player, create a game and copy the private link.
2. Open the link in a second browser or device. Sign in with a different account and select **Join game**. The creator plays White. Its clock starts when the second player joins.
3. Sign back in with the same account on any device and select the game from **My games**, or open its regular game URL. If a move response is lost, **Retry request** sends the original command and state version. The history records each accepted move once.

The server persists the seats, position (FEN), SAN history, version, clock and result. It resolves checkmate, stalemate, insufficient material, threefold repetition, the fifty-move rule, resignation and flag fall. Repetition and the fifty-move rule end the game automatically. When a clock expires, the first subsequent read or action finalizes the outcome at the recorded deadline. A flag fall is a draw when the other side has only its king.

Games from the old browser-only multiplayer implementation cannot continue here. Create a new private game for remote play.

## Verify

```sh
pnpm lint
pnpm exec tsc --noEmit -p tsconfig.app.json
pnpm test
pnpm build
pnpm exec playwright install chromium --only-shell
pnpm test:e2e
```

The browser test runs desktop and mobile profiles in separate Chromium processes against a real HTTP server and a temporary SQLite database. It drops a response after commit, retries the same action after reload, signs in again from an empty mobile profile and checks both players' final FEN, version, history and checkmate result. The API tests also cover server restart, private-room access, simultaneous joins and timeouts.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the shared Thronos configuration and durable hosting.
