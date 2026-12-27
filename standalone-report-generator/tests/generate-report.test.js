// Runs the generate flow in js/app.js with a minimal page and a stubbed AI proxy.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function generate(content) {
  const elements = {};
  const element = (value) => ({ value: value || '', textContent: '', innerHTML: '', style: {}, checked: false, classList: { toggle() {} }, querySelectorAll: () => [] });
  const setup = {
    'report-findings-input': 'Liver is enlarged.',
    'manual-template-input': 'Findings:\nImpression:',
    'report-output-mode': 'full'
  };
  const context = {
    console, setTimeout: () => 0, clearTimeout() {}, AI_PROXY_URL: 'https://proxy.test',
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      addEventListener() {},
      getElementById: (id) => (elements[id] = elements[id] || element(setup[id]))
    },
    appAuth: { currentUser: { getIdToken: async () => 't' } },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ content }) })
  };
  context.window = context;
  vm.createContext(context);
  ['draft-review.js', 'draft-support.js', 'app.js'].forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context);
  });
  await vm.runInContext("_uid = 'u1'; handleGenerateReport()", context);
  return {
    output: elements['report-output'].value,
    shown: context.document.getElementById('report-output-marks').innerHTML,
    status: elements['report-status'].textContent
  };
}

test('a full report appears in the output box and the visible layer', async () => {
  const r = await generate(JSON.stringify({ sections: { Findings: 'The liver is enlarged.', Impression: '1. Hepatomegaly.' } }));
  assert.match(r.output, /liver is enlarged[\s\S]*Hepatomegaly/);
  assert.match(r.shown, /Hepatomegaly/);
  assert.equal(r.status, 'Draft generated.');
});

test('a reply with no report shows an error instead of a blank success', async () => {
  for (const content of ['', '{}', '{"sections":{}}']) {
    const r = await generate(content);
    assert.match(r.status, /did not contain a report/);
  }
});
