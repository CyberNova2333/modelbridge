import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequestRuntime } from '../src/platforms/shared.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const i18nPath = join(repoRoot, 'docs-site/.vitepress/theme/i18n.ts');
const layoutPath = join(repoRoot, 'docs-site/.vitepress/theme/Layout.vue');
const stylePath = join(repoRoot, 'docs-site/.vitepress/theme/style.css');
const apiExplorerPath = join(repoRoot, 'docs-site/.vitepress/theme/components/ApiExplorer.vue');
const togglePath = join(repoRoot, 'docs-site/.vitepress/theme/toggle.ts');
const workflowsDir = join(repoRoot, '.github/workflows');

function stubGlobals(t, overrides) {
  const previous = new Map();
  for (const [key, descriptor] of Object.entries(overrides)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const isAccessor = 'get' in descriptor || 'set' in descriptor;
    Object.defineProperty(globalThis, key, {
      configurable: true,
      ...(isAccessor ? {} : { writable: true }),
      ...descriptor,
    });
  }
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
}

function extractScriptSetup(sfcSource) {
  const match = /<script\s+setup(?:\s+lang="ts")?\s*>([\s\S]*?)<\/script>/.exec(sfcSource);
  assert.ok(match, 'Expected <script setup> block');
  return match[1];
}

test('i18n getTargetRedirectUrl normalizes leading slashes/backslashes and preserves valid routes', async () => {
  const { getTargetRedirectUrl } = await import(pathToFileURL(i18nPath).href);

  assert.equal(getTargetRedirectUrl('zh', '/en//evil.example', '/'), '/evil.example');
  assert.equal(getTargetRedirectUrl('zh', '/en/\\evil.example', '/'), '/evil.example');
  assert.equal(getTargetRedirectUrl('zh', '/en///nested/page', '/'), '/nested/page');
  assert.equal(getTargetRedirectUrl('en', '//evil.example', '/'), '/en/evil.example');
  assert.equal(getTargetRedirectUrl('en', '/\\evil.example', '/'), '/en/evil.example');
  assert.equal(
    getTargetRedirectUrl('zh', '/modelbridge/en//evil.example', '/modelbridge/'),
    '/modelbridge/evil.example',
  );
  assert.equal(getTargetRedirectUrl('en', '/docs/contracts', '/'), '/en/docs/contracts');
  assert.equal(getTargetRedirectUrl('zh', '/en/docs/contracts', '/'), '/docs/contracts');
  assert.equal(getTargetRedirectUrl('en', '/en/docs/contracts', '/'), null);
  assert.equal(getTargetRedirectUrl('zh', '/docs/contracts', '/'), null);
});

test('i18n checkAndApplyLanguageRedirect enforces same-origin resolution and handles storage errors', async t => {
  const { checkAndApplyLanguageRedirect, STORAGE_KEY_USER_LANG } = await import(
    pathToFileURL(i18nPath).href
  );

  const replaced = [];
  const storageMap = new Map([[STORAGE_KEY_USER_LANG, 'zh']]);
  const storageMock = {
    getItem: key => storageMap.get(key) ?? null,
    setItem: (key, value) => storageMap.set(key, String(value)),
    removeItem: key => storageMap.delete(key),
  };

  const locationState = {
    origin: 'https://docs.example',
    pathname: '/en//evil.example',
    search: '',
    hash: '',
    replace(url) {
      replaced.push(url);
    },
  };

  stubGlobals(t, {
    window: {
      value: {
        location: locationState,
        localStorage: storageMock,
      },
    },
    localStorage: { value: storageMock },
  });

  // Explicit English paths retain their language; normalization remains covered above.
  assert.equal(checkAndApplyLanguageRedirect('/'), false);
  assert.deepEqual(replaced, []);
  assert.equal(storageMap.get(STORAGE_KEY_USER_LANG), 'en');

  // Only a neutral root may select a language automatically.
  locationState.pathname = '/';
  assert.equal(checkAndApplyLanguageRedirect('/'), true);
  assert.deepEqual(replaced, ['https://docs.example/en/']);

  // Explicit cross-origin URL resolution must be rejected before location.replace.
  replaced.length = 0;
  locationState.origin = 'https://docs.example';
  locationState.pathname = '/';
  storageMap.set(STORAGE_KEY_USER_LANG, 'en');
  const OriginalURL = globalThis.URL;
  let crossOriginResolutions = 0;
  try {
    globalThis.URL = function MockCrossOriginURL() {
      crossOriginResolutions++;
      return { origin: 'https://evil.example', href: 'https://evil.example/en/docs/contracts' };
    };
    assert.equal(checkAndApplyLanguageRedirect('/'), false);
    assert.deepEqual(replaced, []);
    assert.equal(crossOriginResolutions, 1, 'the real automatic redirect must reach the same-origin guard');
  } finally {
    globalThis.URL = OriginalURL;
  }

  // Opaque/invalid origin fails closed before calling location.replace.
  replaced.length = 0;
  locationState.origin = 'null';
  locationState.pathname = '/';
  storageMap.set(STORAGE_KEY_USER_LANG, 'en');
  assert.equal(checkAndApplyLanguageRedirect('/'), false);
  assert.deepEqual(replaced, []);

  // Storage-restricted browsers do not throw.
  stubGlobals(t, {
    localStorage: {
      get() {
        throw new Error('SecurityError');
      },
    },
  });
  assert.equal(checkAndApplyLanguageRedirect('/'), false);
});

