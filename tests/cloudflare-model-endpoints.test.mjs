import assert from 'node:assert/strict';
import test from 'node:test';
import _worker, { createGateway } from '../_worker.js';

const TINY_PNG_BYTES = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const TINY_PNG_B64 = Buffer.from(TINY_PNG_BYTES).toString('base64');
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_B64}`;
const TINY_AUDIO_BYTES = Uint8Array.from([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);
const TINY_AUDIO_B64 = Buffer.from(TINY_AUDIO_BYTES).toString('base64');

function createHarness({ accounts, customModelMap = {}, maxRequestBytes, responder }) {
  const calls = [];
  const defaultAccounts = accounts || [
    { id: 'cf-1', provider: 'cloudflare', accountId: 'cf-acc-1', apiToken: 'cf-secret-token-1', status: 'active' },
  ];
  const config = {
    accounts: defaultAccounts,
    apiKeys: [{ id: 'k1', key: 'gw-client-key' }],
    customModelMap: {
      'gpt-oss-120b': '@cf/openai/gpt-oss-120b',
      'gpt-oss-20b': '@cf/openai/gpt-oss-20b',
      'flux-1-schnell': '@cf/black-forest-labs/flux-1-schnell',
      'flux-2-dev': '@cf/black-forest-labs/flux-2-dev',
      'flux-2-klein-4b': '@cf/black-forest-labs/flux-2-klein-4b',
      'flux-2-klein-9b': '@cf/black-forest-labs/flux-2-klein-9b',
      'lucid-origin': '@cf/leonardo/lucid-origin',
      'phoenix-1.0': '@cf/leonardo/phoenix-1.0',
      'aura-1': '@cf/deepgram/aura-1',
      'aura-2-en': '@cf/deepgram/aura-2-en',
      'aura-2-es': '@cf/deepgram/aura-2-es',
      whisper: '@cf/openai/whisper',
      'whisper-large-v3-turbo': '@cf/openai/whisper-large-v3-turbo',
      'nova-3': '@cf/deepgram/nova-3',
      flux: '@cf/deepgram/flux',
      'bge-reranker-base': '@cf/baai/bge-reranker-base',
      'm2m100-1.2b': '@cf/meta/m2m100-1.2b',
      'indictrans2-en-indic-1B': '@cf/ai4bharat/indictrans2-en-indic-1B',
      'distilbert-sst-2-int8': '@cf/huggingface/distilbert-sst-2-int8',
      'resnet-50': '@cf/microsoft/resnet-50',
      'smart-turn-v2': '@cf/pipecat-ai/smart-turn-v2',
      clairic: '@cf/cloudflare/clairic',
      clef: '@cf/cloudflare/clef',
      'clef-flash': '@cf/cloudflare/clef-flash',
      'clef-omni': '@cf/cloudflare/clef-omni',
      'moondream3.1-9B-A2B': '@cf/moondream/moondream3.1-9B-A2B',
      'qwen3.8-27b': '@cf/qwen/qwen3.8-27b',
      ...customModelMap,
    },
  };

  const mockFetch = async (url, init = {}) => {
    const reqHeaders = new Headers(init.headers || {});
    let rawBody = init.body;
    let parsedJson = null;
    let bodyBytes = null;
    if (typeof rawBody === 'string') {
      try { parsedJson = JSON.parse(rawBody); } catch (_) {}
    } else if (rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody)) {
      bodyBytes = rawBody instanceof ArrayBuffer ? new Uint8Array(rawBody) : new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    }
    const call = {
      url: String(url),
      method: init.method || 'POST',
      redirect: init.redirect,
      headers: Object.fromEntries(reqHeaders.entries()),
      rawBody,
      body: parsedJson,
      bodyBytes,
    };
    calls.push(call);
    return responder(call, calls.length);
  };

  const gateway = createGateway({
    state: {
      request: async () => Response.json(config),
    },
    fetch: mockFetch,
    ...(maxRequestBytes !== undefined ? { maxRequestBytes } : {}),
  });

  const env = { ADMIN_PASSWORD: 'test-admin-password' };

  const callGateway = (path, { method = 'POST', headers = {}, body, raw = false } = {}) => {
    const h = new Headers({ authorization: 'Bearer gw-client-key', ...headers });
    let requestBody = body;
    if (!raw && body !== undefined && typeof body !== 'string' && !(body instanceof FormData) && !(body instanceof Uint8Array) && !(body instanceof ReadableStream)) {
      if (!h.has('content-type')) h.set('content-type', 'application/json');
      requestBody = JSON.stringify(body);
    }
    return gateway.fetch(new Request(`https://gateway.invalid${path}`, {
      method,
      headers: h,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      ...(requestBody instanceof ReadableStream ? { duplex: 'half' } : {}),
    }), env, {});
  };

  return { calls, callGateway };
}

