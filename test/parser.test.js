'use strict';
const assert = require('assert');
const P = require('../parser.js');
const { createRobot } = require('../robot.js');
let n = 0;
function eq(actual, expected, label) { n++; assert.deepStrictEqual(actual, expected, label); }
function ok(cond, label) { n++; assert.ok(cond, label); }

/* --- normalization --- */
eq(P.normalize('ＡＢＣ　１２３'), 'ABC 123', 'fullwidth ascii/space');
eq(P.normalize('ｶﾀｶﾅ'), 'カタカナ', 'halfwidth kana');
eq(P.normalize('  おはよう　　ございます  '), 'おはよう ございます', 'whitespace collapse');
eq(P.normalize('ずっと〜時々'), 'ずっと~時々', 'prolonged/iteration marks kept');
eq(P.normalize('MZ-1500'), 'MZ-1500', 'ascii kept');

/* --- sentence segmentation --- */
eq(P.parse('おはよう。今日もいい天気だね！').sentences.length, 2, 'two sentences');
eq(P.parse('本当？うん！そうだよ。').sentences.map(s => s.type),
   ['question', 'exclaim', 'statement'], 'sentence types');
eq(P.parse('「本当？」と言った。').sentences.length, 1, 'punct inside quote does not split');
eq(P.parse('「本当？」と言った。').isQuestion, false, 'quoted question is not a question');
eq(P.parse('えっ！？本当に？').sentences.length, 2, 'terminator run absorbed');
eq(P.parse('うーん…考え中').sentences.length, 1, 'ellipsis mid-sentence soft');
eq(P.parse('うーん…').sentences.length, 1, 'ellipsis at end');
eq(P.parse('一行目\n二行目').sentences.length, 2, 'newline splits');
eq(P.parse('名前は、ヒデキ。よろしく！').sentences[0].plain, '名前はヒデキ', 'multi-sentence first plain');
eq(P.parse('').sentences.length, 0, 'empty');
eq(P.parse('。。。').sentences.length, 0, 'punct only');

/* --- quotes / asides / nesting --- */
{
  const r = P.parse('「ゾルトラーク」って何？');
  eq(r.quotedText, 'ゾルトラーク', 'quoted text');
  eq(r.mainClause, 'ゾルトラークって何', 'main clause keeps quote content');
  eq(r.coreClause, 'って何', 'core clause drops quote content');
  eq(r.isQuestion, true, 'question detected');
}
{
  const r = P.parse('彼は「『本当だ』と言った」と言った');
  eq(r.quotes.length, 2, 'nested quotes count');
  eq(r.quotes.map(q => q.depth).sort(), [1, 2], 'nesting depths');
}
{
  const r = P.parse('私は（ヒデキ）です');
  eq(r.asides.length, 1, 'aside count');
  eq(r.asides[0].text, 'ヒデキ', 'aside text');
  eq(r.mainClause, '私はヒデキです', 'aside content kept in main');
}
{
  const r = P.parse('【重要】明日は（たぶん）晴れるよ');
  eq(r.asides.length, 2, 'two asides');
  eq(r.mainClause, '重要明日はたぶん晴れるよ', 'asides in main clause');
}
eq(P.parse('"hello"と言った').quotedText, 'hello', 'double quotes');
eq(P.parse('「閉じてない').unbalanced, true, 'unclosed flagged');
eq(P.parse('閉じだけ」').unbalanced, false, 'stray closer literal');
eq(P.parse('「a（b）c」').spans.length, 2, 'aside inside quote');

/* --- clause features --- */
eq(P.parse('今日はいい天気だね').finalParticle, 'だね', 'final particle dane');
eq(P.parse('そうだよ').finalParticle, 'だよ', 'final particle dayo');
eq(P.parse('行くのかな').sentences[0].type, 'question', 'kana is question');
eq(P.parse('そうなんだなあ').finalParticle, 'なあ', 'final particle naa');
eq(P.parse('私は行かない').sentences[0].negation, true, 'negation nai');
eq(P.parse('それは違うじゃない').sentences[0].negation, true, 'negation janai');
eq(P.parse('昨日行った').sentences[0].tense, 'past', 'past tense');
eq(P.parse('明日行く').sentences[0].tense, 'present', 'present tense');
eq(P.parse('元気ですか').isQuestion, true, 'desuka question without mark');
eq(P.parse('すごい！').isExclaim, true, 'exclaim');

/* --- robot integration: punctuation/bracket name variants --- */
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (const input of [
  '私は ヒデキ よろしく！',          // user screenshot regression
  '私の名前は ヒデキ 覚えてね。',    // user screenshot regression
  '「ヒデキ」だよ',
  '私は（ヒデキ）です',
  '名前は、ヒデキ。よろしく！',
  '名前は「ヒデキ」です。',
  '私の名前は、ヒデキです！',
  'ヒデキと呼んでね。',
  '【自己紹介】私はヒデキです',
]) {
  const b = createRobot(null, { random: rnd });
  const out = b.reply(input);
  n++; assert.strictEqual(b.state().userName, 'ヒデキ', `${input} -> ${out}`);
}
/* quoted teaching / recall / scold */
{
  const b = createRobot(null, { random: rnd });
  assert.match(b.reply('「ゾルトラーク」って何？'), /教えてくれる/); n++;
  assert.match(b.reply('「人を殺す魔法」だよ'), /覚えた/); n++;
  assert.match(b.reply('ゾルトラークって何？'), /人を殺す魔法/); n++;
}
{
  const b = createRobot(null, { random: rnd });
  b.reply('「静かにして」って言ったのに');
  n++; assert.strictEqual(b.state().verbosity, 0, 'quoted scold lowers verbosity');
}
{
  const b = createRobot(null, { random: rnd });
  assert.match(b.reply('「ラーメン」が好き！'), /ラーメン/); n++;
  assert.deepStrictEqual(b.state().likes, ['ラーメン']); n++;
}
{
  const b = createRobot(null, { random: rnd });
  b.reply('私は元気です');
  n++; assert.strictEqual(b.state().userName, null, 'non-name still rejected');
}

console.log(`OK: parser ${n} assertions passed`);
