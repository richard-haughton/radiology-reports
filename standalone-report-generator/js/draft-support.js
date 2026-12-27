// Shows what each impression or differential line in a draft rests on: the user's own
// findings, and a published guideline where one applies.
//
// The AI model proposes the links, but it is not trusted to report them:
//   - it may only cite guidelines from GUIDELINES, by id, so it cannot invent a reference
//   - every finding it quotes is looked up in the user's text, and marked if absent
//   - every line gets an entry, so a line with no support is visible rather than missing
var DraftSupport = (function() {
  var ACR_RADS = 'https://www.acr.org/Clinical-Resources/Clinical-Tools-and-Reference/Reporting-and-Data-Systems/';
  var NEW_EDITION = 'Recent edition. The AI model may be using older criteria.';

  // Links and dates checked December 2026. Recheck for new editions periodically.
  // scope: when the guideline applies and when it does not. Shown to the user and the AI model.
  var GUIDELINES = [
    { id: 'fleischner-2017', name: 'Fleischner Society: incidental pulmonary nodules on CT', edition: '2017', url: 'https://doi.org/10.1148/radiol.2017161659',
      scope: 'Incidental nodules in adults 35 and older. Not for lung cancer screening, known cancer, or immunosuppression.' },
    { id: 'lung-rads', name: 'ACR Lung-RADS', edition: 'v2026', url: ACR_RADS + 'Lung-RADS', note: NEW_EDITION,
      scope: 'Lung cancer screening CT only. Not for incidental nodules.' },
    { id: 'acr-thoracic-2018', name: 'ACR: incidental mediastinal and cardiovascular findings on chest CT', edition: '2018', url: 'https://doi.org/10.1016/j.jacr.2018.04.029',
      scope: 'Incidental mediastinal and cardiovascular findings on chest CT.' },
    { id: 'cad-rads-2', name: 'CAD-RADS 2.0', edition: '2022', url: 'https://doi.org/10.1016/j.jcct.2022.07.002',
      scope: 'Coronary CT angiography.' },
    { id: 'bi-rads', name: 'ACR BI-RADS', edition: 'v2025', url: ACR_RADS + 'BI-RADS', note: NEW_EDITION,
      scope: 'Mammography, breast ultrasound, and breast MRI.' },
    { id: 'ti-rads-2017', name: 'ACR TI-RADS', edition: '2017', url: 'https://doi.org/10.1016/j.jacr.2017.01.046',
      scope: 'Thyroid nodules characterized on ultrasound. Not for nodules seen only on CT or MRI.' },
    { id: 'acr-thyroid-2015', name: 'ACR: incidental thyroid nodules', edition: '2015', url: 'https://doi.org/10.1016/j.jacr.2014.09.038',
      scope: 'Thyroid nodules found incidentally on CT, MRI, PET, or non-thyroid ultrasound.' },
    { id: 'li-rads', name: 'ACR LI-RADS', edition: 'CT/MRI v2018, treatment response v2024', url: ACR_RADS + 'LI-RADS',
      scope: 'Patients at high risk for hepatocellular carcinoma, such as those with cirrhosis or chronic hepatitis B. Not for the general population.' },
    { id: 'acr-liver-2017', name: 'ACR: incidental liver lesions on CT', edition: '2017', url: 'https://doi.org/10.1016/j.jacr.2017.07.018',
      scope: 'Incidental liver lesions on CT in adults.' },
    { id: 'sru-gb-polyp-2022', name: 'SRU: incidental gallbladder polyps', edition: '2022', url: 'https://doi.org/10.1148/radiol.213079',
      scope: 'Gallbladder polyps found incidentally on ultrasound.' },
    { id: 'acr-pancreas-2017', name: 'ACR: incidental pancreatic cysts', edition: '2017', url: 'https://doi.org/10.1016/j.jacr.2017.03.010',
      scope: 'Incidental pancreatic cysts on CT or MRI in adults without symptoms.' },
    { id: 'acr-adrenal-2017', name: 'ACR: incidental adrenal masses', edition: '2017', url: 'https://doi.org/10.1016/j.jacr.2017.05.001',
      scope: 'Incidental adrenal masses on CT or MRI in adults.' },
    { id: 'acr-renal-2018', name: 'ACR: incidental renal mass on CT', edition: '2018', url: 'https://doi.org/10.1016/j.jacr.2017.04.028',
      scope: 'Incidental renal masses on CT in adults.' },
    { id: 'bosniak-2019', name: 'Bosniak classification of cystic renal masses', edition: '2019', url: 'https://doi.org/10.1148/radiol.2019182646',
      scope: 'Cystic renal masses on CT or MRI. Not for solid masses.' },
    { id: 'svs-aaa-2018', name: 'Society for Vascular Surgery: abdominal aortic aneurysm', edition: '2018', url: 'https://doi.org/10.1016/j.jvs.2017.10.044',
      scope: 'Abdominal aortic aneurysm.' },
    { id: 'pi-rads-2-1', name: 'PI-RADS v2.1', edition: '2019', url: 'https://doi.org/10.1016/j.eururo.2019.02.033',
      scope: 'Prostate MRI for suspected cancer before treatment.' },
    { id: 'o-rads-us-2022', name: 'ACR O-RADS Ultrasound', edition: 'v2022', url: 'https://doi.org/10.1148/radiol.230685',
      scope: 'Ovarian and adnexal lesions on ultrasound.' },
    { id: 'sru-adnexal-2019', name: 'SRU: simple adnexal cysts', edition: '2019', url: 'https://doi.org/10.1148/radiol.2019191354',
      scope: 'Simple adnexal cysts on ultrasound.' },
    { id: 'acr-adnexal-2020', name: 'ACR: incidental adnexal findings on CT and MRI', edition: '2020', url: 'https://doi.org/10.1016/j.jacr.2019.10.008',
      scope: 'Incidental adnexal findings on CT or MRI.' },
    { id: 'acr-appropriateness', name: 'ACR Appropriateness Criteria', edition: 'updated by topic', url: 'https://acsearch.acr.org/list',
      scope: 'Choosing the next imaging test for a clinical scenario. Not for follow-up intervals or categories.' }
  ];

  function supportsMode(mode) { return mode !== 'improve-finding'; }

  // The impression or differential lines of a draft, without list numbers.
  // Unnumbered lines that follow a numbered one continue it.
  function statementsOf(draft, mode) {
    var lines = String(draft || '').split(/\r?\n/);
    if (mode !== 'impression' && mode !== 'improve-impression' && mode !== 'differential') {
      var at = -1;
      lines.forEach(function(line, i) { if (/^\s*impression\s*:/i.test(line)) at = i; });
      if (at === -1) return [];
      lines = lines.slice(at);
      for (var i = 1; i < lines.length; i++) {
        if (/^\s*[A-Za-z][A-Za-z \/()&-]{0,40}:\s*$/.test(lines[i])) { lines = lines.slice(0, i); break; }
      }
    }
    lines = lines.map(function(line) { return line.replace(/^\s*impression\s*:/i, '').trim(); }).filter(Boolean);

    var marker = /^(?:\d+[.)]|[-*•])\s+/;
    var listed = false;
    var result = [];
    lines.forEach(function(line) {
      if (marker.test(line)) {
        listed = true;
        result.push(line.replace(marker, ''));
      } else if (listed) {
        result[result.length - 1] += ' ' + line;
      } else {
        result.push(line);
      }
    });
    return result;
  }

  function buildPrompt(input) {
    var system = [
      'You help a radiologist check a report draft. For each numbered statement, show what it rests on. Do not rewrite or defend the statements.',
      'Return valid JSON only, with no markdown fences or prose outside JSON.',
      'Output shape must be exactly: {"items":[{"id":1,"findings":["..."],"reasoning":"...","guidelineIds":["..."],"guidelineFit":"...","missing":["..."]}]}. Return one item for every statement.',
      'findings: up to 3 short passages copied character for character from userInput that support the statement. Never paraphrase or combine passages. Use [] if nothing in userInput supports it.',
      'reasoning: one plain sentence on how those findings lead to the statement. If they do not support part of it, say which part.',
      'guidelineIds: at most 2 ids from the guidelines list, only when the statement gives a category, follow-up or next step and the case fits the guideline scope. Use [] when none fits. Never name any other guideline or source anywhere.',
      'guidelineFit: one sentence on which patient facts make the guideline apply, and whether the statement agrees with it. If you are unsure of the exact criteria, say so. Use "" when guidelineIds is [].',
      'missing: up to 3 patient facts absent from userInput that could change the statement, such as age, smoking history, cancer history or prior imaging. Use [] if none.'
    ].join('\n');
    return {
      system: system,
      user: JSON.stringify({
        statements: input.statements.map(function(text, i) { return { id: i + 1, text: text }; }),
        userInput: input.sources,
        guidelines: GUIDELINES.map(function(g) { return { id: g.id, name: g.name + ' (' + g.edition + ')', scope: g.scope }; })
      })
    };
  }

  function squash(text) {
    return String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim().replace(/^["'.,;:\s]+|["'.,;:\s]+$/g, '');
  }

  // Whole words only: "effusion" must not be found inside another word, or "6 mm" inside "16 mm".
  function isQuoted(quote, sources) {
    var needle = squash(quote);
    if (!needle) return false;
    return sources.some(function(source) {
      var text = squash(source);
      for (var at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
        var before = text.slice(0, at);
        var after = text.slice(at + needle.length);
        if (!/[a-z0-9]$|\d\.$/.test(before) && !/^[a-z0-9]|^\.\d/.test(after)) return true;
      }
      return false;
    });
  }

  function strings(value, limit) {
    return (Array.isArray(value) ? value : []).filter(function(v) { return typeof v === 'string' && v.trim(); })
      .map(function(v) { return v.trim(); }).slice(0, limit);
  }

  // Turns the AI response into one checked entry per statement. Returns null if unusable.
  function resolve(data, statements, sources) {
    if (!data || !Array.isArray(data.items)) return null;
    return statements.map(function(text, i) {
      var item = data.items.filter(function(x) { return x && Number(x.id) === i + 1; })[0];
      var ids = item ? strings(item.guidelineIds, 2) : [];
      var guidelines = GUIDELINES.filter(function(g) { return ids.indexOf(g.id) !== -1; });
      return {
        statement: text,
        returned: !!item,
        findings: item ? strings(item.findings, 3).map(function(quote) {
          return { text: quote, verified: isQuoted(quote, sources) };
        }) : [],
        reasoning: item && typeof item.reasoning === 'string' ? item.reasoning.trim() : '',
        guidelines: guidelines,
        guidelineFit: guidelines.length && typeof item.guidelineFit === 'string' ? item.guidelineFit.trim() : '',
        missing: item ? strings(item.missing, 3) : []
      };
    });
  }

  return { GUIDELINES: GUIDELINES, supportsMode: supportsMode, statementsOf: statementsOf, buildPrompt: buildPrompt, resolve: resolve };
})();

if (typeof module !== 'undefined') module.exports = DraftSupport;