test('i18n setupLanguageSwitcherListener only treats translation dropdowns as translation menu links', async t => {
  const listeners = new Map();
  const writes = [];

  class FakeElement {
    constructor({ tagName = 'DIV', attrs = {}, matchedSelectors = [] } = {}) {
      this.tagName = tagName;
      this.attrs = attrs;
      this.matchedSelectors = new Set(matchedSelectors);
    }
    closest(selector) {
      const parts = selector.split(',').map(s => s.trim());
      if (parts.some(part => this.matchedSelectors.has(part))) return this;
      return null;
    }
    getAttribute(name) {
      return this.attrs[name] ?? null;
    }
  }

  const storageMock = {
    getItem: () => null,
    setItem: (k, v) => writes.push([k, v]),
  };

  stubGlobals(t, {
    Element: { value: FakeElement },
    window: { value: { location: { href: 'https://docs.example/modelbridge/docs/', origin: 'https://docs.example' } } },
    localStorage: { value: storageMock },
    document: {
      value: {
        addEventListener(type, fn) {
          listeners.set(type, fn);
        },
      },
    },
  });

  const { setupLanguageSwitcherListener, STORAGE_KEY_USER_LANG } = await import(
    `${pathToFileURL(i18nPath).href}?listener-case=1`
  );
  setupLanguageSwitcherListener('/modelbridge/');
  const onClick = listeners.get('click');
  assert.equal(typeof onClick, 'function');

  // Regular top-bar / mobile menu links must NOT overwrite language preference.
  onClick({
    target: new FakeElement({
      tagName: 'A',
      attrs: { href: '/modelbridge/docs/' },
      matchedSelectors: ['a', '.VPNavBarMenuLink'],
    }),
  });
  onClick({
    target: new FakeElement({
      tagName: 'A',
      attrs: { href: '/modelbridge/docs/' },
      matchedSelectors: ['a', '.VPNavScreenMenuLink'],
    }),
  });
  assert.deepEqual(writes, []);

  // Translation dropdown links DO update language preference.
  onClick({
    target: new FakeElement({
      tagName: 'A',
      attrs: { href: '/modelbridge/en/docs/' },
      matchedSelectors: ['a', '.VPNavBarTranslations'],
    }),
  });
  onClick({
    target: new FakeElement({
      tagName: 'A',
      attrs: { href: '/modelbridge/docs/' },
      matchedSelectors: ['a', '.VPNavScreenTranslations'],
    }),
  });
  // Even translation-looking links cannot change preferences for another origin/project.
  for (const href of ['https://outside.example/modelbridge/en/', '/another/en/']) {
    onClick({
      target: new FakeElement({
        tagName: 'A', attrs: { href, hreflang: 'en' },
        matchedSelectors: ['a', '.VPNavBarTranslations'],
      }),
    });
  }
  assert.deepEqual(writes, [
    [STORAGE_KEY_USER_LANG, 'en'],
    [STORAGE_KEY_USER_LANG, 'zh'],
  ]);
});

