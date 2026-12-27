// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { analyze, locate } = require('../js/draft-review.js');

// Renders marks inline: [red], {yellow}, plain.
function render(draft, analysis) {
  let out = '';
  let at = 0;
  locate(draft, analysis).forEach((seg) => {
    const body = draft.slice(seg.start, seg.end);
    out += draft.slice(at, seg.start) + (seg.kind === 'added' ? '[' + body + ']' : '{' + body + '}');
    at = seg.end;
  });
  return out + draft.slice(at);
}
const mark = (draft, ...sources) => render(draft, analyze(draft, sources));
const check = (name, draft, sources, expected) =>
  test(name, () => assert.strictEqual(mark(draft, ...[].concat(sources)), expected));

check('unchanged text is unmarked', 'Liver: 1.5 cm cyst in the liver.', '1.5 cm cyst in the liver', 'Liver: 1.5 cm cyst in the liver.');
check('reworded text is yellow', 'Lungs: There is a 6 mm nodule in the right lower lobe.', '6mm nodule RLL', 'Lungs: {There is a 6 mm nodule in the right lower lobe.}');
check('synonyms are yellow', 'Right renal calculus.', 'stone in right kidney', '{Right renal calculus.}');
check('invented normal is red', 'Spleen: No splenomegaly.\nLiver: hepatic cyst', 'hepatic cyst', 'Spleen: [No splenomegaly.]\nLiver: hepatic cyst');
check('template default sharing a word is red', 'Spleen: No focal lesion.', 'No focal liver lesion', 'Spleen: [No focal lesion.]');
check('normal under another heading is red', 'Kidneys: Normal.', 'Liver normal', 'Kidneys: [Normal.]');
check('normal under the right heading is yellow', 'Liver: Normal.', 'Liver is normal', 'Liver: {Normal.}');
check('flipped side is red', 'Left renal stone.', 'Right renal stone. Left adrenal nodule.', '[Left renal stone.]');
check('swapped sides in one sentence are red', 'Left renal stone and right adrenal nodule.', 'Right renal stone and left adrenal nodule', '[Left renal stone and right adrenal nodule.]');
check('dropped negation is red', 'Pleural effusion.', 'No pleural effusion', '[Pleural effusion.]');
check('added negation is red', 'No pleural effusion.', 'Small pleural effusion', '[No pleural effusion.]');
check('negation carries through a list', 'Mass present.', 'No effusion, mass, or nodule', '[Mass present.]');
check('changed size is red within yellow', 'A 9 mm nodule in the right lower lobe.', '6 mm nodule right lower lobe', '{A }[9]{ mm nodule in the right lower lobe.}');
check('added diagnosis and recommendation are red', '1. Right lower lobe nodule, suspicious for malignancy; recommend PET/CT.', '6 mm nodule right lower lobe', '1. {Right lower lobe nodule, }[suspicious for malignancy; recommend PET/CT.]');
check('added severity is red', 'Severe hydronephrosis on the right.', 'right hydronephrosis', '[Severe]{ hydronephrosis on the right.}');
check('follow-up answers count as input', 'Flap extends to the left subclavian artery.', ['aortic dissection', 'flap extends to left subclavian artery'], '{Flap extends to the left subclavian artery.}');
check('no input means everything is red', 'Heart: No cardiomegaly.', '', 'Heart: [No cardiomegaly.]');
check('changed unit is red', 'A 6 cm nodule in the right lower lobe.', '6 mm nodule right lower lobe', '{A 6 }[cm]{ nodule in the right lower lobe.}');

test('editing a sentence clears only its own marks', () => {
  const draft = 'Spleen: No splenomegaly. No splenic lesion.\nHeart: No cardiomegaly.';
  const analysis = analyze(draft, ['cough']);
  const edited = 'Spleen: Mild splenomegaly. No splenic lesion.\nHeart size: No cardiomegaly.';
  assert.strictEqual(render(edited, analysis), 'Spleen: Mild splenomegaly. [No splenic lesion.]\nHeart size: [No cardiomegaly.]');
});

check('a limitation does not support a negative', 'Pancreas: No pancreatic lesion.', 'Pancreas not visualized due to bowel gas', 'Pancreas: [No pancreatic lesion.]');
check('a reworded limitation is yellow', 'Pancreas: The pancreas is not visualized due to bowel gas.', 'Pancreas not visualized due to bowel gas', 'Pancreas: {The pancreas is not visualized due to bowel gas.}');
check('right-sided matches right', 'Right-sided pleural effusion.', 'right pleural effusion', '{Right-sided pleural effusion.}');
