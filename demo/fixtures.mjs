// SPDX-License-Identifier: AGPL-3.0-only
// Original, fictional examples. These strings authorize no external service.
export const DEMO_TOKEN = 'DEMO_ONLY_NO_PROVIDER_ACCESS';
export const DEMO_ORIGIN = 'https://modelbridge.demo.invalid';
export const STORAGE_PREFIX = 'modelbridge.demo.v1.';
export const SAMPLE_DATE = '2026-12-01T12:00:00.000Z';
export const PROVIDERS = ['cloudflare', 'openai', 'anthropic', 'gemini'];
export const providerUrl = provider => provider === 'cloudflare' ? '' :
  'https://' + provider + '.demo.invalid/' + (provider === 'gemini' ? 'v1beta' : 'v1');

export function initialConfig() {
  return {
    accounts: PROVIDERS.map((provider, i) => ({
      id: 'demo-account-' + provider, name: ['潮汐实验站 · 样例 A', '星图整理 · 样例 B', '雨林档案 · 样例 C', '沙丘观察 · 样例 D'][i],
      provider, accountId: provider === 'cloudflare' ? 'demo-cloudflare-account' : '',
      apiToken: DEMO_TOKEN, baseUrl: providerUrl(provider), models: provider === 'cloudflare' ? [] : ['demo-chat'],
      status: provider === 'gemini' ? 'disabled' : 'active',
    })),
    apiKeys: [{ id: 'demo-key-1', name: '本地演示客户端', key: 'demo-local-example-not-a-real-key', createdAt: SAMPLE_DATE }],
    customModelMap: {
      'tidal-chat': 'openai:demo-chat',
      'rainforest-notes': 'anthropic:demo-chat',
      'dune-observer': 'gemini:demo-chat',
    },
  };
}

export function sampleUsage(accounts) {
  return accounts.map(account => {
    const supported = account.provider === 'cloudflare' && account.status === 'active';
    return {
      id: account.id, name: account.name, accountId: account.accountId, provider: account.provider,
      usageSupported: supported, status: supported ? 'ok' : account.status === 'disabled' ? 'disabled' : 'unsupported',
      usageToday: supported ? 2460 : 0,
      modelsToday: supported ? [{ model: '原创样例 · 潮汐笔记', neurons: 1680 }, { model: '原创样例 · 站点索引', neurons: 780 }] : [],
      history: supported ? [830, 1250, 940, 1820, 1460, 2100, 2460].map((neurons, i) => ({ date: '2026-11-' + (24 + i), neurons })) : [],
      lastUpdated: Date.parse(SAMPLE_DATE),
    };
  });
}

const chat = () => ({
  model: 'demo-chat', max_tokens: 128, temperature: 0.3,
  messages: [{ role: 'system', content: '你是资料整理助手，保留原始事实。' },
    { role: 'user', content: '原创样例：潮汐实验站本周记录了三次降雨。请整理成一个标题。' }],
});
export const PROTOCOL_SCENARIOS = [
  { id: 'openai-anthropic', label: 'OpenAI → Anthropic：文本与系统提示', convert: 'openAIToAnthropicUpstreamRequest', input: chat() },
  { id: 'openai-gemini', label: 'OpenAI → Gemini：文本与系统提示', convert: 'openAIToGeminiRequest', input: chat() },
  { id: 'anthropic-openai', label: 'Anthropic → OpenAI：分块文本', convert: 'convertAnthropicToOpenAI',
    input: { model: 'demo-chat', max_tokens: 128, system: '你是资料整理助手。',
      messages: [{ role: 'user', content: [{ type: 'text', text: '原创样例：雨林档案新增了四条观察记录。' }] }] } },
  { id: 'tool-call', label: 'OpenAI → Anthropic：工具定义', convert: 'openAIToAnthropicUpstreamRequest',
    input: { ...chat(), tools: [{ type: 'function', function: { name: 'lookup_station',
      description: '查询虚构观测站；此处仅展示结构，不执行工具。',
      parameters: { type: 'object', properties: { station: { type: 'string' } }, required: ['station'] } } }] } },
  { id: 'unsupported', label: '明确拒绝：Anthropic 无法兑现 seed', convert: 'openAIToAnthropicUpstreamRequest',
    input: { ...chat(), seed: 42 }, rejected: true },
];
