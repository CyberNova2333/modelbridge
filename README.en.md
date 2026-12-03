<h1 align="center">
  <img src="assets/modelbridge-logo.svg" width="560" alt="ModelBridge">
</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0--only-2563eb?style=flat-square" alt="License: AGPL-3.0-only"></a>
  <a href="docs-site/en/docs/index.md"><img src="https://img.shields.io/badge/Cloudflare-Workers-0c5cab?style=flat-square&amp;logo=cloudflare&amp;logoColor=white" alt="Runtime: Cloudflare Workers"></a>
  <a href="src/self-hosted/server.mjs"><img src="https://img.shields.io/badge/State-Node.js_24_%2B_SQLite-3178c6?style=flat-square" alt="State Backend: Node.js 24 + SQLite"></a>
  <a href="docs-site/en/docs/contracts.md"><img src="https://img.shields.io/badge/API-OpenAI%20%7C%20Anthropic%20%7C%20Gemini-1d4ed8?style=flat-square" alt="APIs: OpenAI, Anthropic, Gemini"></a>
</p>

<p align="center">
  <a href="README.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  <a href="https://modelbridge.cbnv.me/">Local Demo</a> · <a href="https://docs.cbnv.me/modelbridge/en/">Docs Site</a> · <a href="#quick-start">Quick Start</a> · <a href="docs-site/en/docs/index.md">Deployment</a> · <a href="repo-docs/README.md">Source Guide (ZH)</a> · <a href="CONTRIBUTING.md">Contributing</a>
</p>

