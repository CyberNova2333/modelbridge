// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDemoCore, buildPublicDemo, digest, redirectPage } from '../tools/build-public-demo.mjs';
import { createDemoStorage, createDemoTransport } from '../demo/transport.mjs';
import { initialConfig, DEMO_TOKEN, DEMO_ORIGIN, STORAGE_PREFIX, PROTOCOL_SCENARIOS } from '../demo/fixtures.mjs';

const { module: core, source } = await loadDemoCore();
function browserStorage() {
  const map = new Map();
  return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}
async function harness(backing = browserStorage()) {
  const storage = createDemoStorage(() => backing);
  const adapter = await createDemoTransport(core, storage);
  const send = (path, method = 'GET', body) => adapter.fetch(path, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { backing, storage, adapter, send };
}

test('public demo uses real admin API for masked account editing, mapping and key changes', async () => {
  const h = await harness();
  const accounts = await (await h.send('/api/accounts')).json();
  assert.equal(accounts.length, 4);
  assert.ok(accounts.every(account => account.apiToken === '********'));
  const account = { ...initialConfig().accounts[0], name: '修改后的原创样例', status: 'disabled' };
  assert.equal((await h.send('/api/accounts', 'POST', account)).status, 200);
  assert.equal(h.adapter.readConfig().accounts[0].status, 'disabled');
  assert.equal((await h.send('/api/accounts', 'POST', { ...account, id: undefined, name: '新增样例' })).status, 200);
  assert.equal(h.adapter.readConfig().accounts.length, 5);
  assert.equal((await h.send('/api/accounts', 'DELETE', { id: account.id })).status, 200);
  assert.equal((await h.send('/api/settings', 'POST', { customModelMap: { 'local-notes': 'anthropic:demo-chat' } })).status, 200);
  const key = await (await h.send('/api/keys', 'POST', { name: '样例调用方', key: '' })).json();
  assert.match(key.key, /^demo-local-/);
  const restored = await harness(h.backing);
  assert.equal(restored.adapter.readConfig().accounts.length, 4);
  assert.equal(restored.adapter.readConfig().accounts.some(a => a.name === '新增样例'), true);
  assert.deepEqual(restored.adapter.readConfig().customModelMap, { 'local-notes': 'anthropic:demo-chat' });
  assert.equal(restored.adapter.readConfig().apiKeys.length, 2);
  assert.ok([...h.backing.map.keys()].every(key => key.startsWith(STORAGE_PREFIX)));
});

test('no real credentials, provider endpoints, OAuth, unknown routes or external requests pass the demo boundary', async () => {
  const h = await harness();
  const before = h.adapter.readConfig();
  const account = initialConfig().accounts[0];
  for (const patch of [
    { apiToken: 'not-an-approved-demo-value' }, { baseUrl: 'https://example.org/v1' },
    { accountId: 'real-account-id' }, { provider: 'antigravity' },
    { oauthClientSecret: 'not-an-approved-demo-value' }, { apiKey: 'not-an-approved-demo-value' }, { refreshToken: 'not-an-approved-demo-value' },
  ]) assert.equal((await h.send('/api/accounts', 'POST', { ...account, ...patch })).status, 400);
  assert.equal((await h.send('/api/keys', 'POST', { name: 'x', key: 'not-a-demo-key' })).status, 400);
  for (const path of ['https://example.org/api/accounts', '/v1/chat/completions', '/api/auth/login', '/api/accounts?remote=1']) {
    assert.equal((await h.send(path, 'POST', {})).status, 403, path);
  }
  assert.equal((await h.send('/api/accounts', 'PUT', {})).status, 403);
  assert.deepEqual(h.adapter.readConfig(), before);
  const check = await (await h.send('/api/accounts/test', 'POST', account)).json();
  assert.equal(check.success, true);
  assert.match(check.message, /未连接供应商/);
});

test('usage is a fixed fictional fixture and follows local disabled account state', async () => {
  const h = await harness();
  const first = await (await h.send('/api/accounts/usage')).json();
  assert.equal(first[0].usageToday, 2460);
  assert.equal(first[0].lastUpdated, Date.parse('2026-12-01T12:00:00.000Z'));
  assert.equal(first.filter(x => x.usageSupported).length, 1);
  await h.send('/api/accounts', 'POST', { ...initialConfig().accounts[0], status: 'disabled' });
  assert.equal((await (await h.send('/api/accounts/usage')).json())[0].usageSupported, false);
});

test('storage denial preserves current-page edits; corrupt or non-demo state resets without touching other keys', async () => {
  let warnings = 0;
  const storage = createDemoStorage(() => { throw new Error('denied'); }, () => warnings++);
  const adapter = await createDemoTransport(core, storage);
  assert.equal((await adapter.fetch('/api/settings', { method: 'POST', body: JSON.stringify({ customModelMap: { 'this-page': 'openai:demo-chat' } }) })).status, 200);
  assert.equal(adapter.readConfig().customModelMap['this-page'], 'openai:demo-chat');
  assert.equal(warnings, 1);
  const backing = browserStorage(); backing.map.set('unrelated', 'preserve');
  for (const value of ['{broken', JSON.stringify({ ...initialConfig(), accounts: [{ ...initialConfig().accounts[0], oauthClientSecret: 'unapproved' }] }), JSON.stringify({ ...initialConfig(), accounts: [{ ...initialConfig().accounts[0], apiToken: 'unapproved' }] })]) {
    backing.setItem(STORAGE_PREFIX + 'config', value);
    let recovered = false;
    const h = await createDemoTransport(core, createDemoStorage(() => backing), { onRecovered: () => { recovered = true; } });
    assert.equal(recovered, true);
    assert.deepEqual(h.readConfig(), initialConfig());
    h.reset(); assert.equal(backing.getItem('unrelated'), 'preserve');
  }
});

test('protocol examples execute the shared converters and keep unsupported constraints rejected', () => {
  for (const scenario of PROTOCOL_SCENARIOS) {
    const run = () => core[scenario.convert](structuredClone(scenario.input));
    if (scenario.rejected) assert.throws(run, /cannot enforce seed/);
    else {
      const output = run();
      assert.equal(typeof output, 'object');
      if (scenario.id === 'openai-gemini') assert.ok(output.contents);
      if (scenario.id === 'tool-call') assert.equal(output.tools[0].name, 'lookup_station');
    }
  }
});

test('full static export preserves UI, exact source, manifest hashes, license text, known docs redirects and deny-network CSP', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'modelbridge-demo-test-'));
  try {
    const out = join(dir, 'site');
    const result = await buildPublicDemo(out);
    assert.equal(result.coreSha256, digest(source));
    const html = await readFile(join(out, 'index.html'), 'utf8');
    for (const id of ['account-modal', 'mappings-table-body', 'keys-table-body', 'historyChart', 'demo-scenario']) assert.ok(html.includes('id="' + id + '"'), id);
    assert.match(html, /演示模式 \/ 样例数据/);
    assert.match(html, /style-src 'self' 'unsafe-inline'/);
    assert.match(html, /connect-src 'none'/);
    assert.ok(!/\bnonce=|<script\b(?![^>]*\bsrc=)|\sonclick=/i.test(html));
    const manifest = JSON.parse(await readFile(join(out, 'demo-assets.json')));
    for (const item of manifest.assets) {
      const bytes = await readFile(join(out, item.path));
      assert.equal(bytes.length, item.bytes, item.path);
      assert.equal(digest(bytes), item.sha256, item.path);
      assert.ok(!item.path.includes('_worker.js') && !item.path.includes('wrangler'));
    }
    assert.equal(await readFile(join(out, 'licenses/NOTICE'), 'utf8'), await readFile(new URL('../NOTICE', import.meta.url), 'utf8'));
    assert.match(await readFile(join(out, 'docs/index.html'), 'utf8'), /https:\/\/docs.cbnv.me\/modelbridge\/docs\//);
    assert.match(await readFile(join(out, 'en/index.html'), 'utf8'), /https:\/\/docs.cbnv.me\/modelbridge\/en\//);
    await assert.rejects(buildPublicDemo(out), /already exists/);
    assert.match(redirectPage('https://docs.cbnv.me/modelbridge/en/docs/contracts'), /target.search = location.search; target.hash = location.hash/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
