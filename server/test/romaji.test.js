// Typed-answer checking for words (js/romaji.js runs in the browser; it only needs window.KANA).
const test = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../../data/kana.js');
require('../../js/romaji.js');
const R = window.Romaji;

test('long vowels may be typed in any usual way', () => {
  for (const a of ['douzoyoroshiku', 'dozoyoroshiku', 'doozoyoroshiku', 'dōzoyoroshiku', 'dōzo yoroshiku', 'DOUZO YOROSHIKU', 'どうぞよろしく'])
    assert.ok(R.checkWord('どうぞよろしく', a), a);
});

test('wrong answers still fail', () => {
  for (const a of ['douzoyoroshi', 'dozoyoroku', ''])
    assert.ok(!R.checkWord('どうぞよろしく', a), a);
});

test('only long vowels are relaxed', () => {
  assert.ok(R.checkWord('おおきい', 'ookii'));
  assert.ok(R.checkWord('おおきい', 'okii'));
  assert.ok(!R.checkWord('おおきい', 'okki'));
  assert.ok(R.checkWord('ゆうめい', 'yuumei'));
});

test('loanwords with small vowels read and compare properly', () => {
  assert.equal(R.kanaToRomaji('スマートフォン'), 'sumaatofon');
  assert.equal(R.kanaToRomaji('パーティー'), 'paatii');
  assert.equal(R.kanaToRomaji('ウィンドウ'), 'windou');
  assert.equal(R.kanaToRomaji('シェフ'), 'shefu');
  assert.equal(R.kanaToRomaji('ヴァイオリン'), 'vaiorin');
  assert.equal(R.kanaToRomaji('きって'), 'kitte'); // unchanged
  assert.equal(R.normKana('ふぉー'), 'ふぉお');
  assert.equal(R.normKana('こーひー'), 'こおひい'); // unchanged
});
