import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, devices } from 'playwright';
import { createApp } from '../server/index.mjs';
import { readConfig } from '../server/config.mjs';

const password = 'Test-only chess account passphrase';
const expectedResult = 'Black wins · Checkmate';

async function credentials(page, username, register) {
  const form = page.locator('form').first();
  if (register) await form.getByRole('button', { name: 'Create account' }).click();
  await form.getByLabel('Username').fill(username);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: register ? 'Create account' : 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).waitFor();
}

const move = async (page, from, to) => {
  await page.getByRole('button', { name: from, exact: true }).click();
  await page.getByRole('button', { name: to, exact: true }).click();
};

function state(page, gamePath) {
  return page.evaluate(async (path) => fetch(`/api${path}`).then((res) => res.json()), gamePath);
}

await test('desktop and mobile browsers share a private match through lost response, reconnect and checkmate', { timeout: 90_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'thronos-devices-'));
  const server = createApp({ config: readConfig({ CHESS_DB_PATH: join(directory, 'chess.sqlite') }) });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const options = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {};
  const desktopBrowser = await chromium.launch(options);
  t.after(() => desktopBrowser.close());
  const mobileBrowser = await chromium.launch(options);
  t.after(() => mobileBrowser.close());
  const desktop = await desktopBrowser.newContext({ viewport: { width: 1440, height: 900 } });
  const mobile = await mobileBrowser.newContext(devices['Pixel 7']);
  const white = await desktop.newPage();
  const incidents = [];
  white.on('pageerror', (error) => incidents.push(error.message));

  await white.goto(origin);
  await credentials(white, 'Desktop_white', true);
  await white.getByRole('button', { name: 'Create game' }).click();
  const inviteField = white.getByLabel('Invitation link');
  await inviteField.waitFor();
  const invite = await inviteField.inputValue();
  const gamePath = new URL(invite).pathname;
  const black = await mobile.newPage();
  black.on('pageerror', (error) => incidents.push(error.message));
  await black.goto(invite);
  await credentials(black, 'Mobile_black', true);
  await black.getByRole('button', { name: 'Join game' }).click();
  await black.getByRole('heading', { name: 'In progress' }).waitFor();
  assert.equal(new URL(black.url()).hash, '');
  assert.equal(await black.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'the board fits the mobile viewport');
  const ready = await state(white, gamePath);
  assert.notEqual(ready.players.white.id, ready.players.black.id);
  assert.equal(ready.version, 2);

  // Commit White's first move while losing the response the browser would have received.
  let dropped = false;
  let sent;
  await white.route('**/api/actions', async (route) => {
    if (!dropped && route.request().postDataJSON().type === 'move') {
      dropped = true;
      sent = route.request().postDataJSON();
      const accepted = await route.fetch();
      assert.equal(accepted.status(), 200);
      await route.abort('failed');
    } else await route.continue();
  });
  await move(white, 'f2', 'f3');
  await white.getByRole('button', { name: 'Retry request' }).waitFor();
  await white.reload();
  const retryResponse = white.waitForResponse('**/api/actions');
  await white.getByRole('button', { name: 'Retry request' }).click();
  const retried = await retryResponse;
  assert.deepEqual(retried.request().postDataJSON(), sent);
  assert.equal((await retried.json()).history.length, 1);
  await move(black, 'e7', 'e5');

  // A fresh device profile has no previous browser storage or session cookie.
  await mobile.close();
  await move(white, 'g2', 'g4');
  const newMobile = await mobileBrowser.newContext(devices['Pixel 7']);
  const recovered = await newMobile.newPage();
  recovered.on('pageerror', (error) => incidents.push(error.message));
  await recovered.goto(`${origin}${gamePath}`);
  await credentials(recovered, 'Mobile_black', false);
  await recovered.getByRole('list', { name: 'Move history' }).getByText('2. g4', { exact: true }).waitFor();
  await move(recovered, 'd8', 'h4');
  await Promise.all([white.getByText(expectedResult, { exact: true }).waitFor(), recovered.getByText(expectedResult, { exact: true }).waitFor()]);
  const [whiteState, blackState] = await Promise.all([state(white, gamePath), state(recovered, gamePath)]);
  assert.equal(whiteState.version, 6);
  assert.equal(whiteState.version, blackState.version);
  assert.equal(whiteState.fen, blackState.fen);
  assert.deepEqual(whiteState.result, blackState.result);
  assert.deepEqual(whiteState.history.map(({ san }) => san), ['f3', 'e5', 'g4', 'Qh4#']);
  assert.deepEqual(whiteState.history, blackState.history);
  assert.deepEqual(incidents, []);
});