test('Layout.vue uses accessible button for toast undo and survives storage-restricted browsers', async t => {
  const [layoutSrc, styleSrc] = await Promise.all([
    readFile(layoutPath, 'utf8'),
    readFile(stylePath, 'utf8'),
  ]);

  assert.equal(layoutSrc.includes('javascript:void(0)'), false);
  assert.match(
    layoutSrc,
    /<button[^>]*type="button"[^>]*class="cbnv-serious-toast__undo"[^>]*@click="undoSerious"/s,
  );
  const undoCssMatch = /\.cbnv-serious-toast__undo\s*\{([^}]*)\}/.exec(styleSrc);
  assert.ok(undoCssMatch, 'Expected .cbnv-serious-toast__undo CSS rule');
  for (const prop of [
    'display: inline;',
    'padding: 0;',
    'border: 0;',
    'background: transparent;',
    'font: inherit;',
  ]) {
    assert.ok(undoCssMatch[1].includes(prop), `Expected reset property ${prop}`);
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'modelbridge-layout-guard-'));
  t.after(async () => rm(tempDir, { recursive: true, force: true }));

  const classListOps = [];
  const docElement = {
    classList: {
      add: c => classListOps.push(['add', c]),
      remove: c => classListOps.push(['remove', c]),
    },
  };
  const listenerAdded = [];
  const throwingStorage = {
    get() {
      throw new Error('SecurityError: storage blocked');
    },
  };

  stubGlobals(t, {
    Element: { value: class {} },
    document: {
      value: {
        documentElement: docElement,
        addEventListener(type) {
          listenerAdded.push(type);
        },
      },
    },
    window: {
      value: Object.defineProperties(
        {
          location: { origin: 'https://docs.example', pathname: '/docs/', search: '', hash: '', replace() {} },
        },
        {
          localStorage: throwingStorage,
          sessionStorage: throwingStorage,
        },
      ),
    },
  });
  stubGlobals(t, {
    localStorage: throwingStorage,
    sessionStorage: throwingStorage,
  });

  const vueStubPath = join(tempDir, 'vue-stub.mjs');
  await writeFile(
    vueStubPath,
    `export const mounted = [];
export const ref = v => ({ value: v });
export const computed = fn => ({ get value() { return fn(); } });
export const onMounted = fn => mounted.push(fn);
export const watch = () => {};
`,
  );
  const vpStubPath = join(tempDir, 'vp-stub.mjs');
  await writeFile(
    vpStubPath,
    `export default { Layout: {} };
export const useRoute = () => ({ path: '/docs/contracts' });
export const useData = () => ({ frontmatter: { value: {} }, site: { value: { base: '/' } } });
`,
  );

  const scriptSetup = extractScriptSetup(layoutSrc)
    .replace('"vitepress/theme"', JSON.stringify(pathToFileURL(vpStubPath).href))
    .replace("'vitepress'", JSON.stringify(pathToFileURL(vpStubPath).href))
    .replace('"vue"', JSON.stringify(pathToFileURL(vueStubPath).href))
    .replace("'./i18n'", JSON.stringify(`${pathToFileURL(i18nPath).href}?layout-guard=1`));

  const layoutModulePath = join(tempDir, 'layout-script.mjs');
  await writeFile(
    layoutModulePath,
    `${scriptSetup}
export { evaluateRouteMode, undoSerious, toggleManual, isSeriousMode, showToast, toastTimer };
`,
  );

  const vueStub = await import(pathToFileURL(vueStubPath).href);
  const layoutMod = await import(pathToFileURL(layoutModulePath).href);

  t.after(() => {
    if (layoutMod.toastTimer) clearTimeout(layoutMod.toastTimer);
  });

  assert.equal(vueStub.mounted.length, 1);
  assert.doesNotThrow(() => vueStub.mounted[0]());
  assert.ok(listenerAdded.includes('click'), 'setupLanguageSwitcherListener must still run after evaluateRouteMode');
  assert.equal(layoutMod.isSeriousMode.value, true);
  assert.equal(layoutMod.showToast.value, true);

  assert.doesNotThrow(() => layoutMod.undoSerious());
  assert.equal(layoutMod.isSeriousMode.value, false);

  assert.match(
    layoutSrc,
    /syncLanguageOnRoute\(\s*newPath\s*,\s*site\.value\?\.base\s*\|\|\s*['"]\/['"]\s*\)/,
  );
  assert.doesNotThrow(() => layoutMod.toggleManual());
  assert.equal(layoutMod.isSeriousMode.value, true);
  assert.ok(classListOps.length > 0);
});

