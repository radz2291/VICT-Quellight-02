import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixtureEmail, fixturePassword } from '../q4-014/synth-auth.mjs';

const [sessionFile, liveEvidence, browserModule, browserExecutable, output] = process.argv.slice(2);
assert.ok(output, 'Usage: inspect.mjs SESSION_FILE LIVE_EVIDENCE PLAYWRIGHT_MODULE BROWSER_EXECUTABLE OUTPUT');
const session = JSON.parse(await readFile(sessionFile, 'utf8'));
const evidence = JSON.parse(await readFile(liveEvidence, 'utf8'));
assert.match(session.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(session.database, evidence.database);
assert.ok(evidence.correction.passed);
const { chromium } = await import(pathToFileURL(resolve(browserModule)).href);
const browser = await chromium.launch({ executablePath: resolve(browserExecutable), headless: true,
  args: ['--disk-cache-size=1', '--disable-background-networking'] });
const checks = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === session.origin || url.protocol === 'data:' ? route.continue() : route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const runtimeErrors = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await page.goto(session.origin + '/auth/sign-in');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(fixtureEmail);
  await page.locator('input[type="password"]').fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/');
  await page.goto(session.origin + '/?room=' + evidence.room.id + '&conversation=' + evidence.source.id);

  async function inspect() {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Memory', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Memory', exact: true });
    await drawer.getByRole('heading', { name: 'Room guidance', exact: true }).waitFor();
    for (const field of evidence.correction.guidance.fields) {
      const text = drawer.locator('[data-ui-node="roomGuidance-' + field.dimension + '-text"]');
      await text.filter({ hasText: field.text }).waitFor();
      assert.equal(await text.innerText(), field.text);
    }
    await drawer.getByRole('button', { name: 'Guidance sources', exact: true }).click();
    for (const source of evidence.correction.guidance.fields.flatMap(field => field.sources)) {
      await drawer.locator('[data-ui-node="roomGuidanceSourceRow"]').filter({ hasText: source.quote }).first().waitFor();
    }
    await drawer.getByRole('button', { name: 'Guidance history', exact: true }).click();
    const revision = drawer.getByRole('combobox', { name: 'Room guidance version', exact: true });
    await revision.selectOption(String(evidence.training.guidance.revision));
    await drawer.getByText(evidence.training.guidance.fields.find(field => field.dimension === 'intent').text, { exact: false }).first().waitFor();
  }
  await inspect();
  checks.push('More → Memory displays all learned fields, current excerpts, and the earlier revision preview.');
  await page.reload();
  await inspect();
  checks.push('Reload preserves the open conversation and the same current guidance, sources, and prior revision.');
  assert.deepEqual(runtimeErrors, []);
  await writeFile(output, JSON.stringify({ passed: true, conversationId: evidence.source.id,
    inspectedRevision: evidence.correction.guidance.revision, historyRevision: evidence.training.guidance.revision, checks }, null, 2) + '\n');
  console.log(JSON.stringify({ passed: true, inspectedRevision: evidence.correction.guidance.revision, checks: checks.length }));
} finally { await browser.close(); }
