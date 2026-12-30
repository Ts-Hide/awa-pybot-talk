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


/* --- preset lexicon expansion: acts / conjugation / frames / nouns --- */
const Lex = require('../lexicon.js');
eq(Object.keys(Lex.ACTS).length, 17, '15 acts + fragment + unknown preset');
ok(K.LEXICON.length >= 200, 'predicate frames >=200 entries: ' + K.LEXICON.length);
ok(Object.keys(K.NOUN_CLASS).length >= 300, 'seed nouns >=300: ' + Object.keys(K.NOUN_CLASS).length);

/* acts */
[['こんにちは','greeting'],['ありがとう','thanks'],['ごめんなさい','apology'],
 ['うん','ack'],['またね','farewell'],['よろしくお願いします','greeting'],
 ['約束を守るよ','promise'],['一緒にご飯を食べませんか','invitation'],
 ['手伝いましょうか','offer'],['言葉を教えてください','request'],
 ['私は嬉しい','emotion'],['ゾルトラークは魔法だよ','teach'],
 ['すごいね','praise'],['だめだよ','scold'],['今日は暑い','assert'],
 ['何を食べた？','question']].forEach(function (pair) {
  eq(K.analyze(pair[0])[0].act, pair[1], 'act ' + pair[0]);
});

/* conjugation rules (generated, not per-verb) */
s = rt('京都に行きたい'); eq(s.modality, 'desire', 'desire tai (was unknown)');
eq(s.roles.ARG2.text, '京都', 'desire goal');
s = rt('コーヒーを飲みたい'); eq(s.modality, 'desire', 'desire drink');
s = rt('本を読んでいる'); eq(s.aspect, 'progressive', 'teiru progressive');
s = rt('名前を忘れてしまった'); eq(s.aspect, 'completive', 'teshimau');
s = rt('洗濯物を干しておいた'); eq(s.aspect, 'preparative', 'teoku');
s = rt('買い物に行ってくる'); eq(s.aspect, 'teKuru', 'tekuru');
s = rt('写真を撮ってもいい？'); eq(s.modality, 'permission', 'temoii permission');
s = rt('医者に行ったほうがいい'); eq(s.modality, 'advice', 'tahougaii advice');
s = rt('もう帰らなければいけない'); eq(s.modality, 'obligation', 'nakereba obligation');
s = rt('明日は雨が降るかもしれない'); eq(s.modality, 'possibility', 'kamoshirenai');
s = rt('明日は雨が降ると思う'); eq(s.modality, 'opinion', 'to omou');
s = rt('週末に映画を見に行こう'); eq(s.modality, 'volitional', 'volitional');
eq(s.modifiers.purpose.text, '見', 'purpose masu-stem ni');
s = rt('魚が猫に食べられた'); eq(s.modality, 'passive', 'ichidan passive by agent ni');
s = rt('私は魚が食べられる'); eq(s.modality, 'potential', 'ichidan potential by ga object');
s = rt('漢字が読める'); eq(s.modality, 'potential', 'godan potential');
s = rt('頭が痛いので休みたい'); eq(s.modifiers.reason.text, '頭が痛い', 'reason clause');
eq(s.modality, 'desire', 'main clause after node');

/* expanded frames round-trip */
['朝ごはんを食べた','駅で友達に会った','電車に乗って会社に行く','昨日は早く寝た',
 '今日は早く起きた','ピアノを練習している','手紙を書いた','部屋を掃除した',
 'お金を払った','新しい靴を買いたい','お腹が痛い','薬を飲んだ',
 '子供が公園で遊んでいる','犬が走っている','鳥が鳴いている','花が咲いた',
 '母に電話した','父は会社で働いている','妹は学校に行った','兄は車を運転できる',
 '日本語を勉強しています','漢字が難しい','今日は暑いですね','この本は面白い',
 'その映画は悲しかった','スマホで調べた','みんなで歌った','先生に質問した',
 '友達に本を貸した','母から手紙をもらった','明日早く起きる','来週旅行する',
 '歌を歌うのが好き','ピアノが上手だ','納豆が苦手だ','水が欲しい',
 '部屋が広い','値段が高い','駅が近い','仕事が忙しい'].forEach(function (t) { rt(t); });