test('/v1/responses supports Cloudflare gpt-oss-120b/20b non-streaming and rejects CF streaming or non-GPT-OSS models', async () => {
  const { calls, callGateway } = createHarness({
    accounts: [
      { id: 'cf-1', provider: 'cloudflare', accountId: 'cf-acc', apiToken: 'cf-tok', status: 'active' },
      { id: 'oai-1', provider: 'openai', apiToken: 'oai-tok', baseUrl: 'https://api.openai.com/v1', models: ['gpt-5'], status: 'active' },
    ],
    responder: async (call) => {
      if (call.url.includes('stream')) return Response.json({ ok: true });
      if (call.body?.stream && call.url.includes('api.openai.com')) {
        return new Response('data: {"type":"response.output_text.delta","delta":"Hi"}\n\ndata: [DONE]\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return Response.json({
        id: 'resp_1',
        object: 'response',
        model: call.body.model,
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses OK' }] }],
      });
    },
  });

  const okCf = await callGateway('/v1/responses', { body: { model: 'gpt-oss-120b', input: 'Hello' } });
  assert.equal(okCf.status, 200);
  const okCfJson = await okCf.json();
  assert.equal(okCfJson.object, 'response');
  assert.equal(okCfJson.model, 'gpt-oss-120b');
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/cf-acc/ai/v1/responses');
  assert.equal(calls[0].body.model, '@cf/openai/gpt-oss-120b');
  assert.equal(calls[0].body.stream, false);

  const badStream = await callGateway('/v1/responses', { body: { model: 'gpt-oss-20b', input: 'Hello', stream: true } });
  assert.equal(badStream.status, 400);
  const badModel = await callGateway('/v1/responses', { body: { model: 'qwen3.8-27b', input: 'Hello' } });
  assert.equal(badModel.status, 400);
  assert.equal(calls.length, 1);

  const okOpenAI = await callGateway('/v1/responses', { body: { model: 'openai:gpt-5', input: 'Stream me', stream: true } });
  assert.equal(okOpenAI.status, 200);
  assert.match(okOpenAI.headers.get('content-type'), /text\/event-stream/);
  assert.match(await okOpenAI.text(), /response\.output_text\.delta/);
});

test('Responses validates flat tool constraints and stream type before sending, and rejects unusable success envelopes', async () => {
  const { calls, callGateway } = createHarness({ responder: async () => Response.json({ result: null }) });
  for (const fields of [{ stream: 'true' }, { input: 42 }, { tools: [{ type: 'function', name: 'lookup', strict: true }] }]) {
    const denied = await callGateway('/v1/responses', { body: { model: 'gpt-oss-20b', input: 'hello', ...fields } });
    assert.equal(denied.status, 400);
  }
  assert.equal(calls.length, 0);
  const result = await callGateway('/v1/responses', { body: { model: 'gpt-oss-20b', input: 'hello' } });
  assert.equal(result.status, 502);
  assert.equal(calls.length, 1);
});

