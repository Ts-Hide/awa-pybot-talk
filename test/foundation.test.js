/* foundation.test.js — regression tests:
   (1) Pico's greeting question creates a topic obligation and a
       fragment keyword answer discharges it (screenshot bug);
   (2) hiragana name ひでき is one word, not ひ + でき. */
'use strict';
var assert = require('assert');
var F = require('../foundation.js');
var S = require('../skeleton.js');
var n = 0;
function eq(a, b, msg) { n++; assert.strictEqual(a, b, msg + ' (' + a + ' != ' + b + ')'); }
function ok(v, msg) { n++; assert.ok(v, msg); }

/* --- name variants: skeleton keeps the whole word --- */
['私はひできです', '名前はひでき', '私はヒデキです', '私の名前はひできです',
 '私はひでき、よろしく', 'ひできです', 'ぼくはひできだよ'].forEach(function (t) {
  var s = S.analyze(t)[0];
  ok(s.roles.ARG1 && /^(ひでき|ヒデキ)$/.test(s.roles.ARG1.text),
     t + ' ARG1 whole name, got ' + (s.roles.ARG1 && s.roles.ARG1.text));
});
['ひできだよ', 'ひでき', 'ひできさんだよ'].forEach(function (t) {
  var s = S.analyze(t)[0];
  ok(s.predicate.lemma.indexOf('ひでき') === 0,
     t + ' not split into ひ+でき, got ' + s.predicate.lemma);
});

/* --- name variants: foundation learns ひでき --- */
['私はひできです', 'ひできだよ', '名前はひでき', 'ひできさんだよ',
 '私の名前はひできです', '私はひでき、よろしく', 'ひできと呼んで',
 'ヒデキ'].forEach(function (t) {
  var c = F.createController();
  c.greeting(); /* name obligation */
  c.userTurn(t);
  eq(c.view().userName, t.indexOf('ヒデキ') >= 0 ? 'ヒデキ' : 'ひでき',
     'learn name from ' + t);
});

/* --- greeting question -> topic obligation -> keyword answer --- */
var c = F.createController();
c.greeting();
var r = c.userTurn('ひできだよ');
eq(r.plan.kind, 'name-learned', 'bare hiragana name answer');
eq(c.view().obligations.length, 1, 'topic obligation after name');
eq(c.view().obligations[0].expects, 'topic', 'expects topic');

r = c.userTurn('こんにちは');
eq(r.plan.kind, 'greeting', 'greeting plan');
ok(r.text.indexOf('どんな話をしようか？') >= 0, 'greeting asks topic');
eq(c.view().obligations.length, 1, 'same topic question not duplicated');
eq(c.view().obligations[0].expects, 'topic', 'greeting obligation is topic');

r = c.userTurn('好きな食べ物');
eq(r.plan.kind, 'topic-accepted', 'fragment keyword discharges topic');
ok(r.text.indexOf('好きな食べ物') >= 0, 'responds on topic');
ok(r.text.indexOf('何？') >= 0, 'asks follow-up on topic');
eq(c.view().lastTopic, '好きな食べ物', 'topic recorded');
ok(c.view().commonGround.some(function (g) {
  return g.text.indexOf('好きな食べ物') >= 0;
}), 'topic in common ground');
ok(!c.view().obligations.some(function (o) { return o.expects === 'topic'; }),
   'topic obligation discharged');

r = c.userTurn('ラーメン');
eq(r.plan.kind, 'topic-answer', 'keyword answer to follow-up');
ok(c.view().likes.indexOf('ラーメン') >= 0, 'favorite food remembered');

/* social act does not discharge a topic obligation */
var c2 = F.createController();
c2.greeting();
c2.userTurn('ひできです');
c2.userTurn('すごいね');
ok(c2.view().obligations.some(function (o) { return o.expects === 'topic'; }),
   'praise leaves topic obligation open');
r = c2.userTurn('映画');
eq(r.plan.kind, 'topic-accepted', 'keyword after praise still answers topic');

/* general rule: any Pico question becomes an obligation
   (echo-assert asks もっと聞かせて？) */
var c3 = F.createController();
c3.greeting();
c3.userTurn('ひできです');
c3.userTurn('映画'); /* discharge topic, follow-up obligation */
c3.userTurn('かっこいいところ'); /* detail */
r = c3.userTurn('昨日、京都に行ったんだ');
ok(/[？?]$/.test(r.text.trim()), 'echo asks a question: ' + r.text);
ok(c3.view().obligations.length >= 1, 'question registered as obligation');

console.log('foundation.test.js: ' + n + ' assertions passed');