/* noun classes disambiguate de/ni */
s = K.analyze('スマホで調べた')[0];
eq(s.modifiers.instrument.text, 'スマホ', 'thing de = instrument');
s = K.analyze('公園で遊んだ')[0];
eq(s.modifiers.place.text, '公園', 'place de = place');
s = K.analyze('風邪で休んだ')[0];
eq(s.modifiers.cause.text, '風邪', 'cause de = cause');
eq(K.NOUN_CLASS['ハンバーグ'], 'food', 'noun class food');
eq(K.NOUN_CLASS['京都'], 'place', 'noun class place');
eq(K.NOUN_CLASS['友達'], 'person', 'noun class person');

/* everyday coverage set: no needsRepair */
const everyday = ['おはようございます','ありがとう','ごめんなさい','またね','よろしくお願いします',
'今日はいい天気だね','明日は雨が降るかもしれない','京都に行きたい','週末に映画を見に行こう',
'朝ごはんを食べた？','コーヒーを飲みたい','駅で友達に会った','電車に乗って会社に行く',
'仕事が忙しい','昨日は早く寝た','今日は早く起きた','音楽を聴くのが好き','ピアノを練習している',
'本を読んでいます','手紙を書いた','電話をかけてください','写真を撮ってもいい？',
'部屋を掃除した','洗濯物を干してしまった','買い物に行ってくる','お金を払った',
'新しい靴を買いたい','この本は面白い','その映画は悲しかった','今日は暑いですね',
'お腹が痛い','頭が痛いので休みたい','医者に行ったほうがいい','薬を飲んだ',
'子供が公園で遊んでいる','犬が走っている','鳥が鳴いている','花が咲いた',
'母に電話した','父は会社で働いている','妹は学校に行った','兄は車を運転できる',
'日本語を勉強しています','漢字が難しい','言葉を教えてください','名前を忘れてしまった',
'約束を守るよ','一緒にご飯を食べませんか','手伝いましょうか','すごいね、よくできたね',
'静かにしてください','もう帰らなければいけない'];
const covered = everyday.filter(function (t) {
  return K.analyze(t).every(function (x) { return !x.needsRepair && x.predicate.frame !== 'unknown'; });
}).length;
console.log('everyday coverage: ' + covered + '/' + everyday.length);
ok(covered / everyday.length >= 0.95, 'everyday coverage >=95%');

/* NUCC backchannel variants (repetition / prolongation) */
['うんうん','そうそうそう','へえー','うーん','ふーん','あそう','ほんと','あー','そっかー','まじで','確かに'].forEach(function (t) {
  const r = K.analyze(t)[0];
  ok(r.act === 'ack' && !r.needsRepair, 'ack variant: ' + t);
});

/* JDD textbook corpus frequent formulae */
[['いいえ','ack'],['いえ','ack'],['もちろん','ack'],['そうでしょう','ack'],
 ['どういたしまして','thanks'],['助かります','thanks'],
 ['いらっしゃいませ','greeting'],['いただきます','greeting'],['お大事になさってください','greeting'],
 ['頑張ってください','praise']].forEach(function (p) {
  const r = K.analyze(p[0])[0];
  ok(r.act === p[1] && !r.needsRepair, 'formula act: ' + p[0] + ' -> ' + p[1]);
});
['よい','良い','いい'].forEach(function (t) {
  const r = K.analyze(t)[0];
  ok(!r.needsRepair && r.predicate.frame === 'property', 'adjective: ' + t);
});