test('Responses SSE preserves the requested alias and terminates on a redacted response.failed event', async () => {
  const { calls, callGateway } = createHarness({
    accounts: [{ provider: 'openai', id: 'one', apiToken: 'test-response-token', baseUrl: 'https://upstream.example/v1/responses', status: 'active' }],
    customModelMap: { writing: 'openai:example' },
    responder: async () => {
      const events = [
        { type: 'response.created', response: { object: 'response', model: 'example', output: [] } },
        { type: 'response.output_text.delta', delta: 'first paragraph' },
        { type: 'response.failed', response: { model: 'example', status: 'failed', error: { message: 'failure with test-response-token' } } },
        { type: 'response.output_text.delta', delta: 'after failure' },
      ];
      return new Response(events.map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    },
  });
  const result = await callGateway('/v1/responses', { body: { model: 'writing', input: 'hello', stream: true } });
  assert.equal(result.status, 200);
  const frames = (await result.text()).trim().split('\n\n');
  const events = frames.map(frame => JSON.parse(frame.split('\ndata: ')[1]));
  assert.equal(events.length, 3);
  assert.equal(events[0].response.model, 'writing');
  assert.equal(events[1].delta, 'first paragraph');
  assert.equal(events[2].type, 'response.failed');
  assert.equal(events[2].response.error.message, 'failure with [redacted]');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://upstream.example/v1/responses');
});

test('/v1/images/generations and /v1/images/edits support flux-1-schnell, lucid-origin, phoenix-1.0 (binary JPEG) and flux-2-* (multipart)', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.url.endsWith('/@cf/leonardo/phoenix-1.0')) {
        return new Response(TINY_PNG_BYTES, { headers: { 'Content-Type': 'image/jpeg' } });
      }
      return Response.json({ success: true, result: { image: TINY_PNG_B64 } });
    },
  });

  // 1. flux-1-schnell JSON + pre-flight constraint checks
  const flux1 = await callGateway('/v1/images/generations', {
    body: { model: 'flux-1-schnell', prompt: 'neon fox', steps: 4 },
  });
  assert.equal(flux1.status, 200);
  assert.equal((await flux1.json()).data[0].b64_json, TINY_PNG_B64);
  assert.deepEqual(calls[0].body, { prompt: 'neon fox', steps: 4 });

  assert.equal((await callGateway('/v1/images/generations', { body: { model: 'flux-1-schnell', prompt: 'x', size: '512x512' } })).status, 400);
  assert.equal((await callGateway('/v1/images/generations', { body: { model: 'flux-1-schnell', prompt: 'x', steps: 9 } })).status, 400);
  assert.equal((await callGateway('/v1/images/generations', { body: { model: 'flux-1-schnell', prompt: 'x', n: 2 } })).status, 400);
  assert.equal((await callGateway('/v1/images/generations', { body: { model: 'flux-1-schnell', prompt: 'x', response_format: 'url' } })).status, 400);
  assert.equal((await callGateway('/v1/images/edits', { body: { model: 'flux-1-schnell', prompt: 'x', image: TINY_PNG_B64 } })).status, 400);
  assert.equal(calls.length, 1);

  // 2. lucid-origin JSON
  const lucid = await callGateway('/v1/images/generations', {
    body: { model: 'lucid-origin', prompt: 'mountains', size: '1024x768', guidance: 5, steps: 20, seed: 42 },
  });
  assert.equal(lucid.status, 200);
  assert.deepEqual(calls[1].body, { prompt: 'mountains', width: 1024, height: 768, guidance: 5, steps: 20, seed: 42 });
  assert.equal((await callGateway('/v1/images/generations', { body: { model: 'lucid-origin', prompt: 'x', negative_prompt: 'blurry' } })).status, 400);

  // 3. phoenix-1.0 binary JPEG -> b64_json AND binary response_format
  const phoenixJson = await callGateway('/v1/images/generations', {
    body: { model: 'phoenix-1.0', prompt: 'sunset', steps: 25, negative_prompt: 'lowres' },
  });
  assert.equal(phoenixJson.status, 200);
  assert.equal((await phoenixJson.json()).data[0].b64_json, TINY_PNG_B64);
  assert.equal(calls[2].body.num_steps, 25);
  assert.equal(calls[2].body.negative_prompt, 'lowres');

  const phoenixBin = await callGateway('/v1/images/generations', {
    body: { model: 'phoenix-1.0', prompt: 'sunset', response_format: 'binary' },
  });
  assert.equal(phoenixBin.status, 200);
  assert.equal(phoenixBin.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await phoenixBin.arrayBuffer()), TINY_PNG_BYTES);

  // 4. flux-2-dev multipart FormData upstream + /v1/images/edits upload + mask rejection
  const editForm = new FormData();
  editForm.append('model', 'flux-2-klein-4b');
  editForm.append('prompt', 'add sunglasses');
  editForm.append('size', '512x512');
  editForm.append('steps', '12');
  editForm.append('image', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'cat.png');

  const flux2Edit = await callGateway('/v1/images/edits', { body: editForm, raw: true });
  assert.equal(flux2Edit.status, 200);
  assert.equal((await flux2Edit.json()).data[0].b64_json, TINY_PNG_B64);
  const upstreamCall = calls[4];
  assert.match(upstreamCall.headers['content-type'], /^multipart\/form-data;/);
  const parsedUpstreamForm = await new Response(upstreamCall.bodyBytes, { headers: { 'Content-Type': upstreamCall.headers['content-type'] } }).formData();
  assert.equal(parsedUpstreamForm.get('prompt'), 'add sunglasses');
  assert.equal(parsedUpstreamForm.get('width'), '512');
  assert.equal(parsedUpstreamForm.get('steps'), '12');
  assert.ok(parsedUpstreamForm.get('input_image_0') instanceof Blob);

  const flux2MissingImgEdit = await callGateway('/v1/images/edits', { body: { model: 'flux-2-dev', prompt: 'edit nothing' } });
  assert.equal(flux2MissingImgEdit.status, 400);

  const maskForm = new FormData();
  maskForm.append('model', 'flux-2-klein-9b');
  maskForm.append('prompt', 'masked edit');
  maskForm.append('image', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'a.png');
  maskForm.append('mask', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'm.png');
  assert.equal((await callGateway('/v1/images/edits', { body: maskForm, raw: true })).status, 400);
});

test('/v1/audio/speech maps voices, speakers, and formats for aura-1, aura-2-en, aura-2-es', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.url.endsWith('/@cf/deepgram/aura-2-es')) {
        return Response.json({ success: true, result: { audio: TINY_AUDIO_B64 } });
      }
      return new Response(TINY_AUDIO_BYTES, { headers: { 'Content-Type': 'audio/wav' } });
    },
  });

  const r1 = await callGateway('/v1/audio/speech', {
    body: { model: 'aura-1', input: 'Hello world', voice: 'alloy', response_format: 'wav' },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(calls[0].body, { text: 'Hello world', speaker: 'luna', encoding: 'linear16', container: 'wav' });

  const r2 = await callGateway('/v1/audio/speech', {
    body: { model: 'aura-2-es', input: 'Hola mundo', speaker: 'celeste', response_format: 'mp3' },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await r2.arrayBuffer()), TINY_AUDIO_BYTES);

  assert.equal((await callGateway('/v1/audio/speech', { body: { model: 'aura-2-es', input: 'Hola', speaker: 'luna' } })).status, 400);
  assert.equal((await callGateway('/v1/audio/speech', { body: { model: 'aura-2-en', input: 'Hi', speed: 1.5 } })).status, 400);
  assert.equal(calls.length, 2);
});

