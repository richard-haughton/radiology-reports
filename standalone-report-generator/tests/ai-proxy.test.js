// Runs functions/index.js with Firebase and the AI providers stubbed.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');

const admin = {
  initializeApp() {},
  auth: () => ({ verifyIdToken: async () => ({ uid: 'u1' }) }),
  firestore: Object.assign(() => {
    const ref = { collection: () => ref, doc: () => ref, set: async () => {}, get: async () => ({ exists: false }) };
    return ref;
  }, { FieldValue: { serverTimestamp: () => 0 } })
};
const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === 'firebase-admin') return admin;
  if (name === 'firebase-functions/v2/https') return { onRequest: (options, handler) => handler };
  return load.call(this, name, ...rest);
};
const { aiProxy } = require(path.join(__dirname, '../functions/index.js'));
Module._load = load;

async function call(provider, reply) {
  const realFetch = global.fetch;
  const realError = console.error;
  const result = {};
  global.fetch = async (url, init) => {
    result.sent = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => reply };
  };
  console.error = () => {};
  const res = {
    status(code) { result.status = code; return res; },
    json(body) { result.body = body; return res; }
  };
  try {
    await aiProxy({
      method: 'POST',
      headers: { authorization: 'Bearer t' },
      body: { provider, model: provider === 'anthropic' ? 'claude-sonnet-5-5' : 'gpt-5.5', providerApiKey: 'test', prompt: { system: 's', user: 'u' } }
    }, res);
  } finally {
    global.fetch = realFetch;
    console.error = realError;
  }
  return result;
}

const thinking = { type: 'thinking', thinking: '', signature: 'x' };

test('a finished Claude reply is returned without its thinking', async () => {
  const r = await call('anthropic', { stop_reason: 'end_turn', content: [thinking, { type: 'text', text: '{"a":1}' }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.content, '{"a":1}');
});

test('Claude gets room to think and still write a full report', async () => {
  const r = await call('anthropic', { stop_reason: 'end_turn', content: [{ type: 'text', text: 'x' }] });
  assert.ok(r.sent.max_tokens >= 16000);
});

test('Claude running out of tokens is an error, not an empty or partial report', async () => {
  for (const content of [[thinking], [thinking, { type: 'text', text: '{"sections":{"Fin' }]]) {
    const r = await call('anthropic', { stop_reason: 'max_tokens', content });
    assert.equal(r.status, 500);
    assert.match(r.body.error.message, /ran out of room/);
  }
});

test('a declined or empty Claude reply is an error', async () => {
  const refused = await call('anthropic', { stop_reason: 'refusal', content: [] });
  assert.equal(refused.status, 500);
  assert.match(refused.body.error.message, /declined/);
  const empty = await call('anthropic', { stop_reason: 'end_turn', content: [] });
  assert.equal(empty.status, 500);
  assert.match(empty.body.error.message, /empty/);
});

test('cut-off, declined and empty OpenAI replies are errors', async () => {
  const reply = (finish_reason, message) => ({ choices: [{ finish_reason, message }] });
  assert.equal((await call('openai', reply('stop', { content: 'ok' }))).body.content, 'ok');
  assert.match((await call('openai', reply('length', { content: '' }))).body.error.message, /ran out of room/);
  assert.match((await call('openai', reply('content_filter', { content: '' }))).body.error.message, /declined/);
  assert.match((await call('openai', reply('stop', { content: null, refusal: 'no' }))).body.error.message, /declined/);
  assert.match((await call('openai', reply('stop', { content: '' }))).body.error.message, /empty/);
});
