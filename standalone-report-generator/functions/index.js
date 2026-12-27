const { onRequest } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

admin.initializeApp();

function badRequest(res, message) {
  res.status(400).json({ error: { message } });
}

function unauthorized(res, message) {
  res.status(401).json({ error: { message } });
}

function mapProviderError(provider, status, body) {
  if (body && body.error && typeof body.error.message === 'string') {
    return body.error.message;
  }
  return provider + ' request failed (' + status + ').';
}

// A reply with no usable text must be an error: returned as a success, it shows
// up in the app as a blank report.
function requireCompleteText(provider, text, outcome) {
  if (outcome === 'declined') {
    throw new Error(provider + ' declined this request. Try rewording the input or choosing another model.');
  }
  if (outcome === 'cut-off') {
    throw new Error(provider + ' ran out of room before finishing. Try again, shorten the input, or choose another model.');
  }
  if (!text.trim()) {
    throw new Error(provider + ' returned an empty response. Please try again.');
  }
  return text;
}

async function callOpenAi(model, prompt, apiKey) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + apiKey
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: String(prompt.system || '') },
        { role: 'user', content: String(prompt.user || '') }
      ]
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(mapProviderError('OpenAI', response.status, body));
  }

  const choice = (body && body.choices && body.choices[0]) || {};
  const message = choice.message || {};
  const outcome = message.refusal || choice.finish_reason === 'content_filter' ? 'declined'
    : choice.finish_reason === 'length' ? 'cut-off' : '';

  return requireCompleteText('OpenAI', String(message.content || ''), outcome);
}

// Current Claude models think before answering, and thinking counts toward
// max_tokens, so this must leave room for both the thinking and a full report.
const ANTHROPIC_MAX_TOKENS = 16000;

async function callAnthropic(model, prompt, apiKey) {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      system: String(prompt.system || ''),
      messages: [{ role: 'user', content: String(prompt.user || '') }]
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(mapProviderError('Anthropic', response.status, body));
  }

  const content = Array.isArray(body && body.content)
    ? body.content.map((part) => String((part && part.text) || '')).join('')
    : '';
  const stopReason = body && body.stop_reason;
  const outcome = stopReason === 'refusal' ? 'declined'
    : stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded' ? 'cut-off' : '';

  return requireCompleteText('Claude', content, outcome);
}

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';

function normalizeAnthropicModel(model) {
  const clean = String(model || '').trim();
  if (!clean) return DEFAULT_ANTHROPIC_MODEL;

  // Legacy ids that older clients may still send.
  const legacy = {
    'claude-3-5-sonnet-latest': 'claude-sonnet-5-5',
    'claude-3-5-haiku-latest': 'claude-haiku-5-5',
    'claude-3-opus-latest': 'claude-opus-5-5'
  };
  if (legacy[clean]) return legacy[clean];

  // Pass any other Claude model id through unchanged.
  return /^claude-[a-z0-9.-]+$/i.test(clean) ? clean : DEFAULT_ANTHROPIC_MODEL;
}

async function getVerifiedUser(req) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new Error('Missing Firebase auth token.');
  }

  const idToken = match[1].trim();
  if (!idToken) {
    throw new Error('Missing Firebase auth token.');
  }

  return admin.auth().verifyIdToken(idToken);
}

async function getStoredProviderApiKey(uid, provider) {
  const doc = await admin.firestore()
    .collection('users')
    .doc(uid)
    .collection('aiProviderKeys')
    .doc(provider)
    .get();

  if (!doc.exists) return '';
  const data = doc.data() || {};
  return String(data.apiKey || '').trim();
}

async function saveProviderApiKey(uid, provider, apiKey) {
  await admin.firestore()
    .collection('users')
    .doc(uid)
    .collection('aiProviderKeys')
    .doc(provider)
    .set({
      apiKey: String(apiKey || '').trim(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
}

// Resolve the API key to use for a given provider/user.
// Priority: (1) key sent with this request (also saved for future use),
// (2) previously saved per-user key in Firestore.
// There is no shared/server-side fallback key — every user must supply their own key.
async function resolveProviderApiKey(uid, provider, requestApiKey) {
  if (requestApiKey) {
    await saveProviderApiKey(uid, provider, requestApiKey).catch((err) => {
      console.error('Failed to save ' + provider + ' key for user ' + uid + ':', err);
    });
    return requestApiKey;
  }

  try {
    return await getStoredProviderApiKey(uid, provider);
  } catch (fsErr) {
    console.error('Firestore key lookup failed for ' + provider + ':', fsErr);
    return '';
  }
}

exports.aiProxy = onRequest({
  region: 'us-central1',
  timeoutSeconds: 300,
  cors: true
}, async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: { message: 'Method not allowed.' } });
    return;
  }

  let decodedUser;
  try {
    decodedUser = await getVerifiedUser(req);
  } catch (err) {
    unauthorized(res, err && err.message ? err.message : 'Unauthorized request.');
    return;
  }

  const provider = String((req.body && req.body.provider) || 'openai').trim().toLowerCase() || 'openai';
  const model = String((req.body && req.body.model) || '').trim();
  const providerApiKey = String((req.body && req.body.providerApiKey) || '').trim();
  const prompt = req.body && req.body.prompt ? req.body.prompt : {};

  if (!model) {
    badRequest(res, 'Missing model.');
    return;
  }

  if (!prompt || typeof prompt !== 'object') {
    badRequest(res, 'Missing prompt.');
    return;
  }

  try {
    let content = '';

    if (provider === 'anthropic') {
      const normalizedModel = normalizeAnthropicModel(model);
      const apiKey = await resolveProviderApiKey(decodedUser.uid, 'anthropic', providerApiKey);

      if (!apiKey) {
        throw new Error('Claude API key is not configured. Enter your Claude API key in AI Settings.');
      }

      if (normalizedModel !== model) {
        console.log('Normalized Anthropic model from', model, 'to', normalizedModel);
      }

      content = await callAnthropic(normalizedModel, prompt, apiKey);
    } else {
      const apiKey = await resolveProviderApiKey(decodedUser.uid, 'openai', providerApiKey);

      if (!apiKey) {
        throw new Error('OpenAI API key is not configured. Enter your OpenAI API key in AI Settings.');
      }

      content = await callOpenAi(model, prompt, apiKey);
    }

    res.status(200).json({ content });
  } catch (err) {
    console.error('aiProxy error:', err);
    const message = err && err.message ? err.message : 'Failed to generate report.';
    res.status(500).json({ error: { message } });
  }
});