test('/v1/audio/transcriptions, /v1/audio/translations, and WebSocket /v1/audio/realtime handle whisper, turbo, nova-3, and flux', async () => {
  const mockWs = { accept() {}, send() {}, close() {} };
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.headers.upgrade === 'websocket') {
        return { status: 101, ok: false, webSocket: mockWs, headers: new Headers({ Upgrade: 'websocket' }) };
      }
      if (call.url.includes('/@cf/deepgram/nova-3')) {
        return Response.json({
          success: true,
          result: { results: { channels: [{ alternatives: [{ transcript: 'Deepgram transcript', words: [{ word: 'Deepgram', start: 0, end: 0.5 }] }] }] } },
        });
      }
      return Response.json({
        success: true,
        result: {
          text: 'Whisper text',
          vtt: 'WEBVTT\n\n00:00.000 --> 00:01.200\nWhisper text\n',
          word_count: 2,
          words: [{ word: 'Whisper', start: 0, end: 0.4 }],
        },
      });
    },
  });

  // 1. whisper multipart -> uint8[] + srt output
  const wForm = new FormData();
  wForm.append('model', 'whisper');
  wForm.append('file', new Blob([TINY_AUDIO_BYTES], { type: 'audio/wav' }), 'clip.wav');
  wForm.append('response_format', 'srt');
  const wRes = await callGateway('/v1/audio/transcriptions', { body: wForm, raw: true });
  assert.equal(wRes.status, 200);
  assert.equal(await wRes.text(), '1\n00:00:00,000 --> 00:00:01,200\nWhisper text\n');
  assert.deepEqual(calls[0].body.audio, Array.from(TINY_AUDIO_BYTES));

  assert.equal((await callGateway('/v1/audio/translations', { body: { model: 'whisper', audio: TINY_AUDIO_B64 } })).status, 400);
  assert.equal((await callGateway('/v1/audio/transcriptions', { body: { model: 'whisper', audio: TINY_AUDIO_B64, language: 'en' } })).status, 400);

  // 2. whisper-large-v3-turbo /v1/audio/translations
  const tRes = await callGateway('/v1/audio/translations', {
    body: { model: 'whisper-large-v3-turbo', audio: TINY_AUDIO_B64, language: 'es', prompt: 'tech', response_format: 'verbose_json' },
  });
  assert.equal(tRes.status, 200);
  const tJson = await tRes.json();
  assert.equal(tJson.task, 'translate');
  assert.equal(tJson.text, 'Whisper text');
  assert.equal(calls[1].body.task, 'translate');
  assert.equal(calls[1].body.language, 'es');
  assert.equal(calls[1].body.initial_prompt, 'tech');

  // 3. nova-3 raw audio + query params; reject vtt & translations
  const nRes = await callGateway('/v1/audio/transcriptions?model=nova-3&punctuate=true&language=en', {
    headers: { 'content-type': 'audio/wav' },
    body: TINY_AUDIO_BYTES,
    raw: true,
  });
  assert.equal(nRes.status, 200);
  assert.equal((await nRes.json()).text, 'Deepgram transcript');
  assert.match(calls[2].url, /\/@cf\/deepgram\/nova-3\?punctuate=true&language=en$/);
  assert.equal(calls[2].headers['content-type'], 'audio/wav');
  assert.deepEqual(calls[2].bodyBytes, TINY_AUDIO_BYTES);

  assert.equal((await callGateway('/v1/audio/translations', { body: { model: 'nova-3', audio: TINY_AUDIO_B64 } })).status, 400);
  assert.equal((await callGateway('/v1/audio/transcriptions', { body: { model: 'nova-3', audio: TINY_AUDIO_B64, response_format: 'vtt' } })).status, 400);

  // 4. flux HTTP POST rejected; WebSocket upgrade on /v1/audio/realtime preserved with status 101 & webSocket
  assert.equal((await callGateway('/v1/audio/transcriptions', { body: { model: 'flux', audio: TINY_AUDIO_B64 } })).status, 400);
  const wsRes = await callGateway('/v1/audio/realtime?model=flux&sample_rate=16000', {
    method: 'GET',
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' },
  });
  assert.equal(wsRes.status, 101);
  assert.equal(wsRes.webSocket, mockWs);
  assert.equal(calls[3].redirect, 'manual');
  assert.match(calls[3].url, /\/@cf\/deepgram\/flux\?sample_rate=16000&encoding=linear16$/);
});

