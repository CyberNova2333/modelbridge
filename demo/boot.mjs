// SPDX-License-Identifier: AGPL-3.0-only
import * as core from './gateway-core.mjs';
import { createDemoStorage, createDemoTransport } from './transport.mjs';
import { DEMO_TOKEN, providerUrl, PROTOCOL_SCENARIOS } from './fixtures.mjs';
import { buildInfo, uiScripts } from './build-info.mjs';

const byId = id => document.getElementById(id);
const notices = [];
const status = message => { byId('demo-storage-status').textContent = message; };
const storage = createDemoStorage(() => window.localStorage, () => {
  notices.push('浏览器未允许保存；修改仅在当前页面有效。');
  status(notices.join(' '));
});

async function loadScript(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(path, import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Local UI asset unavailable'));
    document.body.appendChild(script);
  });
}

function protectAccountForm() {
  const provider = byId('account-provider').value;
  byId('account-token').value = DEMO_TOKEN;
  byId('account-token').readOnly = true;
  byId('account-token').type = 'text';
  byId('account-token').classList.add('demo-readonly');
  byId('account-token-label').textContent = '演示占位凭据（无效、不可用于真实接口）';
  byId('account-id').value = provider === 'cloudflare' ? 'demo-cloudflare-account' : '';
  byId('account-id').readOnly = true;
  byId('account-base-url').value = providerUrl(provider);
  byId('account-base-url').readOnly = true;
  byId('account-base-url').classList.add('demo-readonly');
  for (const id of ['account-project-id', 'account-oauth-client-id', 'account-oauth-client-secret']) {
    byId(id).value = ''; byId(id).disabled = true;
  }
  byId('account-cf-permissions').classList.add('hidden');
  byId('account-antigravity-group').classList.add('hidden');
  byId('account-test-note').textContent = '只校验样例格式，不连接真实供应商，不测试权限，也不消耗配额。';
  byId('account-name').maxLength = 120;
  byId('account-models').maxLength = 4800;
  window.onAccountInfoChange();
}

function mountProtocolPanel() {
  const select = byId('demo-scenario');
  for (const scenario of PROTOCOL_SCENARIOS) {
    const option = document.createElement('option');
    option.value = scenario.id; option.textContent = scenario.label;
    select.appendChild(option);
  }
  function run() {
    const scenario = PROTOCOL_SCENARIOS.find(item => item.id === select.value);
    byId('demo-input').textContent = JSON.stringify(scenario.input, null, 2);
    try {
      const output = core[scenario.convert](structuredClone(scenario.input));
      byId('demo-output').textContent = JSON.stringify(output, null, 2);
      byId('demo-conversion-status').textContent = '本地转换完成 · 未发送请求 · 无模型回答';
      byId('demo-conversion-status').dataset.outcome = 'converted';
    } catch (error) {
      byId('demo-output').textContent = String(error.message);
      byId('demo-conversion-status').textContent = '共享核心明确拒绝此约束 · 未发送请求';
      byId('demo-conversion-status').dataset.outcome = 'rejected';
    }
  }
  select.addEventListener('change', run);
  byId('demo-convert').addEventListener('click', run);
  run();
}

try {
  const adapter = await createDemoTransport(core, storage, {
    origin: location.origin,
    onRecovered: () => notices.push('保存的演示状态无效，已恢复原创样例。'),
  });
  // There is deliberately no path to the native fetch. Static modules/scripts
  // load through the browser; all application requests terminate in this adapter.
  window.fetch = adapter.fetch;
  window.ModelBridgeDemoStorage = storage;
  for (const path of uiScripts) await loadScript(path);

  for (const name of ['openAddAccountModal', 'editAccount', 'onProviderChange']) {
    const original = window[name];
    window[name] = function (...args) { const result = original.apply(this, args); protectAccountForm(); return result; };
  }
  byId('account-provider').querySelector('option[value="antigravity"]')?.remove();
  const openKey = window.openAddKeyModal;
  window.openAddKeyModal = function () {
    openKey();
    byId('key-val').readOnly = true;
    byId('key-val').placeholder = '自动生成 demo-local- 开头的无效样例';
    byId('key-name').maxLength = 120;
  };
  const switchTab = window.switchTab;
  window.switchTab = function (tab) {
    switchTab(tab);
    if (tab === 'protocol') byId('view-title').textContent = '协议转换';
  };
  byId('menu-protocol').addEventListener('click', () => window.switchTab('protocol'));
  const reset = () => {
    if (!window.confirm('恢复所有原创样例？只清除此演示的账号、映射、样例密钥和看板缓存。')) return;
    adapter.reset(); location.reload();
  };
  byId('demo-reset').addEventListener('click', reset);
  window.logout = reset;
  mountProtocolPanel();

  await window.modelBridgeAdminReady();
  for (const id of ['openai-endpoint-url', 'anthropic-endpoint-url', 'gemini-endpoint-url']) {
    const element = byId(id);
    if (element) {
      const path = new URL(element.textContent).pathname;
      element.textContent = 'https://your-gateway.example' + path;
      element.dataset.endpointUrl = element.textContent;
    }
  }
  const theme = byId('admin-theme-toggle').firstElementChild;
  if (theme) {
    theme.tabIndex = 0; theme.setAttribute('role', 'button'); theme.setAttribute('aria-label', '切换深浅主题');
    theme.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); theme.click(); } });
  }
  byId('demo-version').textContent = buildInfo.sourceCommit.slice(0, 12) + (buildInfo.testBuild ? ' · 本地测试构建' : '');
  status(notices.length ? notices.join(' ') : '修改仅保存在此浏览器的演示空间，可随时恢复样例。');
  document.querySelector('.app-container').inert = false;
  document.documentElement.dataset.demoReady = 'true';
} catch {
  status('本地演示未能启动，请刷新后重试。真实账号与服务不受影响。');
  document.documentElement.dataset.demoReady = 'failed';
}
