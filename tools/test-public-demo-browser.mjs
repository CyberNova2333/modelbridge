// SPDX-License-Identifier: AGPL-3.0-only
// Opt-in browser acceptance: use a locally installed Playwright via PLAYWRIGHT_MODULE,
// or the exact CI test dependency. No provider, model inference, or backend is used.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const site = option('--site'), target = option('--url'), expectedSource = option('--source');
const evidence = resolve(option('--evidence') || 'demo-browser-evidence');
if (!!site === !!target) throw new Error('Use exactly one of --site <directory> or --url <origin>');
await mkdir(evidence, { recursive: true });
let server;
let origin = target?.replace(/\/$/, '');
if (site) {
  const root = resolve(site);
  server = createServer(async (req, res) => {
    try {
      let path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (path !== root && !path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      let info;
      try { info = await stat(path); } catch {}
      if (info?.isDirectory()) path = join(path, 'index.html');
      const bytes = await readFile(path);
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': types[extname(path)] || 'text/plain', 'Cache-Control': 'no-store' }).end(bytes);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
}
const report = { schema: 1, origin, expectedSource, checkedAt: new Date().toISOString(),
  scope: 'Real existing admin UI + shared local gateway state + fixed protocol transforms. Emulated viewports/touch, no real provider, model inference, production credentials, or hardware claim.', cases: [], failures: [] };
const save = () => writeFile(join(evidence, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
  args: ['--disable-background-networking'] });
report.browser = browser.version();
async function switchTab(page, name, mobile) {
  if (mobile && await page.locator('.mobile-nav-toggle').isVisible()) {
    await page.locator('.mobile-nav-toggle').click();
    await page.locator('#sidebar').waitFor({ state: 'visible' });
  }
  await page.locator('#menu-' + name).click();
  await page.waitForFunction(name => document.getElementById('tab-' + name).classList.contains('active'), name);
}
async function boot(page) {
  await page.goto(origin + '/', { waitUntil: 'load', timeout: 45000 });
  await page.waitForFunction(() => document.documentElement.dataset.demoReady, null, { timeout: 20000 });
  assert.equal(await page.locator('html').getAttribute('data-demo-ready'), 'true', await page.locator('#demo-storage-status').textContent());
  await page.waitForFunction(() => document.getElementById('stat-accounts-count').textContent === '4');
}
try {
  for (const spec of [
    { name: 'desktop-light', width: 1280, height: 900, colorScheme: 'light', mobile: false },
    { name: 'desktop-dark', width: 1280, height: 900, colorScheme: 'dark', mobile: false },
    { name: 'phone-390', width: 390, height: 844, colorScheme: 'light', mobile: true },
    { name: 'phone-320', width: 320, height: 740, colorScheme: 'dark', mobile: true },
    { name: 'phone-landscape', width: 844, height: 390, colorScheme: 'dark', mobile: true },
  ]) {
    const result = { ...spec, steps: [], pageErrors: [], consoleErrors: [], failedRequests: [], externalRequests: [], apiNetworkRequests: [] };
    report.cases.push(result);
    const context = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, colorScheme: spec.colorScheme,
      hasTouch: spec.mobile, isMobile: spec.mobile, locale: 'zh-CN', reducedMotion: 'reduce' });
    await context.addInitScript(() => localStorage.setItem('unrelated-demo-test', 'preserve'));
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', e => result.pageErrors.push(e.message));
    page.on('console', message => { if (message.type() === 'error') result.consoleErrors.push(message.text()); });
    page.on('requestfailed', request => result.failedRequests.push({ url: request.url(), failure: request.failure()?.errorText }));
    page.on('request', r => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) result.externalRequests.push(r.url());
      if (/\/(?:api|v1|v1beta)\//.test(new URL(r.url()).pathname)) result.apiNetworkRequests.push(r.url());
    });
    page.on('dialog', dialog => dialog.accept());
    try {
      await boot(page);
      const info = await (await context.request.get(origin + '/demo-info.json')).json();
      if (expectedSource) assert.equal(info.sourceCommit, expectedSource);
      assert.equal(info.mode, 'sandbox'); assert.equal(info.network, 'disabled'); assert.equal(info.backend, 'none');
      result.sourceCommit = info.sourceCommit; result.testBuild = info.testBuild;
      assert.equal(await page.locator('#stat-total-neurons').textContent(), '2,460');
      assert.ok(await page.evaluate(width => document.documentElement.scrollWidth <= width && innerWidth <= width, spec.width), 'Page exceeds the requested viewport width');
      assert.equal(await page.locator('html').getAttribute('data-theme'), spec.colorScheme);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: join(evidence, spec.name + '-overview.png'), fullPage: true });
      result.steps.push('Original dashboard renders fixed statistics and charts; no horizontal viewport overflow');

      await switchTab(page, 'accounts', spec.mobile);
      const edited = page.locator('#accounts-table-body tr').filter({ hasText: '星图整理' });
      await edited.getByRole('button', { name: '编辑', exact: true }).click();
      await page.locator('#account-name').fill('已编辑的本地样例');
      await page.locator('#account-status').selectOption('disabled');
      assert.equal(await page.locator('#account-token').getAttribute('readonly'), '');
      assert.equal(await page.locator('#account-base-url').inputValue(), 'https://openai.demo.invalid/v1');
      await page.locator('#btn-test-conn').click();
      await page.waitForFunction(() => document.getElementById('test-result-alert').textContent.includes('未连接供应商'));
      await page.locator('#btn-save-account').click();
      await page.waitForFunction(() => !document.getElementById('account-modal').classList.contains('active') &&
        document.getElementById('accounts-table-body').textContent.includes('已编辑的本地样例'));
      result.steps.push('Real account editor: rename/disable, locked sample credentials, shared format validation and save');

      await page.locator('#tab-accounts button').filter({ hasText: '添加' }).first().click();
      await page.locator('#account-name').fill('临时演示账号');
      await page.locator('#account-provider').selectOption('gemini');
      await page.locator('#account-models').fill('demo-chat');
      await page.locator('#btn-save-account').click();
      await page.waitForFunction(() => !document.getElementById('account-modal').classList.contains('active') &&
        document.getElementById('accounts-table-body').textContent.includes('临时演示账号'));
      await page.locator('#accounts-table-body tr').filter({ hasText: '临时演示账号' }).getByRole('button', { name: '删除', exact: true }).click();
      await page.waitForFunction(() => !document.getElementById('accounts-table-body').textContent.includes('临时演示账号'));
      result.steps.push('Real add/provider/model form and confirmed deletion');

      await switchTab(page, 'settings', spec.mobile);
      await page.locator('#map-source').fill('user-notes');
      await page.locator('#map-target').fill('openai:demo-chat');
      await page.getByRole('button', { name: '添加/修改', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('mappings-table-body').textContent.includes('user-notes'));
      await page.locator('#mapping-search').fill('user-notes');
      assert.equal(await page.locator('#mappings-table-body tr:visible').count(), 1);
      await page.locator('#mapping-search').fill('');
      result.steps.push('Original model mapping save and search');

      await switchTab(page, 'keys', spec.mobile);
      await page.getByRole('button', { name: '生成新密钥', exact: true }).click();
      await page.locator('#key-name').fill('浏览器样例调用方');
      assert.equal(await page.locator('#key-val').getAttribute('readonly'), '');
      await page.getByRole('button', { name: '生成密钥', exact: true }).click();
      await page.waitForFunction(() => document.getElementById('generated-key-val').value.startsWith('demo-local-'));
      await page.getByRole('button', { name: '我已保存，关闭', exact: true }).click();
      result.steps.push('Original key creation UI produces only a clearly invalid demo-local key');

      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.documentElement.dataset.demoReady === 'true');
      await switchTab(page, 'accounts', spec.mobile);
      await page.waitForFunction(() => document.getElementById('accounts-table-body').textContent.includes('已编辑的本地样例'));
      await switchTab(page, 'settings', spec.mobile);
      await page.waitForFunction(() => document.getElementById('mappings-table-body').textContent.includes('user-notes'));
      await switchTab(page, 'keys', spec.mobile);
      await page.waitForFunction(() => document.getElementById('keys-table-body').textContent.includes('浏览器样例调用方'));
      result.steps.push('Reload restores local account edits, model mappings and demo keys');

      await switchTab(page, 'protocol', spec.mobile);
      for (const id of ['openai-anthropic', 'openai-gemini', 'anthropic-openai', 'tool-call', 'unsupported']) {
        await page.locator('#demo-scenario').selectOption(id);
        await page.locator('#demo-convert').click();
        assert.equal(await page.locator('#demo-conversion-status').getAttribute('data-outcome'), id === 'unsupported' ? 'rejected' : 'converted');
        assert.ok((await page.locator('#demo-output').textContent()).length > 20);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: join(evidence, spec.name + '-protocol.png'), fullPage: true });
      assert.ok(await page.evaluate(width => document.documentElement.scrollWidth <= width && innerWidth <= width, spec.width), 'Page exceeds the requested viewport width');
      result.steps.push('Five shared-code protocol cases, including explicit unsupported seed rejection');

      const denied = await page.evaluate(async () => ({
        external: (await fetch('https://example.org/api/accounts')).status,
        inference: (await fetch('/v1/chat/completions', { method: 'POST', body: '{}' })).status,
      }));
      assert.deepEqual(denied, { external: 403, inference: 403 });
      await page.locator('#demo-reset').click();
      await page.waitForFunction(() => document.documentElement.dataset.demoReady === 'true');
      await switchTab(page, 'settings', spec.mobile);
      await page.waitForFunction(() => document.getElementById('mappings-table-body').textContent.includes('tidal-chat') &&
        !document.getElementById('mappings-table-body').textContent.includes('user-notes'));
      assert.equal(await page.evaluate(() => localStorage.getItem('unrelated-demo-test')), 'preserve');
      result.steps.push('Network/inference requests refused locally; reset restores samples and preserves unrelated storage');

      assert.deepEqual(result.pageErrors, []); assert.deepEqual(result.consoleErrors, []); assert.deepEqual(result.failedRequests, []);
      assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.apiNetworkRequests, []);
      result.pass = true;
    } catch (error) {
      result.pass = false; result.error = error.stack;
      report.failures.push({ name: spec.name, error: error.message });
      await page.screenshot({ path: join(evidence, spec.name + '-failure.png'), fullPage: true }).catch(() => {});
    } finally { await context.close(); await save(); }
  }
  const result = { name: 'storage-denied', steps: [], pageErrors: [], pass: false };
  report.cases.push(result);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Unavailable', 'SecurityError'); } }));
  const page = await context.newPage();
  page.on('pageerror', e => result.pageErrors.push(e.message));
  try {
    await boot(page);
    assert.match(await page.locator('#demo-storage-status').textContent(), /当前页面/);
    await switchTab(page, 'settings', true);
    await page.locator('#map-source').fill('current-page');
    await page.locator('#map-target').fill('openai:demo-chat');
    await page.getByRole('button', { name: '添加/修改', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('mappings-table-body').textContent.includes('current-page'));
    assert.deepEqual(result.pageErrors, []);
    result.steps.push('Storage getter denied: current-page edit succeeds with explicit persistence limitation');
    result.pass = true;
  } catch (error) { result.error = error.stack; report.failures.push({ name: result.name, error: error.message }); }
  finally { await context.close(); }
  report.passed = report.failures.length === 0;
  await save();
  console.log(JSON.stringify({ passed: report.passed, cases: report.cases.length, failures: report.failures, evidence }, null, 2));
  if (!report.passed) process.exitCode = 1;
} finally { await browser.close(); if (server) await new Promise(resolve => server.close(resolve)); }