test('/v1/rerank, /v1/translations, /v1/classifications, and /v1/audio/turn-detection enforce model schemas', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.url.includes('/bge-reranker-base')) {
        return Response.json({ success: true, result: { response: [{ id: 1, score: 0.92 }, { id: 0, score: 0.14 }] } });
      }
      if (call.url.includes('/m2m100-1.2b')) {
        return Response.json({ success: true, result: { translated_text: 'Bonjour' } });
      }
      if (call.url.includes('/indictrans2-en-indic-1B')) {
        return Response.json({ success: true, result: { translations: ['नमस्ते', 'दुनिया'] } });
      }
      if (call.url.includes('/distilbert-sst-2-int8')) {
        return Response.json({ success: true, result: [{ label: 'POSITIVE', score: 0.99 }] });
      }
      if (call.url.includes('/resnet-50')) {
        return Response.json({ success: true, result: [{ label: 'tabby', score: 0.88 }] });
      }
      if (call.url.includes('/smart-turn-v2')) {
        return Response.json({ success: true, result: { is_complete: true, probability: 0.94 } });
      }
      return Response.json({ success: false }, { status: 500 });
    },
  });

  // Rerank
  const rerank = await callGateway('/v1/rerank', {
    body: { model: 'bge-reranker-base', query: 'cat', documents: ['car', 'kitten'], top_n: 2, return_documents: true },
  });
  assert.equal(rerank.status, 200);
  const rerankJson = await rerank.json();
  assert.equal(rerankJson.results[0].index, 1);
  assert.equal(rerankJson.results[0].document.text, 'kitten');
  assert.deepEqual(calls[0].body, { query: 'cat', contexts: [{ text: 'car' }, { text: 'kitten' }], top_k: 2 });

  // m2m100-1.2b
  const m2m = await callGateway('/v1/translations', {
    body: { model: 'm2m100-1.2b', text: 'Hello', source_lang: 'english', target_lang: 'french' },
  });
  assert.equal(m2m.status, 200);
  assert.equal((await m2m.json()).translated_text, 'Bonjour');
  assert.equal((await callGateway('/v1/translations', { body: { model: 'm2m100-1.2b', text: ['a', 'b'], target_lang: 'french' } })).status, 400);

  // indictrans2-en-indic-1B
  const indic = await callGateway('/v1/translations', {
    body: { model: 'indictrans2-en-indic-1B', text: ['Hello', 'World'], target_language: 'hin_Deva' },
  });
  assert.equal(indic.status, 200);
  assert.deepEqual((await indic.json()).translations, ['नमस्ते', 'दुनिया']);
  assert.equal((await callGateway('/v1/translations', { body: { model: 'indictrans2-en-indic-1B', text: 'Hello', target_language: 'fr' } })).status, 400);
  assert.equal((await callGateway('/v1/translations', { body: { model: 'indictrans2-en-indic-1B', text: 'Bonjour', source_lang: 'fr', target_language: 'hin_Deva' } })).status, 400);

  // distilbert & resnet-50
  const sst = await callGateway('/v1/classifications', { body: { model: 'distilbert-sst-2-int8', text: 'Great pizza!' } });
  assert.equal(sst.status, 200);
  assert.equal((await sst.json()).predictions[0].label, 'POSITIVE');

  const imgForm = new FormData();
  imgForm.append('model', 'resnet-50');
  imgForm.append('image', new Blob([TINY_PNG_BYTES], { type: 'image/png' }), 'cat.png');
  const resnet = await callGateway('/v1/classifications', { body: imgForm, raw: true });
  assert.equal(resnet.status, 200);
  assert.equal((await resnet.json()).predictions[0].label, 'tabby');
  assert.deepEqual(calls[4].body.image, Array.from(TINY_PNG_BYTES));

  // smart-turn-v2
  const turn = await callGateway('/v1/audio/turn-detection', {
    body: { model: 'smart-turn-v2', audio: TINY_AUDIO_B64, dtype: 'uint8' },
  });
  assert.equal(turn.status, 200);
  const turnJson = await turn.json();
  assert.equal(turnJson.is_complete, true);
  assert.equal(turnJson.probability, 0.94);
  assert.equal((await callGateway('/v1/audio/turn-detection', { body: { model: 'smart-turn-v2', audio: TINY_AUDIO_B64, dtype: 'int16' } })).status, 400);
});

