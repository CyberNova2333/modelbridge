import test from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../_worker.js';
import { createCloudflareHandler } from '../src/platforms/cloudflare.mjs';
import { createEdgeOneHandler } from '../src/platforms/edgeone.mjs';

function makeEnv() {
	return {
		ADMIN_PASSWORD: 'test-password',
		KV: { get: async () => null, put: async () => {} },
		CONFIG_STORE: {
			idFromName: () => 'id',
			get: () => ({ fetch: async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }) }),
		},
	};
}

function makeRequest(path, { method = 'GET', headers = {}, cf } = {}) {
	const req = new Request(`https://aigateway.cbnv.top${path}`, { method, headers });
	if (cf !== undefined) {
		Object.defineProperty(req, 'cf', { value: cf, configurable: true });
	}
	return req;
}

test('blocks Anthropic/Claude crawler User-Agents across methods and paths', async () => {
	const env = makeEnv();
	const blockedUas = [
		'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
		'Mozilla/5.0 (compatible; cLaUdE-sEaRcHbOt/1.0; +Claude-SearchBot@anthropic.com)',
		'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
		'Mozilla/5.0 (compatible; Claude-Web/1.0)',
		'anthropic-ai',
	];
	for (const ua of blockedUas) {
		for (const [method, path] of [['GET', '/'], ['GET', '/robots.txt'], ['OPTIONS', '/v1/models'], ['HEAD', '/']]) {
			const res = await gateway.fetch(makeRequest(path, { method, headers: { 'User-Agent': ua } }), env, {});
			assert.equal(res.status, 403, `${method} ${path} with UA=${ua}`);
			assert.equal(res.headers.get('access-control-allow-origin'), null);
			assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
			if (method === 'HEAD') assert.equal(await res.text(), '');
		}
	}
});

test('blocks Anthropic ASN AS399358 and official IPv4/IPv6/mapped CIDRs', async () => {
	const env = makeEnv();
	for (const asn of [399358, '399358']) {
		const res = await gateway.fetch(makeRequest('/', { headers: { 'User-Agent': 'Mozilla/5.0' }, cf: { asn } }), env, {});
		assert.equal(res.status, 403, `ASN=${asn}`);
	}
	const blockedIps = [
		'160.79.104.0',
		'160.79.111.255',
		'153.61.208.195',
		'153.61.223.255',
		'153.61.224.1',
		'216.73.216.1',
		'216.73.219.254',
		'34.162.230.222',
		'136.83.20.215',
		'2607:6bc0::1',
		'2607:6bc0:0:ffff::beef',
		'[2607:6bc0::1]',
		'::ffff:160.79.104.5',
		'::ffff:a04f:6805',
	];
	for (const ip of blockedIps) {
		const res = await gateway.fetch(makeRequest('/robots.txt', { headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'Mozilla/5.0' } }), env, {});
		assert.equal(res.status, 403, `IP=${ip}`);
	}
});

test('allows non-Anthropic clients including adjacent boundary IPs and local SDK UAs', async () => {
	const env = makeEnv();
	const allowedIps = ['160.79.103.255', '160.79.112.0', '153.61.207.255', '153.61.228.0', '216.73.215.255', '216.73.220.0', '34.162.230.221', '2607:6bc1::1', '8.8.8.8'];
	for (const ip of allowedIps) {
		const res = await gateway.fetch(makeRequest('/robots.txt', { headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'Anthropic/JS 0.30.0' }, cf: { asn: 13335 } }), env, {});
		assert.equal(res.status, 200, `boundary IP=${ip}`);
		const text = await res.text();
		assert.match(text, /User-agent: ClaudeBot/);
		assert.match(text, /User-agent: Claude-SearchBot/);
		assert.match(text, /User-agent: Claude-User/);
	}
});