test('i18n syncLanguageOnRoute strips non-root base before detecting English routes', async t => {
  const { syncLanguageOnRoute, STORAGE_KEY_USER_LANG } = await import(
    pathToFileURL(i18nPath).href
  );

  const storageMap = new Map();
  const storageMock = {
    getItem: key => storageMap.get(key) ?? null,
    setItem: (key, value) => storageMap.set(key, String(value)),
  };

  stubGlobals(t, {
    window: { value: { localStorage: storageMock } },
    localStorage: { value: storageMock },
  });

  assert.equal(
    syncLanguageOnRoute('/modelbridge/en/docs/contracts', '/modelbridge/'),
    'en',
  );
  assert.equal(storageMap.get(STORAGE_KEY_USER_LANG), 'en');

  assert.equal(
    syncLanguageOnRoute('/modelbridge/docs/contracts', '/modelbridge/'),
    'zh',
  );
  assert.equal(storageMap.get(STORAGE_KEY_USER_LANG), 'zh');

  // Neutral-root synchronization must not overwrite a previously selected language.
  storageMap.set(STORAGE_KEY_USER_LANG, 'en');
  assert.equal(syncLanguageOnRoute('/modelbridge', '/modelbridge/'), null);
  assert.equal(syncLanguageOnRoute('/modelbridge/', '/modelbridge/'), null);
  assert.equal(syncLanguageOnRoute('/another/docs/', '/modelbridge/'), null);
  assert.equal(storageMap.get(STORAGE_KEY_USER_LANG), 'en');

  assert.equal(syncLanguageOnRoute('/en/docs/contracts'), 'en');
  assert.equal(storageMap.get(STORAGE_KEY_USER_LANG), 'en');
});

test('ApiExplorer.vue guards malformed hash URI sequences in syncFromHash', async t => {
  const apiExplorerSrc = await readFile(apiExplorerPath, 'utf8');
  const tempDir = await mkdtemp(join(tmpdir(), 'modelbridge-api-explorer-guard-'));
  t.after(async () => rm(tempDir, { recursive: true, force: true }));

  const windowListeners = new Map();
  stubGlobals(t, {
    window: {
      value: {
        location: { hash: '#%E0%A4%A' },
        scrollY: 0,
        addEventListener: (type, fn) => windowListeners.set(type, fn),
        removeEventListener: () => {},
        requestAnimationFrame: () => {},
      },
    },
  });

  const vueStubPath = join(tempDir, 'vue-stub.mjs');
  await writeFile(
    vueStubPath,
    `export const mounted = [];
export const ref = v => ({ value: v });
export const shallowRef = v => ({ value: v });
export const computed = fn => ({ get value() { return fn(); } });
export const onMounted = fn => mounted.push(fn);
export const onUnmounted = () => {};
export const watch = () => {};
`,
  );

  const apiTypesPath = join(repoRoot, 'docs-site/.vitepress/data/api-types.ts');
  const scriptSetup = extractScriptSetup(apiExplorerSrc)
    .replace("'vue'", JSON.stringify(pathToFileURL(vueStubPath).href))
    .replace("'../../data/api-types'", JSON.stringify(pathToFileURL(apiTypesPath).href));

  const apiModulePath = join(tempDir, 'api-explorer-script.ts');
  await writeFile(
    apiModulePath,
    `const defineProps = () => ({ spec: { items: [{ id: 'chat' }], groups: [], labels: {}, environments: [] } });
${scriptSetup}
export { syncFromHash, selectedId };
`,
  );

  const vueStub = await import(pathToFileURL(vueStubPath).href);
  const apiMod = await import(pathToFileURL(apiModulePath).href);

  assert.equal(vueStub.mounted.length, 1);
  assert.doesNotThrow(() => vueStub.mounted[0]());
  assert.doesNotThrow(() => apiMod.syncFromHash());
  assert.equal(apiMod.selectedId.value, 'chat');
  assert.equal(typeof windowListeners.get('hashchange'), 'function');
  assert.doesNotThrow(() => windowListeners.get('hashchange')());
});