test('System One (clairic, clef, clef-flash, clef-omni) works on /v1/extractions, /v1/decisions, and /v1/chat/completions', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => Response.json({
      success: true,
      result: {
        model: call.body.model,
        answers: call.url.includes('clairic')
          ? { invoice_number: { type: 'text', value: 'INV-1' } }
          : { urgent: { type: 'noul', noul: 0.91 } },
        usage: { input_tokens: 12, output_tokens: 3 },
      },
    }),
  });

  const ext = await callGateway('/v1/extractions', {
    body: {
      model: 'clairic',
      state: 'Invoice INV-1',
      images: [TINY_PNG_DATA_URI],
      fields: { invoice_number: { type: 'text' } },
    },
  });
  assert.equal(ext.status, 200);
  assert.equal((await ext.json()).answers.invoice_number.value, 'INV-1');
  assert.equal(calls[0].body.model, 'clairic');

  // Remote image URL & invalid mode rejected pre-flight
  assert.equal((await callGateway('/v1/extractions', {
    body: { model: 'clairic', state: 'x', images: ['https://example.com/a.png'], fields: { f: { type: 'text' } } },
  })).status, 400);
  assert.equal((await callGateway('/v1/decisions', {
    body: { model: 'clairic', state: 'x', fields: { f: { type: 'text' } } },
  })).status, 400);

  // clef audio rejected on clef, accepted on clef-omni
  const questions = { urgent: { type: 'noul', instructions: 'Is this urgent?' } };
  assert.equal((await callGateway('/v1/decisions', {
    body: { model: 'clef', state: 'down', questions, audio: [`data:audio/wav;base64,${TINY_AUDIO_B64}`] },
  })).status, 400);

  const omni = await callGateway('/v1/decisions', {
    body: { model: 'clef-omni', state: { event: 'alert' }, questions, audio: [`data:audio/wav;base64,${TINY_AUDIO_B64}`] },
  });
  assert.equal(omni.status, 200);
  assert.equal((await omni.json()).answers.urgent.noul, 0.91);
  assert.equal(calls[1].body.model, 'clef-omni');

  // Chat completion adapter for clef & clairic
  const chatClef = await callGateway('/v1/chat/completions', {
    body: {
      model: 'clef-flash',
      messages: [{ role: 'user', content: JSON.stringify({ state: 'Server down', questions }) }],
    },
  });
  assert.equal(chatClef.status, 200);
  assert.equal(JSON.parse((await chatClef.json()).choices[0].message.content).urgent.noul, 0.91);

  assert.equal((await callGateway('/v1/chat/completions', {
    body: { model: 'clairic', messages: [{ role: 'user', content: 'extract something without fields' }] },
  })).status, 400);
});

test('moondream3.1-9B-A2B works across /v1/vision, /v1/chat/completions (stream & JSON), /v1/messages, Gemini, and /v1/ai/run', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.body?.stream) {
        return new Response([
          'data: {"type":"reasoning","chunk":"Checking image."}\n\n',
          'data: {"chunk":"A green pixel."}\n\n',
          'data: {"completed":true,"metrics":{"input_tokens":10,"output_tokens":5}}\n\n',
          'data: [DONE]\n\n',
        ].join(''), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (call.body?.task === 'detect') {
        return Response.json({ success: true, result: { finish_reason: 'stop', objects: [{ x_min: 0.1, y_min: 0.1, x_max: 0.5, y_max: 0.5 }], metrics: { input_tokens: 10, output_tokens: 4 } } });
      }
      return Response.json({
        success: true,
        result: { finish_reason: 'stop', answer: 'It is blue.', reasoning: { text: 'Observed pixels.' }, metrics: { input_tokens: 8, output_tokens: 4 } },
      });
    },
  });

  // /v1/vision detect
  const detect = await callGateway('/v1/vision', {
    body: { task: 'detect', image: 'https://cdn.example.com/photo.jpg?v=1', target: 'cat', max_objects: 5 },
  });
  assert.equal(detect.status, 200);
  assert.equal((await detect.json()).objects.length, 1);

  // Reject private/http URL and stream on detect
  assert.equal((await callGateway('/v1/vision', { body: { task: 'detect', image: 'http://127.0.0.1/a.png', target: 'cat' } })).status, 400);
  assert.equal((await callGateway('/v1/vision', { body: { task: 'detect', image: TINY_PNG_DATA_URI, target: 'cat', stream: true } })).status, 400);

  // /v1/chat/completions non-streaming + streaming
  const chat = await callGateway('/v1/chat/completions', {
    body: {
      model: 'moondream3.1-9B-A2B',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'What color?' }, { type: 'image_url', image_url: { url: TINY_PNG_DATA_URI } }] }],
    },
  });
  assert.equal(chat.status, 200);
  const chatJson = await chat.json();
  assert.equal(chatJson.choices[0].message.content, 'It is blue.');
  assert.equal(chatJson.choices[0].message.reasoning_content, 'Observed pixels.');
  assert.equal(chatJson.usage.total_tokens, 12);

  const chatStream = await callGateway('/v1/chat/completions', {
    body: {
      model: 'moondream3.1-9B-A2B',
      stream: true,
      messages: [{ role: 'user', content: 'Describe?' }],
    },
  });
  assert.equal(chatStream.status, 200);
  const sseText = await chatStream.text();
  assert.match(sseText, /"reasoning_content":"Checking image\."/);
  assert.match(sseText, /"content":"A green pixel\."/);
  assert.match(sseText, /data: \[DONE\]/);

  // /v1/messages Anthropic vision -> Moondream
  const anthropic = await callGateway('/v1/messages', {
    headers: { 'x-api-key': 'gw-client-key', 'anthropic-version': '2023-06-01' },
    body: {
      model: 'moondream3.1-9B-A2B',
      max_tokens: 128,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: TINY_PNG_B64 } },
          { type: 'text', text: 'Color?' },
        ],
      }],
    },
  });
  assert.equal(anthropic.status, 200);
  const antJson = await anthropic.json();
  assert.equal(antJson.content[0].text, 'It is blue.');

  // Gemini generateContent -> Moondream
  const gemini = await callGateway('/v1beta/models/moondream3.1-9B-A2B:generateContent', {
    headers: { 'x-goog-api-key': 'gw-client-key' },
    body: {
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }, { text: 'Color?' }] }],
    },
  });
  assert.equal(gemini.status, 200);
  assert.equal((await gemini.json()).candidates[0].content.parts.at(-1).text, 'It is blue.');
  assert.equal(calls.length, 5);

  // /v1/ai/run dispatch check
  const aiRun = await callGateway('/v1/ai/run', {
    body: { model: 'moondream3.1-9B-A2B', task: 'query', image: TINY_PNG_DATA_URI, question: 'What?' },
  });
  assert.equal(aiRun.status, 200);
  assert.equal((await aiRun.json()).answer, 'It is blue.');
});

