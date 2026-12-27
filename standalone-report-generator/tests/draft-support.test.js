// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { GUIDELINES, statementsOf, buildPrompt, resolve } = require('../js/draft-support.js');

test('takes only the impression from a full report', () => {
  const draft = 'Findings:\nLungs: 6 mm nodule.\n\nImpression:\n1. Lung nodule.\nFollow-up CT.\n2) Hepatic cyst.\n\nSigned:\nnobody';
  assert.deepStrictEqual(statementsOf(draft, 'full'), ['Lung nodule. Follow-up CT.', 'Hepatic cyst.']);
});
test('reads an inline impression heading', () => {
  assert.deepStrictEqual(statementsOf('IMPRESSION: No acute findings.', 'full-keep-findings'), ['No acute findings.']);
});
test('a full report without an impression has no statements', () => {
  assert.deepStrictEqual(statementsOf('Lungs: Clear.', 'full'), []);
});
test('impression and differential modes use every line', () => {
  assert.deepStrictEqual(statementsOf('1. Hemangioma - enhancement\n2. Metastasis', 'differential'), ['Hemangioma - enhancement', 'Metastasis']);
  assert.deepStrictEqual(statementsOf('Normal study.', 'impression'), ['Normal study.']);
});

const one = (item, source) => resolve({ items: [Object.assign({ id: 1 }, item)] }, ['x'], [source])[0];
const verified = (quote, source) => one({ findings: [quote] }, source).findings[0].verified;

test('quotes are checked against the input', () => {
  assert.ok(verified('6 mm nodule', 'Solid 6 mm  Nodule, RUL'));
  assert.ok(verified('"No effusion."', 'no effusion'));
  assert.ok(!verified('8 mm nodule', 'Solid 6 mm nodule'));
  assert.ok(!verified('6 mm nodule', 'Solid 16 mm nodule'));
  assert.ok(!verified('5 cm mass', 'A 1.5 cm mass'));
  assert.ok(!verified('mass 1', 'mass 1.5 cm'));
});
test('invented guidelines are dropped along with their explanation', () => {
  const entry = one({ guidelineIds: ['made-up-2024'], guidelineFit: 'Fits.' }, '');
  assert.deepStrictEqual(entry.guidelines, []);
  assert.strictEqual(entry.guidelineFit, '');
});
test('known guidelines resolve to the listed link', () => {
  assert.strictEqual(one({ guidelineIds: ['fleischner-2017'] }, '').guidelines[0].url, 'https://doi.org/10.1148/radiol.2017161659');
});
test('a statement the AI skipped still gets an entry', () => {
  const entries = resolve({ items: [{ id: 2, findings: ['a'] }] }, ['first', 'second'], ['a']);
  assert.deepStrictEqual(entries.map((e) => e.returned), [false, true]);
});
test('malformed responses are handled', () => {
  assert.strictEqual(resolve({ text: 'sorry' }, ['x'], []), null);
  assert.strictEqual(resolve(null, ['x'], []), null);
  const entry = one({ findings: 'text', guidelineIds: null, missing: [3, ''], reasoning: {} }, '');
  assert.deepStrictEqual([entry.findings, entry.missing, entry.reasoning], [[], [], '']);
});
test('guideline ids are unique, and links are https', () => {
  assert.strictEqual(new Set(GUIDELINES.map((g) => g.id)).size, GUIDELINES.length);
  GUIDELINES.forEach((g) => assert.match(g.url, /^https:\/\//));
});
test('the prompt numbers statements to match resolve', () => {
  const user = JSON.parse(buildPrompt({ statements: ['a', 'b'], sources: ['s'] }).user);
  assert.deepStrictEqual(user.statements.map((s) => s.id), [1, 2]);
});