test('multi-platform adapters enforce ASN, EdgeOne clientIp, untrusted CF header isolation, and pre-413 blocking', async () => {
	const remoteEnv = {
		ADMIN_PASSWORD: 'test-password',
		MODELBRIDGE_STATE_URL: 'https://state.example.test',
		MODELBRIDGE_STATE_TOKEN: 'state-token',
	};
	const cfHandler = createCloudflareHandler({
		stateFactory: () => ({ request: async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }) }),
	});
	// 1. cloudflare-remote preserves cf.asn across new Request(request, { signal })
	const cfAsnReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0' }, cf: { asn: 399358 } });
	const cfAsnRes = await cfHandler.fetch(cfAsnReq, remoteEnv, {});
	assert.equal(cfAsnRes.status, 403);
	assert.equal(cfAsnRes.headers.get('access-control-allow-origin'), null);

	// 2. Oversized Content-Length from Anthropic gets un-CORSed 403, not CORS-enabled 413
	const cfHugeReq = makeRequest('/v1/chat/completions', {
		method: 'POST',
		headers: { 'User-Agent': 'ClaudeBot/1.0', 'Content-Length': '999999999' },
		cf: { asn: 13335 },
	});
	const cfHugeRes = await cfHandler.fetch(cfHugeReq, remoteEnv, {});
	assert.equal(cfHugeRes.status, 403);
	assert.equal(cfHugeRes.headers.get('access-control-allow-origin'), null);

	// 3. EdgeOne blocks based on runtime request.eo.clientIp and request.eo.geo.asn
	const eoHandler = createEdgeOneHandler({
		stateFactory: () => ({ request: async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }) }),
	});
	const eoIpReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0' } });
	Object.defineProperty(eoIpReq, 'eo', { value: { clientIp: '160.79.104.5' }, configurable: true });
	const eoIpRes = await eoHandler({ request: eoIpReq, env: remoteEnv });
	assert.equal(eoIpRes.status, 403);
	assert.equal(eoIpRes.headers.get('access-control-allow-origin'), null);

	const eoAsnReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0' } });
	Object.defineProperty(eoAsnReq, 'eo', { value: { clientIp: '8.8.8.8', geo: { asn: 399358 } }, configurable: true });
	const eoAsnRes = await eoHandler({ request: eoAsnReq, env: remoteEnv });
	assert.equal(eoAsnRes.status, 403);

	// 4. EdgeOne never trusts spoofed CF-Connecting-IP headers
	const eoSpoofReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': '160.79.104.5' } });
	Object.defineProperty(eoSpoofReq, 'eo', { value: { clientIp: '8.8.8.8' }, configurable: true });
	const eoSpoofRes = await eoHandler({ request: eoSpoofReq, env: remoteEnv });
	assert.equal(eoSpoofRes.status, 200);

	// 5. EdgeOne without runtime eo metadata falls back to unverified bucket (does not trust CF-Connecting-IP)
	const eoNoMetaReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': '160.79.104.5' } });
	const eoNoMetaRes = await eoHandler({ request: eoNoMetaReq, env: remoteEnv });
	assert.equal(eoNoMetaRes.status, 200);

	// 6. Bracketed IPv6, IPv4:port, [IPv6]:port, whitespace, and IPv4-mapped IPv6 work on EdgeOne & Cloudflare adapters
	for (const ip of [' [2607:6bc0::1] ', '[2607:6bc0::1]:443', '160.79.104.5:12345', '::ffff:160.79.104.5', '::ffff:a04f:6805']) {
		const eoVariantReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0' } });
		Object.defineProperty(eoVariantReq, 'eo', { value: { clientIp: ip }, configurable: true });
		const eoVariantRes = await eoHandler({ request: eoVariantReq, env: remoteEnv });
		assert.equal(eoVariantRes.status, 403, `EdgeOne variant IP=${ip}`);

		const cfVariantReq = makeRequest('/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': ip }, cf: { asn: 13335 } });
		const cfVariantRes = await cfHandler.fetch(cfVariantReq, remoteEnv, {});
		assert.equal(cfVariantRes.status, 403, `CF variant IP=${ip}`);
	}
});