test('specialized chat adapters reject unsupported generation constraints and replay history before inference', async () => {
  const { calls, callGateway } = createHarness({ responder: async () => Response.json({}) });
  const messages = [{ role: 'user', content: 'Review the invoice' }];
  for (const body of [
    { model: 'moondream3.1-9B-A2B', messages, stop: ['end'] },
    { model: 'clairic', messages, fields: { total: { type: 'number' } }, temperature: 0.2 },
    { model: 'moondream3.1-9B-A2B', messages: [{ role: 'assistant', content: 'ok', gemini_parts: [{ text: 'ok', thoughtSignature: 'signed-history' }] }, ...messages] },
  ]) {
    assert.equal((await callGateway('/v1/chat/completions', { body })).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('Moondream rejects unsupported streaming flags and reports incomplete model output', async () => {
  const { calls, callGateway } = createHarness({
    responder: async call => call.body.stream
      ? new Response('data: {"chunk":"partial answer"}\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : Response.json({ success: true, result: { answer: null, caption: null } }),
  });
  const badInput = await callGateway('/v1/vision', {
    body: { task: 'detect', image: TINY_PNG_DATA_URI, target: 'cat', stream: 'true' },
  });
  assert.equal(badInput.status, 400);
  assert.equal(calls.length, 0);
  const body = { model: 'moondream3.1-9B-A2B', messages: [{ role: 'user', content: 'What color?' }] };
  assert.equal((await callGateway('/v1/chat/completions', { body })).status, 502);
  assert.equal((await callGateway('/v1/vision', { body: { question: 'What color?' } })).status, 502);
  const sse = await (await callGateway('/v1/chat/completions', { body: { ...body, stream: true } })).text();
  assert.match(sse, /partial answer/);
  assert.match(sse, /"error":/);
  assert.doesNotMatch(sse, /"finish_reason":"stop"/);
  assert.equal(calls.length, 3);
});

test('/v1/chat/completions pre-flight rejects non-chat Cloudflare task models and /v1/ai/run/@cf/... routes cleanly', async () => {
  const { calls, callGateway } = createHarness({
    responder: async (call) => {
      if (call.url.includes('/bge-reranker-base')) {
        return Response.json({ success: true, result: { response: [{ id: 0, score: 0.77 }] } });
      }
      return Response.json({ id: 'c', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] });
    },
  });

  for (const model of ['flux-1-schnell', 'aura-1', 'whisper', 'nova-3', 'flux', 'bge-reranker-base', 'm2m100-1.2b', 'distilbert-sst-2-int8', 'resnet-50', 'smart-turn-v2']) {
    const res = await callGateway('/v1/chat/completions', {
      body: { model, messages: [{ role: 'user', content: 'hi' }] },
    });
    assert.equal(res.status, 400, `expected 400 for ${model}`);
  }
  assert.equal(calls.length, 0);

  const aiRunPath = await callGateway('/v1/ai/run/@cf%2Fbaai%2Fbge-reranker-base', {
    body: { query: 'q', contexts: [{ text: 'doc' }] },
  });
  assert.equal(aiRunPath.status, 200);
  assert.equal((await aiRunPath.json()).results[0].relevance_score, 0.77);
});

test('Qwen embedding aliases agree across the model catalog, unified run and chat', async () => {
  const model = '@cf/qwen/qwen3-embedding-0.6b';
  const { calls, callGateway } = createHarness({
    customModelMap: { vectors: model },
    responder: async () => Response.json({ success: true, result: { data: [[1, 0]] } }),
  });
  const listing = await callGateway('/v1beta/models/vectors', { method: 'GET' });
  assert.deepEqual((await listing.json()).supportedGenerationMethods, ['embedContent', 'batchEmbedContents']);
  const chat = await callGateway('/v1/chat/completions', {
    body: { model: 'vectors', messages: [{ role: 'user', content: 'query' }] },
  });
  assert.equal(chat.status, 400);
  assert.match((await chat.json()).error.message, /\/v1\/embeddings/);
  assert.equal(calls.length, 0);
  const result = await callGateway('/v1/ai/run/vectors', { body: { input: 'query' } });
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).data[0].embedding, [1, 0]);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/ai/run/' + model));
  assert.deepEqual(calls[0].body, { text: ['query'] });
});

test('a multi-megabyte base64 audio upload below the wire limit reaches inference', async () => {
  const audio = Buffer.alloc(8 * 1024 * 1024).toString('base64');
  const { calls, callGateway } = createHarness({
    responder: async () => Response.json({ success: true, result: { text: 'ok' } }),
  });
  const result = await callGateway('/v1/audio/transcriptions', { body: { model: 'whisper-large-v3-turbo', audio } });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.audio, audio);
});

test('unified raw audio accepts only Cloudflare models while the dedicated endpoint preserves the upload MIME type', async () => {
  const { calls, callGateway } = createHarness({
    accounts: [{ id: 'oai', provider: 'openai', apiToken: 'test-audio-key', status: 'active' }],
    responder: async () => Response.json({ text: 'ok' }),
  });
  const upload = { headers: { 'content-type': 'audio/ogg' }, body: TINY_AUDIO_BYTES, raw: true };
  const denied = await callGateway('/v1/ai/run?model=openai:whisper-1', upload);
  assert.equal(denied.status, 400);
  assert.equal(calls.length, 0);
  const transcript = await callGateway('/v1/audio/transcriptions?model=openai:whisper-1', upload);
  assert.equal(transcript.status, 200);
  assert.deepEqual(await transcript.json(), { text: 'ok' });
  const form = await new Response(calls[0].bodyBytes, { headers: calls[0].headers }).formData();
  assert.equal(form.get('file').type, 'audio/ogg');
});

test('a realtime request requires a GET upgrade and an upstream socket', async () => {
  const { calls, callGateway } = createHarness({
    responder: async () => Response.json({ text: 'ordinary HTTP response' }),
  });
  assert.equal((await callGateway('/v1/audio/realtime', { method: 'GET' })).status, 426);
  const headers = { Upgrade: 'websocket' };
  assert.equal((await callGateway('/v1/audio/realtime', { method: 'POST', headers })).status, 405);
  assert.equal(calls.length, 0);
  const response = await callGateway('/v1/ai/run/flux?model=nova-3', { method: 'GET', headers });
  assert.equal(response.status, 502);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/deepgram\/flux\?/);
  assert.equal(calls[0].redirect, 'manual');
});