test('toggle.ts scopes MutationObserver to .VPNav when present and ignores self-injected hosts', async t => {
  const observed = [];
  const callbacks = [];

  class FakeElement {
    constructor(classes = [], matchesSwitch = false) {
      this._classes = new Set(classes);
      this._matchesSwitch = matchesSwitch;
      this.children = [];
      this.classList = {
        contains: c => this._classes.has(c),
        add: c => this._classes.add(c),
        remove: c => this._classes.delete(c),
        toggle: (c, force) => (force ? this._classes.add(c) : this._classes.delete(c)),
      };
    }
    setAttribute() {}
    attachShadow() {
      return {
        append() {},
        querySelector: () => ({
          classList: { toggle() {}, add() {}, remove() {} },
        }),
      };
    }
    appendChild(child) {
      this.children.push(child);
    }
    addEventListener() {}
    matches(selector) {
      return selector === 'button.VPSwitch' && this._matchesSwitch;
    }
    querySelectorAll() {
      return [];
    }
  }

  const navNode = new FakeElement(['VPNav']);
  const docElement = new FakeElement();

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      callbacks.push(cb);
    }
    observe(target, options) {
      observed.push({ target, options });
    }
    disconnect() {}
  }

  stubGlobals(t, {
    Element: { value: FakeElement },
    MutationObserver: { value: FakeMutationObserver },
    window: {
      value: {
        matchMedia: () => ({ matches: false }),
        setTimeout: () => 0,
        clearTimeout() {},
      },
    },
    document: {
      value: {
        readyState: 'complete',
        documentElement: docElement,
        querySelector: selector => (selector === '.VPNav' ? navNode : null),
        querySelectorAll: () => [],
        getElementById: () => null,
        createElement: () => new FakeElement(),
      },
    },
  });

  const { setupAppearanceToggle } = await import(`${pathToFileURL(togglePath).href}?toggle-case=1`);
  setupAppearanceToggle();

  const childListObs = observed.find(entry => entry.options?.childList);
  assert.ok(childListObs, 'Expected childList MutationObserver');
  assert.equal(childListObs.target, navNode, 'Must observe .VPNav instead of documentElement');

  const injectedHost = new FakeElement(['adv-appearance-host']);
  const dynamicSwitch = new FakeElement([], true);
  callbacks[0]([{ addedNodes: [injectedHost, dynamicSwitch] }]);
  assert.equal(injectedHost.children.length, 0);
  assert.equal(dynamicSwitch.classList.contains('adv-appearance-mounted'), true);
});

test('ESA validateEsaTarget rejects trailing-dot, localhost, internal, and single-label hosts while allowing public domains', async () => {
  let calls = 0;
  const rt = createRequestRuntime({
    platform: 'esa',
    request: new Request('https://gateway.example/v1/chat/completions'),
    fetch: async () => {
      calls += 1;
      return new Response('OK');
    },
  });

  try {
    const rejected = [
      'https://localhost/v1',
      'https://localhost./v1',
      'https://sub.localhost/v1',
      'https://sub.localhost./v1',
      'https://metadata.google.internal/v1',
      'https://metadata.google.internal./v1',
      'https://svc.local/v1',
      'https://svc.local./v1',
      'https://internal/v1',
      'https://api.openai.com./v1',
      'https://127.0.0.1./v1',
      'http://2130706433./v1',
    ];
    for (const url of rejected) {
      await assert.rejects(
        rt.fetch(url),
        error => error.code === 'platform_fetch_target_invalid' && !error.message.includes(url),
        `Expected ESA target rejection for ${url}`,
      );
    }
    assert.equal(calls, 0);
    assert.equal(rt.subrequestsUsed, 0);

    await rt.fetch('https://api.openai.com/v1');
    await rt.fetch('https://api.openai.com:443/v1');
    await rt.fetch('http://api.openai.com:80/v1');
    assert.equal(calls, 3);
  } finally {
    rt.dispose();
  }
});

