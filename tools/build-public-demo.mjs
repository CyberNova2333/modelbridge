// SPDX-License-Identifier: AGPL-3.0-only
import { readFile, writeFile, mkdir, readdir, lstat, access } from 'node:fs/promises';
import { resolve, relative, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exported = '\nexport { handleAdminPage, normalizeProviderAccountInput, convertAnthropicToOpenAI, openAIToAnthropicUpstreamRequest, openAIToGeminiRequest };\n';
export const digest = value => createHash('sha256').update(value).digest('hex');
export async function loadDemoCore() {
  const source = await readFile(join(repoRoot, '_worker.js'), 'utf8');
  return { source, module: await import('data:text/javascript;base64,' + Buffer.from(source + exported).toString('base64')) };
}
function once(text, old, next) {
  if (text.split(old).length !== 2) throw new Error('Public demo renderer contract changed: ' + old.slice(0, 60));
  return text.replace(old, next);
}
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
export function redirectPage(target) {
  const script = 'const target = new URL(' + JSON.stringify(target) + '); target.search = location.search; target.hash = location.hash; location.replace(target.href);';
  const hash = createHash('sha256').update(script).digest('base64');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'sha256-' + hash + '\'; base-uri \'none\'; form-action \'none\'"><script src="/assets/anti-claude.js" data-anti-claude="1"></script><link rel="canonical" href="' + escape(target) + '"><title>ModelBridge 文档入口</title><noscript><meta http-equiv="refresh" content="0;url=' + escape(target) + '"></noscript></head><body><p>文档已迁入统一文档站。<a href="' + escape(target) + '">继续阅读 ModelBridge 文档 / Continue to the documentation</a></p><script>' + script + '</script></body></html>\n';
}
async function allFiles(directory, prefix = '') {
  const out = [];
  for (const item of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name === 'node_modules' || item.name === '.vitepress') continue;
    const rel = prefix + item.name;
    if (item.isSymbolicLink()) throw new Error('Public artifacts must not contain symlinks');
    if (item.isDirectory()) out.push(...await allFiles(join(directory, item.name), rel + '/'));
    else if (item.isFile()) out.push(rel);
  }
  return out;
}
export async function buildPublicDemo(outDir, { release = false } = {}) {
  const out = resolve(outDir);
  if (out === repoRoot || !relative(repoRoot, out).startsWith('..') && !relative(repoRoot, out).startsWith('dist/')) {
    throw new Error('Choose a new output directory outside source, or under dist/');
  }
  try { await access(out); throw new Error('Output directory already exists; refusing to replace it'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const git = args => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
  const sourceCommit = git(['rev-parse', 'HEAD']);
  const dirty = !!git(['status', '--porcelain', '--untracked-files=normal']);
  if (!/^[a-f0-9]{40}$/.test(sourceCommit) || release && dirty) throw new Error('Release build requires an exact clean Git commit');
  if (process.env.GITHUB_SHA && release && process.env.GITHUB_SHA !== sourceCommit) throw new Error('GitHub source SHA mismatch');
  const { source, module } = await loadDemoCore();
  const info = {
    schema: 1, project: 'modelbridge', mode: 'sandbox', data: 'original-fictional-fixtures',
    sourceCommit, sourceUrl: 'https://github.com/CyberNova2333/modelbridge/tree/' + sourceCommit,
    coreSha256: digest(source), testBuild: dirty, network: 'disabled', backend: 'none',
    docsUrl: 'https://docs.cbnv.me/modelbridge/', assetsManifest: '/demo-assets.json',
  };
  const files = new Map();
  const add = (path, content) => { if (files.has(path)) throw new Error('Duplicate artifact: ' + path); files.set(path, content); };
  let html = await module.handleAdminPage(new Request('https://modelbridge.demo.invalid/admin'), {}, {}).text();
  html = once(html, '<title>控制台 · 模桥 ModelBridge</title>', '<title>ModelBridge · 公开控制台演示</title>');
  html = once(html, '<div class="app-container">', '<noscript><p>本地演示需要 JavaScript。<a href="https://docs.cbnv.me/modelbridge/">使用文档</a> · <a href="/licenses/">源码与许可</a></p></noscript><div class="app-container" inert>');
  const banner = '<section class="demo-banner" aria-labelledby="demo-heading"><h2 id="demo-heading">演示模式 / 样例数据</h2><p>这是 ModelBridge 原管理界面的浏览器本地演示。账号、密钥与用量均为虚构样例；不连接供应商、不提供真实 API，也不进行模型推理。请勿填写真实凭据或私人资料。</p><div class="demo-links"><button class="btn btn-secondary" id="demo-reset" type="button">恢复样例</button><a href="https://docs.cbnv.me/modelbridge/">使用文档</a><a href="https://docs.cbnv.me/modelbridge/en/">English docs</a><a href="/licenses/">源码与许可</a><span id="demo-version" class="demo-version"></span></div><p id="demo-storage-status" class="demo-status" role="status">正在加载本地演示…</p><noscript><p>请启用 JavaScript 使用本地交互；文档和许可链接仍可直接访问。</p></noscript></section>';
  html = once(html, '<!-- TAB: Overview -->', banner + '\n<!-- TAB: Overview -->');
  html = once(html, '<!-- TAB: Settings (Model Mapping) -->', (await readFile(join(repoRoot, 'demo/protocol-panel.html'), 'utf8')) + '\n<!-- TAB: Settings (Model Mapping) -->');
  html = once(html, '<div class="aside-footer">', '<button class="nav-item" id="menu-protocol" type="button">协议转换</button><div class="aside-footer">');
  html = html.replaceAll('>退出登录</button>', '>恢复样例</button>')
    .replaceAll('>管理控制台</span>', '>本地演示</span>')
    .replaceAll('统一管理模型路由、访问密钥与账号用量。', '使用样例体验模型路由、访问密钥与账号用量。')
    .replaceAll('今日总消耗量', '样例消耗量')
    .replaceAll('今日剩余额度', '样例剩余额度')
    .replaceAll('当前可用于客户端接入的密钥', '仅用于此浏览器演示的无效样例')
    .replaceAll('已加入请求分配的 Cloudflare 账号', '本地演示中的上游样例账号')
    .replaceAll('Cloudflare 免费 Neurons 估算；实际用量与费用以上游为准', '固定样例统计，不代表供应商用量、配额或价格')
    .replaceAll('API 密钥值 (可选，为空则随机生成 sk-wa-...)', '演示密钥值（自动生成，不可用于真实接口）')
    .replaceAll('>测试连接</button>', '>校验样例</button>');
  html = html.replace(/<meta\s+name="anti-claude-client-(?:ip|asn)"[^>]*>/gi, '');
  const scripts = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_all, attrs, code) => {
    if (/\bdata-anti-claude\s*=\s*["']1["']/i.test(attrs)) return '';
    code = code.replace(/\blocalStorage\b/g, 'window.ModelBridgeDemoStorage')
      .replace('window.onload = function()', 'window.modelBridgeAdminReady = async function()')
      .replace('loadUsageDetails();\n\t\t};', 'return loadUsageDetails();\n\t\t};')
      .replace('showToast(\'连接测试成功！\')', 'showToast(\'样例格式已校验；未测试真实连接\')');
    const name = 'ui-' + scripts.length + '.js';
    scripts.push(name); add('assets/' + name, code + '\n');
    return '';
  });
  if (scripts.length !== 3 || !files.get('assets/ui-1.js').includes('window.modelBridgeAdminReady')) throw new Error('Unexpected admin script layout');
  const policy = "default-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  html = once(html, '<meta charset="UTF-8">', '<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' + escape(policy) + '"><meta name="referrer" content="no-referrer"><script src="/assets/anti-claude.js" data-anti-claude="1"></script>');
  html = once(html, '</head>', '<link rel="stylesheet" href="/assets/public-demo.css"></head>');
  html = once(html, '</body>', '<script type="module" src="/assets/boot.mjs"></script></body>');
  if (/<script\b(?![^>]*\bsrc=)/i.test(html) || /\son(?:click|change|input|keydown)=/i.test(html) || /\bnonce=/.test(html)) throw new Error('Unsafe static script export');
  add('index.html', html);
  add('assets/gateway-core.mjs', source + exported);
  for (const path of ['fixtures.mjs', 'transport.mjs', 'boot.mjs', 'public-demo.css', 'anti-claude.js']) add('assets/' + path, await readFile(join(repoRoot, 'demo', path)));
  add('assets/build-info.mjs', 'export const buildInfo = ' + JSON.stringify(info) + ';\nexport const uiScripts = ' + JSON.stringify(scripts) + ';\n');
  add('demo-info.json', JSON.stringify(info, null, 2) + '\n');
  add('.nojekyll', '');
  add('CNAME', 'modelbridge.cbnv.me\n');
  add('robots.txt', 'User-agent: ClaudeBot\nDisallow: /\n\nUser-agent: Claude-SearchBot\nDisallow: /\n\nUser-agent: Claude-User\nDisallow: /\n\nUser-agent: Claude-Web\nDisallow: /\n\nUser-agent: anthropic-ai\nDisallow: /\n\nUser-agent: *\nDisallow: /\n');
  add('404.html', '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><script src="/assets/anti-claude.js" data-anti-claude="1"></script><title>ModelBridge · 页面不存在</title></head><body><h1>页面不存在</h1><p><a href="/">控制台演示</a> · <a href="https://docs.cbnv.me/modelbridge/">使用文档</a></p></body></html>\n');

  // Preserve only known, source-owned legacy documentation routes.
  const redirectRoutes = [];
  for (const name of await allFiles(join(repoRoot, 'docs-site'))) {
    if (!name.endsWith('.md') || name.startsWith('.') || name.includes('node_modules/') || name === 'index.md' || name === 'README.md') continue;
    const route = name.replace(/index\.md$/, '').replace(/\.md$/, '');
    const target = 'https://docs.cbnv.me/modelbridge/' + route;
    const body = redirectPage(target);
    if (name.endsWith('/index.md')) add(route + 'index.html', body);
    else { add(route + '.html', body); add(route + '/index.html', body); }
    redirectRoutes.push({ route: '/' + route, target });
  }
  add('admin/index.html', redirectPage('https://modelbridge.cbnv.me/'));
  add('demo-redirects.json', JSON.stringify(redirectRoutes, null, 2) + '\n');
  const licenseFiles = ['LICENSE', 'NOTICE', 'ASSETS_LICENSES.md', 'LICENSE-ADDITIONAL_TERMS-zh-CN.md', 'LICENSE-ADDITIONAL_TERMS-en.md', 'IMPLEMENTATION-GUIDE.zh-en.md',
    ...((await allFiles(join(repoRoot, 'LICENSES'))).map(path => 'LICENSES/' + path))];
  for (const path of licenseFiles) add('licenses/' + path, await readFile(join(repoRoot, path)));
  const links = licenseFiles.map(path => '<li><a href="' + escape(path) + '">' + escape(path) + '</a></li>').join('');
  add('licenses/index.html', '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><script src="/assets/anti-claude.js" data-anti-claude="1"></script><title>ModelBridge · 源码与许可</title></head><body><h1>ModelBridge 演示源码与许可</h1><p>原创样例、演示适配器和管理界面按项目原有许可证分发；上游及第三方声明原样保留。公开演示不提供任何模型服务。</p><p>精确源码：<a href="' + info.sourceUrl + '">' + sourceCommit + '</a></p><ul>' + links + '</ul><p><a href="/">返回演示</a></p></body></html>\n');
  await mkdir(out, { recursive: false });
  for (const [path, value] of files) {
    const target = join(out, path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, value);
  }
  const assets = [];
  for (const path of [...files.keys()].sort()) {
    const bytes = await readFile(join(out, path));
    assets.push({ path, bytes: bytes.length, sha256: digest(bytes) });
  }
  const manifest = { schema: 1, sourceCommit, testBuild: dirty, excludes: ['demo-assets.json'], assets };
  await writeFile(join(out, 'demo-assets.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { ...info, out, files: assets.length + 1, manifestSha256: digest(JSON.stringify(manifest, null, 2) + '\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const index = args.indexOf('--out');
  if (index < 0 || !args[index + 1] || args.some((v, i) => v !== '--release' && v !== '--out' && i !== index + 1)) throw new Error('Usage: node tools/build-public-demo.mjs --out <new-directory> [--release]');
  console.log(JSON.stringify(await buildPublicDemo(args[index + 1], { release: args.includes('--release') }), null, 2));
}