test('security invariants: 413 streamed byte budget on multipart/binary, 3-account bounded failover on 429, no retry on 500, and credential redaction', async () => {
  // 1. maxRequestBytes = 256 rejects large streamed multipart & raw binary bodies with 413 and 0 upstream calls
  const { calls: budgetCalls, callGateway: callLimited } = createHarness({
    maxRequestBytes: 256,
    responder: async () => Response.json({ ok: true }),
  });
  const bigAudio = new Uint8Array(512).fill(7);
  const streamedRes = await callLimited('/v1/audio/transcriptions?model=nova-3', {
    headers: { 'content-type': 'audio/wav' },
    body: new ReadableStream({
      start(c) {
        c.enqueue(bigAudio.slice(0, 200));
        c.enqueue(bigAudio.slice(200));
        c.close();
      },
    }),
    raw: true,
  });
  assert.equal(streamedRes.status, 413);
  assert.equal(budgetCalls.length, 0);

  // 2. Bounded 3-account failover out of 5 accounts on 429, plus credential redaction
  const fiveAccounts = Array.from({ length: 5 }, (_, i) => ({
    id: `cf-${i}`, provider: 'cloudflare', accountId: `acc-${i}`, apiToken: `secret-tok-${i}`, status: 'active',
  }));
  const { calls: retryCalls, callGateway: callFailover } = createHarness({
    accounts: fiveAccounts,
    responder: async (call) => Response.json({
      success: false,
      errors: [{ message: `Rate limited for token ${call.headers.authorization.replace('Bearer ', '')}` }],
    }, { status: 429 }),
  });
  const limited = await callFailover('/v1/rerank', {
    body: { model: 'bge-reranker-base', query: 'a', documents: ['b'] },
  });
  assert.equal(limited.status, 429);
  assert.equal(retryCalls.length, 3);
  const limitedErr = JSON.stringify(await limited.json());
  for (let i = 0; i < 5; i++) assert.equal(limitedErr.includes(`secret-tok-${i}`), false);

  // 3. NO retry on 500 or malformed 200 envelope
  const { calls: noRetryCalls, callGateway: callNoRetry } = createHarness({
    accounts: fiveAccounts,
    responder: async () => Response.json({ errors: [{ message: 'internal boom with secret-tok-0' }] }, { status: 500 }),
  });
  const err500 = await callNoRetry('/v1/translations', {
    body: { model: 'm2m100-1.2b', text: 'hi', target_lang: 'french' },
  });
  assert.equal(err500.status, 502);
  assert.equal(noRetryCalls.length, 1);

  const { calls: bad200Calls, callGateway: callBad200 } = createHarness({
    accounts: fiveAccounts,
    responder: async () => Response.json({ success: true, result: { unexpected: true } }),
  });
  const bad200 = await callBad200('/v1/translations', {
    body: { model: 'm2m100-1.2b', text: 'hi', target_lang: 'french' },
  });
  assert.equal(bad200.status, 502);
  assert.equal(bad200Calls.length, 1);
});