/* --- CORPUS_EVAL prioritized improvements --- */
/* 1. teach over-detection: classification assertions stay assert */
[['ここは駅です','assert','classification'],['彼は学生です','assert','classification'],
 ['これは本です','assert','classification'],['猫は動物だよ','assert','classification'],
 ['今日は月曜日です','assert',null],
 ['ゾルトラークは魔法だよ','teach','definition'],
 ['ゾルトラークって魔法だよ','teach','definition'],
 ['光合成とは植物が光で栄養を作ることだ','teach','definition']].forEach(function (p) {
  const r = rt(p[0]);
  eq(r.act, p[1], 'teach/assert: ' + p[0]);
  if (p[2]) eq(r.subtype, p[2], 'subtype: ' + p[0]);
});
eq(K.toStateAct(K.analyze('ここは駅です')[0], 'user').type, 'assert',
   'classification projects to assert, not teach');
s = rt('雪遊びがたくさんできそうです');
eq(s.act, 'assert', 'appearance is not teach');
eq(s.modality, 'appearance', 'appearance modality');

/* 2. fragment cards: normal conversational units, not repair */
[['食べて','connective'],['明日は','nounPhrase'],['あの','filler'],
 ['でも','filler'],['だから','filler']].forEach(function (p) {
  const r = K.analyze(p[0])[0];
  eq(r.act, 'fragment', 'fragment act: ' + p[0]);
  eq(r.fragmentKind, p[1], 'fragment kind: ' + p[0]);
  ok(!r.needsRepair, 'fragment is not repair: ' + p[0]);
});
s = K.analyze('何が？')[0];
eq(s.act, 'question', 'wh fragment is question');
ok(!s.needsRepair, 'wh fragment not repair');
ok(K.analyze('ほげほげふがふが')[0].needsRepair, 'long unknown still repair');

/* 3. multi-clause segmentation */
let clauses = K.analyze('朝ごはんを食べて、学校に行った');
eq(clauses.length, 2, 'te-clause splits');
eq(clauses[0].predicate.frame, 'eat', 'first clause eat');
eq(clauses[1].predicate.frame, 'go', 'main clause go');
eq(clauses[0].clauseRelation, 'sequence', 'clause relation sequence');
clauses = K.analyze('私は、ハンバーグが好きです');
eq(clauses.length, 1, 'topic segment merges, no split');
clauses = K.analyze('今日は暑くて、明日は寒い');
eq(clauses.length, 2, 'adjective connective splits');
clauses = K.analyze('はい、頑張ります');
eq(clauses.length, 2, 'ack segment splits');
eq(clauses[0].act, 'ack', 'ack clause');

/* 4. colloquial / dialect normalization */
[['いいじゃん','property'],['行くねん','go'],['わからん','understand'],
 ['知らん','know'],['食べちゃった','eat'],['おいしい','taste'],
 ['すごーい','praise'],['違う違う','differ']].forEach(function (p) {
  const r = K.analyze(p[0])[0];
  eq(r.predicate.frame, p[1], 'colloquial: ' + p[0]);
  ok(!r.needsRepair, 'colloquial not repair: ' + p[0]);
});
eq(K.analyze('そうや')[0].act, 'ack', 'kansai copula ack');
eq(K.analyze('そうよ')[0].act, 'ack', 'ack with final particle');

/* 5. frequent unknown predicates / honorific residue */
[['ちょっと待って','request'],['少々お待ちください','request'],
 ['調べてみます','assert'],['見せてください','request'],
 ['気を付けてください','request'],['はい、頑張ります','ack']].forEach(function (p) {
  const r = K.analyze(p[0])[0];
  eq(r.act, p[1], 'frequent: ' + p[0]);
  ok(!r.needsRepair, 'frequent not repair: ' + p[0]);
});