**ModelBridge** is a multi-protocol AI API proxy and router derived from [WorkersAI2API](https://github.com/cmliussss2024/WorkersAI2API). One shared core exposes **OpenAI, Anthropic, and Gemini** client endpoints plus specialized Cloudflare Workers AI task routes (Responses, Image gen/edit, TTS/ASR/Realtime WebSocket, Rerank, Translation, Classification, Vision, and System One) across Cloudflare Workers, EdgeOne Makers, Alibaba Cloud ESA, and a self-hosted Node.js 24 + SQLite state service. It rejects unsupported model parameters pre-flight and returns `501` for cross-provider Gemini `:countTokens` without faking compatibility.

## Capabilities & Architecture Flow

- **Cross-Protocol & Specialized Endpoint Coverage**: Serves `/v1/chat/completions`, `/v1/completions`, `/v1/responses` (CF `gpt-oss-120b`/`20b` & OpenAI), `/v1/embeddings` (including multimodal `embeddinggemma-2`), `/v1/images/{generations,edits}`, `/v1/audio/{speech,transcriptions,translations,realtime,turn-detection}`, `/v1/rerank`, `/v1/translations`, `/v1/classifications`, `/v1/extractions`, `/v1/decisions`, `/v1/vision`, `/v1/ai/run`, `/v1/messages`, and `/v1beta/models/*`. Adapts `moondream3.1-9B-A2B`, `clairic`, and `clef*` on chat endpoints while rejecting mismatched non-chat models pre-flight (`400`).
- **Single State Authority & 4-Credential Isolation**: Separates `ADMIN_PASSWORD` (24h sessions), client `apiKeys`, upstream credentials, and `MODELBRIDGE_STATE_TOKEN` across self-hosted SQLite transactions or compatibility `AppConfigStore` DO.
- **Deterministic Routing & Bounded Failover**: Resolves `@cf/`, provider prefixes, `upstream:<accountId>:<model>`, and the 48-entry `cloudflare-model-map.json`; fails over across at most 3 candidate accounts only on explicit `401/403/404/429` rejections.
- **Edge Runtime Adapters & Admin Console**: Ships a Primer-styled portal `/` and admin UI `/admin` with streamed JSON/binary/multipart byte budgets (Cloudflare `16 MiB`, Makers `1 MiB`, ESA `4` subrequests / `9s` first byte / `115s` total).

## Capabilities & Explicit Non-Goals

| Area | What ModelBridge Delivers | Explicit Non-Goals & Hard Bounds |
| --- | --- | --- |
| Multi-Protocol & Task Endpoints | OpenAI (chat/completions/responses/embeddings/images/audio/models), Anthropic `/v1/messages`, Gemini `/v1beta/models/*` (incl. `moondream`), plus rerank/translation/classification/System One/`/v1/ai/run` | **Pre-flight 400** on unsupported params (CF `/v1/responses` streaming, CF `response_format=url`/`n>1`/`mask`, Aura `speed!=1`); Gemini `:countTokens` returns `501` |
| State & Credentials | 4-domain secret isolation; transactional Node 24 WAL SQLite or `AppConfigStore` DO; `upstream:<id>:<model>` routing | **No** SQLite/DO dual-write or silent fallback; `modelMap` is not an access-control allowlist |
| Budgets & Failover | Emits 6 bundles (`1 MiB` Makers, `4`-fetch ESA); bounded 3-account failover strictly on `401/403/404/429` | **Never** retries timeouts or `5xx` errors (prevents double billing); 10k Neurons counter is advisory only |

```mermaid
flowchart LR
    C["Clients (OpenAI / Anthropic / Gemini)"] -->|"Bearer / x-api-key / x-goog-api-key"| G["Edge Entry (CF / Makers / ESA)"]
    G -->|"Per-request budget & auth"| R["Shared Core (_worker.js)"]
    R <-->|"HTTPS RPC or DO store"| S["State Authority (Node 24 SQLite / DO)"]
    R -->|"Bounded fetch & conversion"| U["Upstreams (CF / OpenAI / Anthropic / Gemini / AG)"]
    U -->|"Sanitized JSON / SSE"| C
```

## Browser-local demo

[Open the admin demo](https://modelbridge.cbnv.me/) to try the actual interface with fictional accounts, model mappings, sample keys, fixed usage and protocol conversion. The persistent demo notice makes its scope explicit: no provider connection, working model API or inference. Do not enter real credentials or private information.

Changes stay in this browser's separate demo storage and can be reset. The protocol panel runs the project's existing conversion functions and displays request structures or unsupported constraints, not generated answers. See the [demo guide](docs-site/en/modules/public-demo.md) for build, source receipts and publication boundaries, or the [central documentation](https://docs.cbnv.me/modelbridge/en/) for real deployment.

## Quick Start

Run the mocked regression suite and generate all six deployment projects under `dist/` (requires Node.js 24+; no root `pnpm install` needed):

```sh
git clone https://github.com/CyberNova2333/modelbridge.git
cd modelbridge
node --test tests/*.test.mjs
node tools/build-platforms.mjs
```

| Deployment / Mode | Output & Scope | Documentation Entry |
| :--- | :--- | :--- |
| **Self-Hosted State + Remote Gateways (Recommended)** | `dist/self-hosted-state/` shared by `cloudflare-remote`, `edgeone`, `esa` | [Getting Started & Deployment](docs-site/en/docs/index.md) · [Template](deploy/self-hosted-state/README.md) |
| **Cloudflare Workers (Remote State)** | `dist/cloudflare-remote/` without KV or Durable Object bindings | [Multi-Platform Matrix](docs-site/en/docs/index.md#multi-platform-deployment-matrix) · [Template](deploy/cloudflare-remote/README.md) |
| **Cloudflare Workers / Pages (Native DO)** | `_worker.js` + `wrangler.toml` with `AppConfigStore` compatibility | [Native DO & Pages](docs-site/en/docs/index.md#native-cloudflare-do--pages-compatibility) · [Template](deploy/cloudflare/README.md) |
| **EdgeOne Makers / Alibaba Cloud ESA** | `dist/edgeone/` (`1 MiB` limit) and `dist/esa/` (`4`-fetch cap) | [Platform Budgets](docs-site/en/docs/index.md#multi-platform-deployment-matrix) · [Deployment FAQ](docs-site/en/docs/deployment-faq.md) |
| **Offline Migration, Backup & Docs Site** | `tools/state-admin.mjs` and `pnpm --dir docs-site run docs:build` | [Decisions & Migrations](docs-site/en/docs/migrations.md) · [Walkthrough (ZH)](repo-docs/walkthroughs/one-real-run.md) |

## Pre-Adoption FAQ

- **Q: Does ModelBridge support self-hosted Ollama, vLLM, or custom OpenAI-compatible endpoints?**
  Yes. Create an `openai` upstream account in the admin UI with a custom `baseUrl` (public HTTPS, or HTTP loopback for local development) and declare its model IDs; there is no separate Ollama provider type.
- **Q: Should I choose `Node.js 24 + SQLite` or native Cloudflare `DO / KV`?**
  New deployments should use `self-hosted-state` (single-host SQLite + WAL transactions) so Cloudflare, Makers, and ESA share one authority; native DO remains for existing Cloudflare setups, and KV is only migrated once on DO initialization.
- **Q: Do `cloudflare-model-map.json` or the 10,000 Neurons counter enforce hard spending caps?**
  No. The 48 preset aliases and cached 5-minute dashboard counter are discovery and display helpers only, not server-side spending limiters.
- **Q: Will ModelBridge retry another account on timeouts or `5xx` errors?**
  No. To prevent duplicate billing after an upstream may have started generation, failover occurs only on explicit `401`, `403`, `404`, or `429` responses (up to 3 candidates).

## Reading Paths

| Goal | Docs Site (`docs-site/`) | Source Guide (`repo-docs/`, Chinese) |
| :--- | :--- | :--- |
| Deployments, Secrets & Env Matrix | [Getting Started & Deployment](docs-site/en/docs/index.md) · [Deployment FAQ](docs-site/en/docs/deployment-faq.md) | [Platform Adapters & State](repo-docs/modules/platform-adapters.md) |
| Client APIs, Routing & Custom Providers | [API & Routing Contracts](docs-site/en/docs/contracts.md) · [API & Component Reference](docs-site/en/api-reference/index.md) · [Adapters & Extensions](docs-site/en/docs/adapters.md) | [Routing & Protocols](repo-docs/modules/routing-and-protocols.md) · [Upstreams & Quota](repo-docs/modules/upstream-and-quota.md) |
| Request Lifecycle & Code Navigation | [Architecture & Code Tour](docs-site/en/docs/architecture.md) | [One Real Run](repo-docs/walkthroughs/one-real-run.md) · [Code Map](repo-docs/code-map.md) · [Access & Config](repo-docs/modules/access-and-config.md) |
| DO Migration, Backups & ADRs | [Decisions & Migrations (ADR)](docs-site/en/docs/migrations.md) | [Glossary](repo-docs/glossary.md) · [Source Evidence](repo-docs/references/source-evidence.md) · [Change Log](repo-docs/change-log.md) |
| Contributing, Hooks & Security Policy | — | [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [AGENTS.md](AGENTS.md) |

## Acknowledgments & License

**Separate documentation licensing:** Original documentation content included in the official documentation site for which CyberNova holds the necessary rights is additionally licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), for publication through the planned [central documentation site](https://docs.cbnv.me/modelbridge/). This non-exclusive grant does not extend to software code, third-party materials, or separately licensed assets and does not revoke or restrict any existing license. See [ASSETS_LICENSES.md](ASSETS_LICENSES.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for scope and contribution requirements.

Built on [WorkersAI2API](https://github.com/cmliussss2024/WorkersAI2API) and the [Cloudflare](https://www.cloudflare.com/) ecosystem. Licensed under [GNU AGPLv3](LICENSE) (`AGPL-3.0-only`); the original WorkersAI2API MIT copyright and license text are preserved verbatim in [`LICENSES/WorkersAI2API-MIT.txt`](LICENSES/WorkersAI2API-MIT.txt), with provenance notices in [`NOTICE`](NOTICE).

- **Additional Terms & Assets**: Pursuant to Section 7 of GNU AGPLv3, Covered Material is governed by [`LICENSE-ADDITIONAL_TERMS-zh-CN.md`](LICENSE-ADDITIONAL_TERMS-zh-CN.md) (English reference translation: [`LICENSE-ADDITIONAL_TERMS-en.md`](LICENSE-ADDITIONAL_TERMS-en.md); the Simplified Chinese Full Text prevails), setting forth provenance, modification marking, anti-impersonation, conditional permissive-extension exemptions, and project identifier boundaries; engineering guidance is provided in [`IMPLEMENTATION-GUIDE.zh-en.md`](IMPLEMENTATION-GUIDE.zh-en.md), and the unified four-section manifest of human authors, AI assistants, upstream/third-party code, and independent artwork, fonts, and project identifiers is maintained in [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md). Authorization for additional requirements and for Sections 9.5–9.6 additional permissions is verified separately per copyright holder; third-party or upstream materials remain governed by their existing valid licenses.