test('all .github/workflows/*.yml files pin actions to 40-char commit SHAs and follow least-privilege rules', async () => {
  const entries = (await readdir(workflowsDir)).filter(name => /\.ya?ml$/.test(name)).sort();
  assert.ok(entries.length >= 4);

  for (const name of entries) {
    const src = await readFile(join(workflowsDir, name), 'utf8');
    const usesLines = [...src.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+(?:\s+#.*)?)$/gm)];
    assert.ok(usesLines.length > 0, `Expected at least one uses: step in ${name}`);
    for (const match of usesLines) {
      const ref = match[1].trim();
      if (name === 'docs-pages.yml' && ref === "CyberNova2333/cybernova-docs/.github/workflows/build-snapshot.yml@c61d02ab92cd9b6ffe77bea0fd44290384a840f9") continue;
      assert.match(
        ref,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?@[0-9a-f]{40}(?:\s+#.*)?$/,
        `Action must be pinned to a 40-char SHA in ${name}: ${ref}`,
      );
    }
  }

  const testWorkflowSrc = await readFile(join(workflowsDir, 'test.yml'), 'utf8');
  assert.equal(testWorkflowSrc.includes('pnpm/action-setup@v4'), false);
  const pinnedPnpmMatches = testWorkflowSrc.match(
    /uses:\s*pnpm\/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1\s*#\s*v4\.3\.0/g,
  );
  assert.equal(pinnedPnpmMatches?.length, 2);

  const pagesWorkflowSrc = await readFile(join(workflowsDir, 'docs-pages.yml'), 'utf8');
  const normalizedDocsWorkflow = pagesWorkflowSrc.replace(/\r\n/g, '\n').split('\n')
    .filter(line => !line.trimStart().startsWith('#')).join('\n').trim();
  assert.equal(normalizedDocsWorkflow, "name: 文档站自动快照发布\n\non:\n  push:\n    branches: [main]\n    paths:\n      - 'docs-site/**'\n      - 'docs/**'\n      - 'repo-docs/**'\n      - 'README.md'\n      - 'README.en.md'\n      - 'ASSETS_LICENSES.md'\n      - 'LICENSE*'\n      - 'LICENSES/**'\n      - 'licenses/**'\n      - 'THIRD*NOTICES*'\n      - '.github/workflows/docs-pages.yml'\n  workflow_dispatch:\n    inputs:\n      skip_deploy:\n        description: '仅构建并校验文档，不更新公开快照'\n        required: false\n        type: boolean\n        default: false\n\npermissions:\n  contents: read\n\nconcurrency:\n  group: docs-pages\n  cancel-in-progress: false\n\njobs:\n  snapshot:\n    name: 发布文档站快照\n    if: github.ref == 'refs/heads/main'\n    permissions:\n      contents: write\n    uses: CyberNova2333/cybernova-docs/.github/workflows/build-snapshot.yml@c61d02ab92cd9b6ffe77bea0fd44290384a840f9\n    with:\n      skip_publish: ${{ github.event_name == 'workflow_dispatch' && inputs.skip_deploy }}\n    secrets:\n      DOCS_DISPATCH_APP_CLIENT_ID: ${{ secrets.DOCS_DISPATCH_APP_CLIENT_ID }}\n      DOCS_DISPATCH_APP_PRIVATE_KEY: ${{ secrets.DOCS_DISPATCH_APP_PRIVATE_KEY }}\n      DOCS_DISPATCH_TOKEN: ${{ secrets.DOCS_DISPATCH_TOKEN }}",
    'docs-pages.yml must match the reviewed, pinned public documentation caller and explicit permission/secret boundary');

  const syncWorkflowSrc = await readFile(join(workflowsDir, 'sync-assets-licenses.yml'), 'utf8');
  assert.match(
    syncWorkflowSrc,
    /uses:\s*actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\s*#\s*v7\.0\.1/,
  );
  assert.equal(syncWorkflowSrc.includes('persist-credentials: false'), false);
  assert.match(syncWorkflowSrc, /fetch-depth:\s*0/);
  assert.match(syncWorkflowSrc, /token:\s*\$\{\{\s*secrets\.AUTHORS_VAR_TOKEN/);
});