/* 6. assert/invitation vs question */
eq(K.analyze('明日は雨でしょうね')[0].act, 'assert', 'probability+ne is assert');
eq(K.analyze('いかがですか')[0].act, 'invitation', 'ikaga is invitation');
eq(K.analyze('どうでしょう')[0].act, 'invitation', 'dou deshou is invitation');
eq(K.analyze('どうですか')[0].act, 'question', 'dou desuka stays question');
eq(K.analyze('手伝ってもらえませんか')[0].act, 'request', 'benefactive negative is request');
eq(K.analyze('上の子の分はないのです')[0].act, 'assert', 'explanatory nodesu is assert');

/* conditional clause kept as modifier, not swallowed into ARG1 */
[['晴れたら洗濯物を外に干したい','晴れたら','洗濯物'],
 ['雨なら家でファミコンをします','雨なら','ファミコン'],
 ['時間があれば山に行きます','時間があれば',null]].forEach(function(p){
  const r = K.analyze(p[0])[0];
  eq(r.modifiers.condition && r.modifiers.condition.text, p[1],
     'condition modifier: '+p[0]);
  if (p[2]) eq(r.roles.ARG1.text, p[2], 'condition ARG1 clean: '+p[0]);
  ok(K.generate(r).indexOf(p[1]) === 0, 'condition generated first: '+p[0]);
});

/* teach mislearning boundary + generation word order + safe-assert warnings */
ok(K.analyze('人生って旅みたいなものだね')[0].act !== 'teach',
   'simile is not a definition teach');
ok(!K.plausibleDefinition('昨日山へ行って見たもの', '石積みのこと'),
   'clause-length word is not a definition word');
ok(K.plausibleDefinition('ケルン', '石積みのこと'),
   'short term + noun complement is a definition');
eq(K.generate(K.analyze('雨なら家でファミコンをします')[0]),
   '雨なら家でファミコンをします', 'place before object in generation');
eq(K.generate(K.analyze('昨日京都で写真を撮りました')[0]),
   '昨日は京都で写真を撮りました', 'time/place/object generation order');
eq(K.generate(K.analyze('資料まだ作ってない')[0]),
   '資料をまだ作っていない', 'manner stays before predicate');
ok((K.analyze('量子の月が青く歌います')[0].parseWarnings || [])
     .indexOf('adverbial-object') >= 0, 'adverbial object warning');
ok((K.analyze('あれがそれです')[0].parseWarnings || [])
     .indexOf('copula-clause-complement') >= 0, 'copula clause warning');
ok((K.analyze('机が夢を食べます')[0].parseWarnings || [])
     .indexOf('selectional-mismatch') >= 0, 'selectional mismatch warning');

/* --- 連体修飾・並列・受身/使役 safe subset --- */
eq(K.generate(K.analyze('私が昨日買った本を読みました')[0]),
   '私が昨日買った本を読みました', 'relative clause object generation');
eq(K.analyze('母が作った料理を食べました')[0].roles.ARG1.text,
   '母が作った料理', 'relative clause kept in ARG1');
eq(K.analyze('本とノートを買いました')[0].roles.ARG1.text,
   '本とノート', 'coordinated object, not comitative');
ok(!!K.analyze('友達と映画を見ました')[0].modifiers.comitative,
   'person と stays comitative');
eq(K.analyze('先生に褒められました')[0].modality, 'passive',
   'ichidan passive with agent');
ok(K.analyze('先生に褒められました')[0].act !== 'praise',
   'being praised is not praise act');
eq(K.generate(K.analyze('先生に褒められました')[0]),
   '先生に褒められました', 'passive generation');
eq(K.analyze('子供に本を読ませました')[0].modality, 'causative',
   'causative modality');
eq(K.generate(K.analyze('子供に本を読ませました')[0]),
   '子供に本を読ませました', 'causative generation');
eq(K.generate(K.analyze('雨に降られました')[0]),
   '雨に降られました', 'godan passive polite generation');
eq(K.generate(K.analyze('母に買い物に行かせました')[0]),
   '母に買い物に行かせました', 'causative go generation');


console.log('skeleton.test.js: ' + n + ' assertions passed');
