// Compares a draft with what the user entered and marks what needs checking:
//   added   (red)    - not supported by the user's input
//   altered (yellow) - from the user's input, but reworded
//   ''               - the user's own words, or a section heading
//
// The comparison runs here rather than asking the AI model what it added, because
// a model that invents a finding can also misreport where it came from. When a
// match is uncertain the text is marked red.
var DraftReview = (function() {
  var PHRASES = [
    [/\brul\b/g, 'right upper lobe'], [/\brml\b/g, 'right middle lobe'], [/\brll\b/g, 'right lower lobe'],
    [/\blul\b/g, 'left upper lobe'], [/\blll\b/g, 'left lower lobe'],
    [/\bruq\b/g, 'right upper quadrant'], [/\brlq\b/g, 'right lower quadrant'],
    [/\bluq\b/g, 'left upper quadrant'], [/\bllq\b/g, 'left lower quadrant'],
    [/\bpulmonary embol(?:us|ism|i)\b/g, 'pe'], [/\bdeep ve(?:in|nous) thrombosis\b/g, 'dvt'],
    [/\bsmall bowel obstruction\b/g, 'sbo'], [/\babdominal aortic aneurysm\b/g, 'aaa'],
    [/\b(?:rt|r)\b(?![\/.])/g, 'right'], [/\b(?:lt|l)\b(?![\/.])/g, 'left'],
    [/\bwithin normal limits\b|\bwnl\b/g, 'normal'], [/\bnegative for\b/g, 'no'],
    [/\bcentimet(?:er|re)s?\b/g, 'cm'], [/\bmillimet(?:er|re)s?\b/g, 'mm'], [/\bx-ray\b/g, 'radiograph']
  ];

  function lookup(groups) {
    var map = Object.create(null);
    groups.forEach(function(group) {
      var words = group.split(' ');
      words.forEach(function(word) { map[word] = words[0]; });
    });
    return map;
  }

  var SYNONYMS = lookup([
    'liver hepatic', 'kidney kidneys renal', 'lung lungs pulmonary', 'spleen splenic', 'pancreas pancreatic',
    'heart cardiac', 'stomach gastric', 'brain cerebral intracranial', 'bone bones osseous bony skeletal',
    'vertebra vertebrae vertebral', 'pleura pleural', 'bowel intestine intestinal', 'colon colonic',
    'stone stones calculus calculi', 'node nodes nodal', 'aorta aortic', 'thyroid', 'adrenal adrenals',
    'bilateral both bilat', 'enlarged enlargement', 'dilated dilatation dilation dilatated', 'fracture fractures fractured fx',
    'normal unremarkable', 'no without not none absent negative denies', 'uterus uterine', 'ovary ovaries ovarian',
    'prostate prostatic', 'stenosis stenoses stenotic narrowing', 'thickening thickened', 'calcification calcified calcifications',
    'metastasis metastases metastatic', 'hemorrhage hemorrhagic bleed bleeding', 'inflammation inflammatory inflamed',
    'opacity opacities', 'disc disk discs disks', 'gallbladder gb', 'fatty fat', 'edema edematous',
    '2 two', '3 three', '4 four', '5 five', '6 six', '7 seven', '8 eight', '9 nine', '10 ten'
  ]);

  // Anatomy that must agree before two statements count as the same finding.
  var ANATOMY = lookup([
    'liver', 'kidney ureter hydronephrosis nephrolithiasis', 'lung', 'pleura', 'spleen', 'pancreas', 'heart pericardial pericardium',
    'stomach', 'brain', 'bone vertebra spine rib femur humerus tibia fibula pelvis skeleton sacrum',
    'bowel colon', 'appendix appendiceal', 'gallbladder biliary bile', 'bladder', 'aorta aaa', 'thyroid', 'adrenal',
    'uterus ovary adnexa adnexal prostate reproductive', 'node lymph', 'esophagus esophageal', 'mediastinum mediastinal',
    'knee meniscus', 'shoulder', 'hip', 'breast', 'disc'
  ]);

  // Connecting and reporting words that carry no finding of their own.
  var NEUTRAL = lookup([('- a an the is are was were be been being of in on at to from for with and or as by this that these those there ' +
    'it its which who has have had seen noted identified demonstrated demonstrates demonstrate shows show showing shown visualized ' +
    'present appears appear appearing evident evidence observed measuring measures measure measured approximately about within ' +
    'involving located side sided also again redemonstrated finding findings image imaging study exam examination patient level').replace(/\n/g, '')]);

  var SIDES = { right: 1, left: 1, bilateral: 1 };
  var HEADING = /^(\s*[A-Za-z][A-Za-z0-9 \t\/()&+\-]{0,60}:)(.*)$/;

  function canonical(word) {
    if (/^\d/.test(word)) return String(parseFloat(word));
    if (SYNONYMS[word]) return SYNONYMS[word];
    if (/^[a-z]{4,}s$/.test(word) && !/(?:ss|us|is)$/.test(word)) {
      var singular = word.slice(0, -1);
      return SYNONYMS[singular] || singular;
    }
    return word;
  }

  // Abbreviations are expanded per word so that every token keeps its position in the text.
  function tokenize(text) {
    var lower = String(text || '').toLowerCase();
    var tokens = [];
    var claimed = [];
    PHRASES.forEach(function(entry) {
      lower.replace(entry[0], function(match) {
        var start = arguments[arguments.length - 2];
        var end = start + match.length;
        if (claimed.some(function(c) { return start < c.end && end > c.start; })) return match;
        claimed.push({ start: start, end: end });
        entry[1].split(' ').forEach(function(word) {
          tokens.push({ word: canonical(word), start: start, end: end });
        });
        return match;
      });
    });
    var pattern = /\d+(?:\.\d+)?|[a-z]+\d+(?:-[a-z]?\d+)?|[a-z]+/g;
    var match;
    while ((match = pattern.exec(lower))) {
      var start = match.index;
      var end = start + match[0].length;
      if (claimed.some(function(c) { return start < c.end && end > c.start; })) continue;
      tokens.push({ word: canonical(match[0]), start: start, end: end });
    }
    return tokens.sort(function(a, b) { return a.start - b.start; });
  }

  // A statement that something could not be assessed must never support a normal or negative one.
  var LIMITATION = /\bnot (?:well |adequately |fully )?(?:visuali[sz]ed|evaluated|assessed|imaged|included)\b|\b(?:cannot|could not) be (?:evaluated|assessed|excluded)\b|\bnon-?diagnostic\b|\bobscured\b|\blimited (?:evaluation|assessment|visuali[sz]ation|exam|examination|study|by|due)\b|\b(?:evaluation|assessment|visuali[sz]ation|exam|examination|study)\b.*\blimited\b/i;

  function isNumber(word) { return /^\d/.test(word); }
  function isContent(word) {
    return !NEUTRAL[word] && !SIDES[word] && !isNumber(word) && word !== 'no' && word !== 'normal' && word !== 'mm' && word !== 'cm';
  }
  function anatomyOf(words) {
    var found = {};
    words.forEach(function(w) { if (ANATOMY[w]) found[ANATOMY[w]] = true; });
    return Object.keys(found);
  }
  function overlaps(a, b) {
    return a.some(function(x) { return b.indexOf(x) !== -1; });
  }
  function plain(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9.%\/+-]+/g, ' ').replace(/\.(?=\s|$)/g, '').trim();
  }

  function splitRanges(text, separator) {
    var ranges = [];
    var last = 0;
    var match;
    separator.lastIndex = 0;
    while ((match = separator.exec(text))) {
      var end = match.index + match[0].length;
      ranges.push({ start: last, end: end });
      last = end;
    }
    if (last < text.length) ranges.push({ start: last, end: text.length });
    return ranges.filter(function(r) { return /[A-Za-z0-9]/.test(text.slice(r.start, r.end)); });
  }
  function sentencesOf(text) {
    // A period inside a number (1.5) or after a list marker (1.) does not end a sentence.
    return splitRanges(text, /[.!?](?=\s+[^\s]|\s*$)\s*/g);
  }
  function clausesOf(text) {
    return splitRanges(text, /[,;:]\s+|\s+(?=(?:and|but|with|however)\b)/gi);
  }

  // Splits a sentence into clauses. "No effusion, mass, or nodule" negates all three,
  // so negation carries forward until "but", "however" or "with".
  function analyzeSentence(sentence, headingWords) {
    var negated = false;
    var clauses = clausesOf(sentence).map(function(range) {
      var text = sentence.slice(range.start, range.end);
      var tokens = tokenize(text);
      var words = tokens.map(function(t) { return t.word; });
      if (/^\s*(?:but|however|with)\b/i.test(text)) negated = false;
      if (words.indexOf('no') !== -1) negated = true;
      return {
        start: range.start, end: range.end, text: text, tokens: tokens, words: words, negated: negated,
        limited: LIMITATION.test(text),
        sides: words.filter(function(w) { return SIDES[w]; }),
        anatomy: anatomyOf(words)
      };
    });
    var all = [];
    clauses.forEach(function(c) { all = all.concat(c.words); });
    var heading = headingWords || [];
    var anatomy = anatomyOf(all);
    var sides = all.filter(function(w) { return SIDES[w]; });
    return {
      clauses: clauses, words: all.concat(heading), plain: plain(sentence),
      sides: sides.length ? sides : heading.filter(function(w) { return SIDES[w]; }),
      anatomy: anatomy.length ? anatomy : anatomyOf(heading)
    };
  }

  // Yields { start, end, heading } for each sentence, with headings removed.
  function sentencesWithHeadings(text) {
    var result = [];
    var heading = '';
    var offset = 0;
    String(text || '').split('\n').forEach(function(line) {
      var bodyStart = 0;
      var match = line.match(HEADING);
      if (match) {
        heading = match[1].replace(':', '').trim();
        bodyStart = match[1].length;
      }
      var marker = line.slice(bodyStart).match(/^\s*(?:\d+[.)]|[-*•])\s+/);
      if (marker) bodyStart += marker[0].length;
      sentencesOf(line.slice(bodyStart)).forEach(function(r) {
        var piece = line.slice(bodyStart + r.start, bodyStart + r.end);
        var indent = piece.length - piece.replace(/^\s+/, '').length;
        var start = offset + bodyStart + r.start + indent;
        result.push({ start: start, end: start + piece.trim().length, heading: heading });
      });
      offset += line.length + 1;
    });
    return result;
  }

  function buildSources(texts) {
    var sources = [];
    (texts || []).forEach(function(text) {
      sentencesWithHeadings(text).forEach(function(s) {
        sources.push(analyzeSentence(String(text).slice(s.start, s.end), tokenize(s.heading).map(function(t) { return t.word; })));
      });
    });
    return sources;
  }

  // The best source clause for a draft clause, or null when sidedness, negation,
  // normality or anatomy disagree.
  function matchClause(clause, sentence, source) {
    var content = clause.words.filter(isContent);
    var draftAnatomy = clause.anatomy.length ? clause.anatomy : sentence.anatomy;
    var best = null;
    source.clauses.forEach(function(sc) {
      var sourceAnatomy = sc.anatomy.length ? sc.anatomy : source.anatomy;
      if (draftAnatomy.length && sourceAnatomy.length && !overlaps(draftAnatomy, sourceAnatomy)) return;
      if (clause.limited !== sc.limited) return;
      if (!clause.limited && clause.negated !== sc.negated) return;
      var sourceSides = sc.sides.length ? sc.sides : source.sides;
      if (clause.sides.some(function(side) { return sourceSides.indexOf(side) === -1; })) return;
      if (clause.words.indexOf('normal') !== -1 && sc.words.indexOf('normal') === -1) return;
      var hits = content.filter(function(w) { return sc.words.indexOf(w) !== -1; }).length;
      // "Normal." on its own says nothing about which organ, so the heading must match.
      if (!hits && !(clause.words.indexOf('normal') !== -1 && overlaps(draftAnatomy, sourceAnatomy))) return;
      if (!best || hits > best.hits) best = { hits: hits, clause: sc };
    });
    return best;
  }

  function classifySentence(text, headingWords, sources) {
    var sentence = analyzeSentence(text, headingWords);
    var segments = [];

    function push(start, end, kind) {
      var last = segments[segments.length - 1];
      if (last && last.kind === kind && last.end === start) last.end = end;
      else if (end > start) segments.push({ start: start, end: end, kind: kind });
    }

    var headingAnatomy = anatomyOf(headingWords);
    var unchanged = sources.some(function(source) {
      if (source.plain !== sentence.plain) return false;
      return !headingAnatomy.length || !source.anatomy.length || overlaps(sentence.anatomy, source.anatomy);
    });
    if (unchanged) return segments;

    var previous = 'added';
    sentence.clauses.forEach(function(clause) {
      var content = clause.words.filter(isContent);
      var hasMeaning = content.length || clause.sides.length || clause.words.some(isNumber) || clause.words.indexOf('normal') !== -1;
      if (!hasMeaning) {
        push(clause.start, clause.end, previous);
        return;
      }

      var matches = [];
      sources.forEach(function(source) {
        var match = matchClause(clause, sentence, source);
        if (match) matches.push({ hits: match.hits, clause: match.clause, source: source });
      });
      matches.sort(function(a, b) { return b.hits - a.hits; });
      var best = matches[0];

      // A side, size or count can stand alone after a comma ("nodule, 6 mm, left").
      if (!best && !content.length && clause.words.indexOf('normal') === -1) {
        var holder = sources.filter(function(source) {
          return sentence.words.some(function(w) { return isContent(w) && source.words.indexOf(w) !== -1; });
        }).find(function(source) {
          return clause.words.every(function(w) {
            return (!SIDES[w] && !isNumber(w)) || source.words.indexOf(w) !== -1;
          });
        });
        if (holder) best = { hits: 0, source: holder };
      }

      if (!best || (content.length && best.hits / content.length < 0.5)) {
        push(clause.start, clause.end, 'added');
        previous = 'added';
        return;
      }

      // Supported overall: yellow, with any word or number the source lacks in red.
      var cursor = clause.start;
      clause.tokens.forEach(function(token) {
        var isUnit = token.word === 'mm' || token.word === 'cm';
        var known = !isContent(token.word) && !isNumber(token.word) && !isUnit;
        if (known || best.source.words.indexOf(token.word) !== -1) return;
        push(cursor, clause.start + token.start, 'altered');
        push(clause.start + token.start, clause.start + token.end, 'added');
        cursor = clause.start + token.end;
      });
      push(cursor, clause.end, 'altered');
      previous = 'altered';
    });
    return segments;
  }

  function sentenceKey(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  // Compares a newly generated draft with the user's input. Returns each sentence
  // as { key, segments }, with segment offsets relative to the sentence.
  function analyze(draft, sourceTexts) {
    var text = String(draft || '');
    var sources = buildSources(sourceTexts);
    return sentencesWithHeadings(text).map(function(s) {
      var body = text.slice(s.start, s.end);
      var headingWords = tokenize(s.heading).map(function(t) { return t.word; });
      return { key: sentenceKey(body), segments: classifySentence(body, headingWords, sources) };
    });
  }

  // Positions the marks in the draft as it reads now. A sentence the user has
  // edited no longer matches its key, so it becomes the user's own text.
  function locate(draft, analysis) {
    var text = String(draft || '');
    var remaining = Object.create(null);
    (analysis || []).forEach(function(s) {
      (remaining[s.key] = remaining[s.key] || []).push(s.segments);
    });
    var marks = [];
    sentencesWithHeadings(text).forEach(function(s) {
      var queue = remaining[sentenceKey(text.slice(s.start, s.end))];
      if (!queue || !queue.length) return;
      queue.shift().forEach(function(seg) {
        marks.push({ start: s.start + seg.start, end: Math.min(s.start + seg.end, s.end), kind: seg.kind });
      });
    });
    return marks;
  }

  return { analyze: analyze, locate: locate };
})();

if (typeof module !== 'undefined') module.exports = DraftReview;
