/* skeleton.test.js — semantic skeleton round-trip & ambiguity tests.
   Round trip: surface -> skeleton -> surface -> skeleton must be
   canonically equal (meaning preserved), not string-identical. */
'use strict';
const K = require('../skeleton.js');
let n = 0;
function ok(cond, msg) { n++; if (!cond) { console.error('FAIL:', msg); process.exit(1); } }
function eq(a, b, msg) { ok(a === b, msg + ' (got ' + a + ', want ' + b + ')'); }
function rt(text) {
  const s = K.analyze(text)[0];
  const g = K.generate(s);
  const s2 = K.analyze(g)[0];
  ok(K.canonical(s) === K.canonical(s2),
     'round-trip ' + text + ' -> ' + g + '\n  ' + K.canonical(s) + '\n  ' + K.canonical(s2));
  return s;
}

/* --- hamburger conversation --- */
let s = rt('あなたは、ハンバーグ しってる？');
eq(s.predicate.frame, 'know', 'know frame');
eq(s.act, 'question', 'question act');
eq(s.qtype, 'yesno', 'yes/no question');
eq(s.roles.ARG0.text, 'あなた', 'ARG0 addressee');
eq(s.roles.ARG0.id, 'addressee', 'referent id addressee');
eq(s.roles.ARG1.text, 'ハンバーグ', 'ARG1 hamburger (bare object)');
s = rt('自分で作る。');
eq(s.predicate.frame, 'make', 'make frame');
eq(s.modifiers.manner.text, '自分', 'manner modifier');
ok(s.roles.ARG0.zero, 'zero subject marked');
ok(s.roles.ARG1.zero, 'zero object = topic referent');
s = rt('お店でも食べられる。');
eq(s.modifiers.place.text, 'お店', 'place modifier from でも');
eq(s.modality, 'potential', 'potential modality');
s = rt('自分で作るの？それともお店？');
eq(s.qtype, 'choice', 'choice question');
eq(s.options.length, 2, 'two options');

/* --- name introduction variants --- */
s = rt('私はヒデキです');
eq(s.subtype, 'identity', 'identity subtype');
eq(s.roles.ARG1.text, 'ヒデキ', 'name complement');
s = rt('私の名前はヒデキです');
eq(s.subtype, 'name', 'name subtype');
s = rt('私はヒデキ');
eq(s.predicate.frame, 'copula', 'zero copula recognised');

/* --- teaching --- */
s = rt('ゾルトラークは人を殺す魔法だよ');
eq(s.subtype, 'definition', 'definition subtype');
eq(s.roles.ARG1.text, '人を殺す魔法', 'complex NP kept whole');
const learned = K.learnFrom(s);
eq(learned.word, 'ゾルトラーク', 'learned word');
eq(learned.definition, '人を殺す魔法', 'learned definition');
s = rt('ゾルトラークって何？');
eq(s.qtype, 'wh', 'wh question');
eq(s.focus, 'ARG1', 'wh focus on complement');

/* --- tired / work, emotion, state --- */
s = rt('今日は仕事で疲れた');
eq(s.predicate.frame, 'tired', 'tired frame');
eq(s.modifiers.cause.text, '仕事', 'cause modifier');
eq(s.modifiers.time.text, '今日', 'time modifier');
eq(s.tense, 'past', 'past tense');
rt('今日は忙しい');
rt('私は嬉しいです');
rt('眠い');

/* --- praise / scold / request acts --- */
s = rt('すごいね');
eq(s.act, 'praise', 'praise act');
s = K.analyze('静かにして')[0];
eq(s.act, 'request', 'request act');
s = K.analyze('だめだよ')[0];
eq(s.act, 'scold', 'scold act');

/* --- core frames --- */
rt('私はハンバーグが好きです');
s = K.analyze('私はハンバーグが好きです')[0];
eq(s.roles.ARG1.case, 'が', 'like takes ga-marked ARG1');
rt('私は納豆が嫌いだ');
rt('明日学校に行く');
s = K.analyze('明日学校に行く')[0];
eq(s.roles.ARG2.text, '学校', 'goal ARG2');
eq(s.modifiers.time.text, '明日', 'leading time word');
rt('友達に会った');
rt('先生に日本語を教えた');
rt('ピアノを習う');
rt('本を買った');
rt('家に来た');
rt('部屋に本がある');
rt('公園に犬がいる');
rt('ハンバーグを食べない');
s = K.analyze('ハンバーグを食べない')[0];
eq(s.polarity, 'negative', 'negation');
rt('何を食べた？');
s = K.analyze('何を食べた？')[0];
eq(s.focus, 'ARG1', 'wh focus object');
rt('誰に会った？');
rt('箸で食べる');
s = K.analyze('箸で食べる')[0];
eq(s.modifiers.instrument.text, '箸', 'instrument de');

/* --- ambiguity & confidence & repair --- */
s = K.analyze('謎の道具で食べる')[0];
ok(s.alternatives.length >= 1, 'ambiguous de gives alternative');
ok(s.confidence < 0.85, 'ambiguity lowers confidence');
ok(K.repairQuestion(s).includes('場所'), 'repair question for de');
s = K.analyze('しってる？')[0];
ok(s.alternatives.length >= 1, 'zero subject in question is ambiguous');
ok(K.repairQuestion(s).includes('あなたのこと'), 'repair asks who');
s = K.analyze('ほげほげふがふが')[0];
eq(s.predicate.frame, 'unknown', 'unknown predicate not guessed');
ok(s.needsRepair, 'unknown needs repair');
ok(K.repairQuestion(s).includes('どういう意味'), 'repair for unknown');

/* --- generation from hand-built skeleton (state -> surface) --- */
const built = { act: 'assert', qtype: null, focus: null,
  predicate: { lemma: '食べる', frame: 'eat' },
  roles: { ARG0: { text: '私', zero: false }, ARG1: { text: 'ハンバーグ', zero: false } },
  modifiers: {}, polarity: 'affirmative', tense: 'past', aspect: null, modality: null };
eq(K.generate(built), '私はハンバーグを食べた', 'generate past eat');
built.act = 'question'; built.qtype = 'yesno';
eq(K.generate(built), '私はハンバーグを食べた？', 'generate question');

/* --- learning a new frame into the shared table --- */
K.registerFrame({ lemma: '泳ぐ', frame: 'swim', roles: { ARG0: 'は' },
  forms: ['泳いだ', '泳ぐ'] });
s = rt('プールで泳いだ');
eq(s.predicate.frame, 'swim', 'registered frame analysable');

/* --- projection into state.js acts --- */
s = K.analyze('あなたはハンバーグしってる？')[0];
let act = K.toStateAct(s, 'user');
eq(act.type, 'question', 'state act question');
eq(act.expects, 'yesno', 'obligation expects yesno');
ok(act.entities.includes('ハンバーグ'), 'entities projected');
s = K.analyze('ゾルトラークは人を殺す魔法だよ')[0];
act = K.toStateAct(s, 'user');
eq(act.type, 'teach', 'definition projects to teach');
eq(act.definition.word, 'ゾルトラーク', 'definition projected');
ok(act.edges.length === 1 && act.edges[0].relation === 'copula', 'graph edge projected');

console.log('skeleton.test.js: ' + n + ' assertions passed');
