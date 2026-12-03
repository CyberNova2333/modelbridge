// SPDX-License-Identifier: AGPL-3.0-only
import { DEMO_TOKEN, DEMO_ORIGIN, STORAGE_PREFIX, PROVIDERS, providerUrl, initialConfig, sampleUsage } from './fixtures.mjs';

export function createDemoStorage(resolveStorage, onLimited = () => {}) {
  const memory = new Map();
  let limited = false;
  function unavailable() { if (!limited) { limited = true; onLimited(); } }
  return {
    get limited() { return limited; },
    getItem(key) {
      if (memory.has(key)) return memory.get(key);
      try { return resolveStorage()?.getItem(STORAGE_PREFIX + key) ?? null; } catch { unavailable(); return null; }
    },
    setItem(key, value) {
      value = String(value);
      if (value.length > 65536) throw new Error('Demo state exceeds the local size limit');
      memory.set(key, value);
      try { resolveStorage()?.setItem(STORAGE_PREFIX + key, value); } catch { unavailable(); }
    },
    removeItem(key) {
      memory.set(key, null);
      try { resolveStorage()?.removeItem(STORAGE_PREFIX + key); } catch { unavailable(); }
    },
  };
}

function shortText(value, max = 120) { return typeof value === 'string' && value.length > 0 && value.length <= max; }
function onlyKeys(value, keys) { return value && Object.keys(value).every(key => keys.includes(key)); }
const ACCOUNT_FIELDS = ['id', 'name', 'provider', 'accountId', 'apiToken', 'baseUrl', 'models', 'status', 'projectId', 'oauthClientId', 'oauthClientSecret'];
function safeAccount(account) {
  return onlyKeys(account, ACCOUNT_FIELDS) && !account.projectId && !account.oauthClientId && !account.oauthClientSecret && PROVIDERS.includes(account.provider) && shortText(account.id) &&
    shortText(account.name) && ['active', 'disabled'].includes(account.status) &&
    account.apiToken === DEMO_TOKEN && account.baseUrl === providerUrl(account.provider) &&
    (account.provider === 'cloudflare' ? /^demo-[a-z0-9-]{1,70}$/.test(account.accountId) : account.accountId === '') &&
    Array.isArray(account.models) && account.models.length <= 30 && account.models.every(x => shortText(x, 160));
}
export function isSafeDemoConfig(config, core) {
  return onlyKeys(config, ['accounts', 'apiKeys', 'customModelMap']) && core.isValidStateConfig(config) &&
    config.accounts.length <= 20 && config.accounts.every(safeAccount) &&
    config.apiKeys.length <= 20 && config.apiKeys.every(key => onlyKeys(key, ['id', 'name', 'key', 'createdAt']) && shortText(key.id) && shortText(key.name) &&
      typeof key.key === 'string' && /^demo-local-[a-z0-9-]{1,80}$/.test(key.key) && shortText(key.createdAt)) &&
    Object.keys(config.customModelMap).length <= 100 &&
    Object.entries(config.customModelMap).every(([key, value]) => shortText(key, 160) && shortText(value, 240)) &&
    JSON.stringify(config).length <= 65536;
}
function reject(message = '演示模式未开放此操作。', status = 400) { return Response.json({ error: message }, { status }); }

