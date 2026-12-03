# Browser-local demo

The [public demo](https://modelbridge.cbnv.me/) reuses ModelBridge's actual administration interface. Its persistent **Demo mode / sample data** notice identifies the fictional accounts, endpoints, keys and usage. It does not contact providers, expose a working model API, execute tools or perform inference. Deployment guidance remains on the [central documentation site](https://docs.cbnv.me/modelbridge/en/).

## What you can try

Use the existing account editor to add, rename, disable and delete samples, select a provider and declare models. Credentials and endpoints remain fixed demo placeholders. Sample validation runs the shared account normalizer; it does not test a provider connection or permission. Model mappings and key management use the shared administration API in memory. Generated `demo-local-` keys have no real service authority.

The protocol panel runs five original, fixed requests through the project's real conversion functions. It shows request structures for OpenAI, Anthropic and Gemini, a tool definition and the explicit rejection of an unsupported Anthropic `seed` constraint. Output is a converted request or a rejection, never a generated answer or an all-model compatibility claim.

Edits persist only under `modelbridge.demo.v1.` in this browser. Reload restores accounts, mappings and sample keys. Reset removes the demo configuration and usage caches while preserving unrelated storage. If storage is unavailable, the page states the limitation and keeps current-page edits in memory. Invalid or non-demo saved configuration returns to samples. Do not enter credentials or private information in any editable field.

## Runtime and network boundary

The static builder invokes the original `handleAdminPage` renderer and exports its HTML and scripts. A separate demo adapter reuses `createGateway` and `GatewayStateStore` with an in-memory host. The real shared login flow creates a local session; the adapter keeps its token in a closure and presents it only to the unchanged core's authentication check. Browser Request/Response filtering of Cookie and Set-Cookie is handled inside this in-memory adapter. No browser cookie, persisted session, public login endpoint or authentication bypass is introduced.

The adapter permits only sample account/key/mapping operations, fixed usage and local format validation. Input and restored state reject non-demo credentials, remote endpoints, OAuth and unknown fields. Unknown routes, methods and external URLs fail closed. There is no native fetch fallback and the injected upstream fetch always rejects. CSP independently uses `connect-src 'none'`. Scripts and styles are self-hosted; original inline styles remain allowed.

The main HTML has no inline scripts, event attributes or static nonce. Pages serves the shared core as a browser module, not as a Worker. The export contains no cloud state binding, real credential or running backend. The production Worker and its normal deployment outputs remain unchanged.

## Source, artifacts and publication

Run from Node.js 24 or newer:

```sh
node --test tests/public-demo.test.mjs
node tools/build-public-demo.mjs --out /absolute/path/to/new-site
```

The output directory must be new. `--release` requires a clean exact Git commit and checks GitHub's source SHA when present. Development exports are explicitly marked as test builds. `demo-info.json` records the source commit, core digest and network boundary; `demo-assets.json` lists the size and SHA-256 of every other artifact and explicitly excludes itself.

The `licenses/` directory includes the complete project license, NOTICE, original upstream MIT notice, asset inventory, additional terms and implementation guide, with a link to exact source. Demo fixtures and adapters follow the existing project license without changing third-party rights.

The independent manual main-only Pages workflow runs the original regression suite, platform builds, static export and real browser interactions before uploading the complete site. The existing docs snapshot workflow remains separate. Known legacy documentation paths redirect to their fixed counterparts under the central site, preserving query and hash in JavaScript. Canonical and clickable fallback links are always available; without JavaScript, dynamic query/hash preservation is unavailable. Unknown paths remain 404.

The documentation theme honors explicit Chinese and English paths. Only the neutral root within the actual project base selects a language from saved or browser preference; paths outside this project do not update shared preferences. Language navigation restores an omitted query only for the exact counterpart page, preserving the target fragment, existing route guards and one history entry. Ordinary links and explicit destination queries are unchanged.

Browser acceptance exercises light/dark, desktop, narrow phone and landscape layouts, real form operations, reload persistence, storage denial, conversion/rejection and the absence of network API calls. Emulated touch and viewport checks do not establish physical-device or real-provider behavior. Publication is confirmed separately by the exact source and asset receipts.
