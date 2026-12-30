/* inference.test.js — 推論とずれ検出の試作テスト（INFERENCE_DESIGN.md） */
'use strict';
var assert = require('assert');
var I = require('../inference.js');
var F = require('../foundation.js');
var n = 0;
function ok(v, msg) { n++; assert.ok(v, msg); }
function eq(a, b, msg) { n++; assert.strictEqual(a, b, msg); }

function stateWith(likes, extra) {
  var s = F.createState();
  s.profile.likes = likes || [];
  Object.assign(s, extra || {});
  return s;
}

/* R1: 辛口→食べ物カテゴリ。品目は捏造しない */
var s1 = stateWith(['辛口']);
var inf1 = I.infer(s1);
eq(inf1.length, 1, 'R1 one inference');
eq(inf1[0].rule, 'R1', 'R1 rule');
eq(inf1[0].conclusion.category, 'food', 'R1 category food');
eq(inf1[0].conclusion.object, null, 'R1 no invented item');
ok(inf1[0].premises.length >= 1, 'premises required');
ok(inf1[0].confidence <= 0.9, 'confidence capped');
var ans = I.answerLikeWithInference(s1, 'food', 'タロウ');
ok(ans && ans.text.indexOf('辛口が好きって言ってたね') >= 0,
   'hedged cite answer: ' + (ans && ans.text));
ok(ans.text.indexOf('カレー') < 0, 'no hallucinated item');

/* foundation 実働: 辛口が好き → 好きな食べ物は？ */
var c = F.createController();
c.greeting();
c.userTurn('タロウだよ');
c.userTurn('辛口が好き');
var r = c.userTurn('私の好きな食べ物は何だっけ？');
ok(r.text.indexOf('辛口が好きって言ってたね') >= 0,
   'foundation R1 answer: ' + r.text);

/* R2: 定義→カテゴリ */
var s2 = stateWith(['ケルン'], { facts: { 'ケルン': '山の上にある石積みの場所のこと' } });
var inf2 = I.infer(s2).filter(function (x) { return x.rule === 'R2'; });
eq(inf2.length, 1, 'R2 fires');
eq(inf2[0].conclusion.category, 'place', 'R2 place');

/* R3: 具体→汎用は guess 水準 */
var s3 = stateWith(['塩パン']);
var inf3 = I.infer(s3).filter(function (x) { return x.rule === 'R3'; });
eq(inf3.length, 1, 'R3 fires');
eq(inf3[0].hedge, 'guess', 'R3 hedge guess');

/* R5: 場所反復 */
var s5 = stateWith([], { episodicPlaces: [
  { place: '霧ヶ峰', turn: 1 }, { place: '霧ヶ峰', turn: 5 }] });
ok(I.infer(s5).some(function (x) { return x.rule === 'R5'; }), 'R5 fires');

/* 否定済み推論は再提示しない */
var denied = I.infer(s1)[0];
denied.status = 'denied';
var s1d = stateWith(['辛口'], { inferred: [denied] });
eq(I.infer(s1d).length, 0, 'denied inference suppressed');

/* 推論は事実層を書き換えない */
var before = JSON.stringify(s1.profile.likes);
I.infer(s1); I.answerLikeWithInference(s1, 'food');
eq(JSON.stringify(s1.profile.likes), before, 'likes unchanged');

/* M1/M2/M3/M6 ずれ検出 */
var sh = stateWith([], { history: [
  { by: 'user', text: '今日は暑いね', turn: 1 },
  { by: 'pico', text: '暑いね', turn: 1 },
  { by: 'user', text: '私の名前は？', turn: 2 } ],
  commonGround: [{ text: '昨日は琵琶湖に行った', superseded: false },
                 { text: '彼は先生だ', superseded: false }] });
ok(I.detectMisalignment(sh, '今日は暑いね')
     .some(function (x) { return x.kind === 'partner-repeat'; }), 'M1');
ok(I.detectMisalignment(sh, '私の名前は？')
     .some(function (x) { return x.kind === 'question-repeat'; }), 'M2');
ok(I.detectMisalignment(sh, '暑いね')
     .some(function (x) { return x.kind === 'self-repeat'; }), 'M3');
ok(I.detectMisalignment(sh, '彼は学生だ')
     .some(function (x) { return x.kind === 'contradiction'; }), 'M6');
eq(I.detectMisalignment(sh, '彼は先生ではなく学生だ').length, 0,
   'correction marker excluded from M6');
eq(I.detectMisalignment(sh, '新しい話をしよう').length, 0, 'no false signal');

/* 実状態（speaker 形）でも反復が読める。長期ラリー検証で発見 */
var c2 = F.createController();
c2.greeting();
c2.userTurn('タロウです');
c2.userTurn('今日はいい天気だね');
ok(I.detectMisalignment(c2.state(), '今日はいい天気だね')
     .some(function (x) { return x.kind === 'partner-repeat'; }),
   'M1 real speaker history');
c2.userTurn('私の名前は何だっけ');
ok(I.detectMisalignment(c2.state(), '私の名前は何だっけ')
     .some(function (x) { return x.kind === 'question-repeat'; }),
   'M2 real speaker history');
/* 形容述語は矛盾にしない（ソラ長期ラリー誤検出） */
var se = stateWith([], { commonGround: [
  { text: '星空が好きです', superseded: false }] });
eq(I.detectMisalignment(se, '星空は静かです').length, 0,
   'evaluative predicate is not contradiction');

console.log('inference.test.js: ' + n + ' assertions passed');