export async function createDemoTransport(core, storage, { origin = DEMO_ORIGIN, onRecovered = () => {} } = {}) {
  let config = initialConfig();
  try {
    const raw = storage.getItem('config');
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (!isSafeDemoConfig(parsed, core)) throw new Error('Invalid demo state');
      config = parsed;
    }
  } catch { storage.removeItem('config'); onRecovered(); }
  const values = new Map([['config', config]]);
  let queue = Promise.resolve();
  const state = {
    storage: {
      async get(key) { return structuredClone(values.get(key)); },
      async put(key, value) {
        if (key === 'config') {
          if (!isSafeDemoConfig(value, core)) throw new Error('Demo state policy rejected');
          storage.setItem('config', JSON.stringify(value));
        }
        values.set(key, structuredClone(value));
      },
      async delete(key) { values.delete(key); },
    },
    blockConcurrencyWhile(operation) {
      const result = queue.then(operation);
      queue = result.catch(() => {});
      return result;
    },
  };
  const env = { ADMIN_PASSWORD: 'PUBLIC_DEMO_LOCAL_ONLY' };
  const denyNetwork = async () => { throw new Error('Demo upstream networking is disabled'); };
  const store = new core.GatewayStateStore(state, env, { usageFetch: denyNetwork });
  let cookie = '';
  const gateway = core.createGateway({
    state: { async request(path, options) {
      const response = await store.fetch(new Request(DEMO_ORIGIN + path, options));
      // Observe the genuine internal login result before browser Response strips
      // Set-Cookie. The token remains inside this local adapter and is never saved.
      if (path === '/auth' && JSON.parse(options.body).type === 'login') {
        const result = await response.clone().json();
        if (result.success) cookie = 'admin_token=' + result.token;
      }
      return response;
    } },
    fetch: denyNetwork, clientIp: 'local-demo', maxRequestBytes: 65536,
  });
  const login = await gateway.fetch(new Request(DEMO_ORIGIN + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
  }), env, {});
  if (!login.ok || !cookie) throw new Error('Local demo initialization failed');
  const localRequest = (path, method, body) => {
    const request = new Request(DEMO_ORIGIN + path, {
      method, headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // A host adapter for an in-memory call, never a network request. Browser
    // Request strips Cookie; supply local Headers so the unchanged core verifies
    // its own real session instead of bypassing authentication.
    Object.defineProperty(request, 'headers', { value: new Headers({ cookie, 'content-type': 'application/json' }) });
    return gateway.fetch(request, env, {});
  };
  const readConfig = () => structuredClone(values.get('config'));

  async function fetchDemo(input, options = {}) {
    let url;
    try { url = new URL(input instanceof Request ? input.url : String(input), origin); } catch { return reject(); }
    if (url.origin !== new URL(origin).origin || url.search || url.hash) return reject('演示模式不允许外部地址或额外查询。', 403);
    const method = (options.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const allowed = {
      '/api/accounts': ['GET', 'POST', 'DELETE'], '/api/keys': ['GET', 'POST', 'DELETE'],
      '/api/settings': ['GET', 'POST'], '/api/accounts/usage': ['GET'], '/api/accounts/test': ['POST'],
    };
    if (!allowed[url.pathname]?.includes(method)) return reject('静态演示没有真实网关或登录端点。', 403);
    let body;
    if (method !== 'GET') {
      try {
        const text = options.body ?? (input instanceof Request ? await input.text() : '');
        if (typeof text !== 'string' || text.length > 65536) return reject('演示输入过大。', 413);
        body = JSON.parse(text);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reject();
      } catch { return reject('演示输入不是有效 JSON。'); }
    }
    if (url.pathname === '/api/accounts/usage') return Response.json(sampleUsage(readConfig().accounts));
    if (url.pathname === '/api/accounts' && method === 'POST' || url.pathname === '/api/accounts/test') {
      const current = readConfig();
      const existing = body.id ? current.accounts.find(a => a.id === body.id) : undefined;
      if (body.id && !existing) return reject('样例账号不存在。', 404);
      if (!body.id && current.accounts.length >= 20) return reject('演示最多保存 20 个样例账号。');
      if (!onlyKeys(body, ACCOUNT_FIELDS) || !PROVIDERS.includes(body.provider) || !shortText(body.name) ||
          !['', '********', DEMO_TOKEN].includes(body.apiToken ?? '') ||
          (body.baseUrl && body.baseUrl !== providerUrl(body.provider)) ||
          (body.accountId && !/^demo-[a-z0-9-]{1,70}$/.test(body.accountId)) ||
          body.projectId || body.oauthClientId || body.oauthClientSecret || body.refreshToken) {
        return reject('只接受演示占位字段，请勿填写真实账号或凭据。');
      }
      // Whitelist, rather than persist arbitrary form or restored-state fields.
      body = { id: body.id, name: body.name, provider: body.provider,
        accountId: body.provider === 'cloudflare' ? (body.accountId || 'demo-cloudflare-account') : '',
        baseUrl: providerUrl(body.provider), apiToken: DEMO_TOKEN,
        models: Array.isArray(body.models) ? body.models : [], status: body.status };
      let normalized;
      try { normalized = core.normalizeProviderAccountInput(body, existing); }
      catch { return reject('样例账号字段不符合共享核心校验。'); }
      if (!safeAccount({ ...normalized, id: body.id || 'demo-new' })) return reject('样例字段超出范围。');
      if (url.pathname === '/api/accounts/test') {
        return Response.json({ success: true, message: '样例字段校验通过；未连接供应商，也未验证真实权限。' });
      }
    }
    if (url.pathname === '/api/keys' && method === 'POST') {
      if (!onlyKeys(body, ['name', 'key']) || readConfig().apiKeys.length >= 20 || !shortText(body.name) || body.key && !/^demo-local-[a-z0-9-]{1,80}$/.test(body.key)) {
        return reject('只接受演示密钥；最多保存 20 个样例。');
      }
      body = { name: body.name, key: body.key || 'demo-local-' + crypto.randomUUID() };
    }
    if (url.pathname === '/api/settings' && method === 'POST') {
      const map = body.customModelMap;
      if (!onlyKeys(body, ['customModelMap']) || !map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length > 100 ||
          Object.entries(map).some(([k, v]) => !shortText(k, 160) || !shortText(v, 240))) return reject('模型映射格式或数量超出演示范围。');
      body = { customModelMap: map };
    }
    if (method === 'DELETE' && (!onlyKeys(body, ['id']) || !shortText(body.id))) return reject('无效的样例标识。');
    return localRequest(url.pathname, method, body);
  }
  return {
    fetch: fetchDemo, readConfig,
    reset() {
      for (const key of ['config', 'cache_accounts_usage', 'cache_usage_details_last_fetched', 'cache_keys_count']) storage.removeItem(key);
      values.set('config', initialConfig());
    },
  };
}
