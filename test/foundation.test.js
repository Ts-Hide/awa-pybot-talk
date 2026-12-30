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
/* 質問頻度予算: 直前ターンが修復質問なら深掘りは休む */
ok(!/[？?]$/.test(r.text.trim()), 'echo rests after question turn: ' + r.text);
r = c3.userTurn('今日は現場でした');
ok(/[？?]$/.test(r.text.trim()), 'echo asks a question after rest: ' + r.text);
ok(c3.view().obligations.length >= 1, 'question registered as obligation');

/* --- 義務優先の解釈 --- */
/* 名前義務中: 「咲琴と申します」= 咲琴 + と申します -> 名前 */
var c4 = F.createController();
c4.greeting();
r = c4.userTurn('咲琴と申します。よろしくお願いしますね');
eq(r.plan.kind, 'name-learned', 'name formula discharges name obligation');
eq(c4.view().userName, '咲琴', 'proper noun inferred as name');
ok(r.effects.some(function (e) {
  return e.type === 'obligation-first-interpretation' && e.value === '咲琴';
}), 'obligation-first effect recorded');
ok(!c4.view().obligations.some(function (o) { return o.expects === 'name'; }),
   'name obligation not buried');

/* 話題義務中: 提案の言い回しを話題として読む */
r = c4.userTurn('源氏物語の話をいたしましょうか');
eq(r.plan.kind, 'topic-accepted', 'topic proposal discharges topic obligation');
eq(c4.view().lastTopic, '源氏物語', 'topic is X before の話');

/* 社交行為だけでは義務は解消しない */
var c5 = F.createController();
c5.greeting();
c5.userTurn('ありがとう');
ok(c5.view().obligations.some(function (o) { return o.expects === 'name'; }),
   'thanks does not discharge name obligation');
r = c5.userTurn('田中と申します');
eq(c5.view().userName, '田中', 'name after thanks still answers obligation');

/* yesno / choice / definition の義務優先 */
eq(F.validateAnswer({ expects: 'yesno' }, null, 'そうです').verdict, 'match',
   'polite yes answers yesno');
eq(F.validateAnswer({ expects: 'yesno' }, null, '違います').verdict, 'match',
   'polite no answers yesno');
eq(F.validateAnswer({ expects: 'choice', options: ['自分で作る', 'お店'] },
                    null, 'お店').matchedOption, 'お店',
   'keyword answers choice');
eq(F.validateAnswer({ expects: 'topic' }, null, 'すごいね').verdict,
   'unaddressed', 'praise does not answer topic');
var di = F.interpretObligationAnswer(
  { expects: 'definition', meta: { word: '夕顔' } },
  '夕顔とは、光源氏が愛した女性のことです');
ok(di && di.value.word === '夕顔', 'definition formula interpreted');

/* 分解そのもの: 話題は「の話」の前 */
eq(F.topicProposalOf('源氏物語の話をしませんか'), '源氏物語',
   'topicProposalOf decomposes X + の話をしませんか');


/* --- 話題スタック --- */
var c6 = F.createController();
c6.greeting();
c6.userTurn('咲琴と申します');
r = c6.userTurn('源氏物語の話をいたしましょうか');
eq(c6.view().topicStack.length, 1, 'topic pushed');
eq(c6.view().topicStack[0].topic, '源氏物語', 'stack bottom is Genji');
eq(c6.view().lastTopic, '源氏物語', 'current topic is stack top');
r = c6.userTurn('源氏物語では、夕顔の巻が好きです');
eq(c6.view().topicStack.length, 2, 'subtopic pushed');
eq(c6.view().topicStack[1].kind, 'subtopic', 'subtopic kind');
eq(c6.view().topicStack[1].parent, '源氏物語', 'subtopic parent');
eq(c6.view().lastTopic, '夕顔の巻', 'current topic is subtopic');
r = c6.userTurn('ところで、映画の話をしよう');
eq(c6.view().lastTopic, '映画', 'explicit shift pushes, not overwrites');
eq(c6.view().topicStack.length, 3, 'history retained on stack');
r = c6.userTurn('話を戻すと');
eq(r.plan.kind, 'topic-return', 'return utterance pops');
eq(c6.view().lastTopic, '夕顔の巻', 'back to previous topic');
r = c6.userTurn('源氏物語の話に戻ろう');
eq(c6.view().lastTopic, '源氏物語', 'named return resurfaces topic');
ok(c6.view().topicHistory.length >= 4, 'topic history retained');
r = c6.userTurn('何の話をしていましたか？');
ok(r.text.indexOf('話題は') >= 0 && r.text.indexOf('源氏物語') >= 0,
   'summary uses stack path: ' + r.text);
/* 戻る先が無い */
var c7 = F.createController();
c7.greeting(); c7.userTurn('ひできです'); c7.userTurn('映画');
r = c7.userTurn('さっきの話に戻って');
eq(r.plan.kind, 'topic-return-none', 'no previous topic to return to');
eq(c7.view().lastTopic, '映画', 'topic unchanged when no return target');
/* 旧保存からの移行 */
var old = F.deserialize(JSON.stringify({ working: { entities: [],
  lastOwn: null, lastConfirmTurn: -99, rephraseCount: 0,
  lastTopic: '源氏物語' } }));
eq(old.topicStack.length, 1, 'legacy lastTopic migrated to stack');
eq(old.topicStack[0].topic, '源氏物語', 'migrated topic');

/* --- ISSUES.md 2026-12-30 夜: 想起・主語・訂正・行為質問 --- */
var c8 = F.createController();
c8.greeting();
c8.userTurn('咲琴と申します');
c8.userTurn('源氏物語の話をいたしましょうか');
c8.userTurn('源氏物語では、夕顔の巻が好きです');
eq(c8.state().profile.likes[0], '夕顔の巻', 'likes without particle contamination');
c8.userTurn('夕顔とは、光源氏が愛した儚い女性のことです');
r = c8.userTurn('夕顔って覚えていますか？');
eq(r.plan.kind, 'recall-fact', 'remember-question recalls fact, not memorize request');
ok(r.text.indexOf('光源氏') >= 0, 'recall answer contains definition');
r = c8.userTurn('私の名前、覚えてる？');
eq(r.plan.kind, 'recall-name', 'name recall question');
ok(r.text.indexOf('咲琴') >= 0, 'name recall answers partner name');
r = c8.userTurn('私の好きな巻は何でしたか？');
eq(r.plan.kind, 'partner-like-answer', 'partner-subject like question');
ok(r.text.indexOf('夕顔の巻') >= 0, 'partner like answer from likes');
c8.userTurn('昨日は近くの川沿いを散歩しました');
r = c8.userTurn('違うのです、昨日は川沿いではなく、神社の庭を散歩しました');
eq(r.plan.kind, 'accept-correction', 'proposition correction accepted');
r = c8.userTurn('昨日はどこを散歩しましたか？');
ok(r.text.indexOf('神社の庭') >= 0 && r.text.indexOf('川沿い') < 0,
   'corrected ground is recalled, old value superseded: ' + r.text);
r = c8.userTurn('コーヒーはいかがでしょうか？');
eq(r.plan.kind, 'offer-question-accept', 'offer question accepted');
r = c8.userTurn('これで遊んで良いですか？');
eq(r.plan.kind, 'permission-yes', 'permission question granted');
r = c8.userTurn('覚えておいてね');
eq(r.plan.kind, 'request-memorize', 'memorize request still a request');
eq(S.analyze('今度お茶でもどうですか')[0].act, 'invitation',
   'skeleton invitation surface form');
eq(S.analyze('明日写真を見せてあげるね')[0].act, 'promise',
   'skeleton promise surface form');

/* --- PERSONA_RALLIES 上位3件 --- */
/* 1. 質問形の定義を学習しない */
var c9 = F.createController();
c9.greeting(); c9.userTurn('タクヤです'); c9.userTurn('仕事の話をしましょう');
c9.userTurn('ブラックバスとは、淡水に住む肉食の魚です');
eq(c9.view().facts['ブラックバス'], '淡水に住む肉食の魚', 'definition learned');
r = c9.userTurn('覚えていますか。ブラックバスとは何ですか');
eq(r.plan.kind, 'recall-fact', 'recall question answered from facts');
ok(!Object.keys(c9.view().facts).some(function (k) {
  return k.indexOf('覚えていますか') >= 0;
}), 'question form not learned as fact: ' + JSON.stringify(c9.view().facts));
eq(S.analyze('モチって何')[0].act, 'question', 'wh complement is question, not teach');
var c9b = F.createController();
c9b.greeting(); c9b.userTurn('サクラです');
r = c9b.userTurn('モチって何');
ok(!c9b.view().facts['モチ'], 'モチって何 not learned as definition');

/* 2. 名前義務優先と所有者区別 */
var c10 = F.createController();
c10.greeting();
r = c10.userTurn('サクラです。よろしくね');
eq(r.plan.kind, 'name-learned', 'greeting tail does not cover name');
eq(c10.view().userName, 'サクラ', 'name with greeting learned');
ok(!c10.view().obligations.some(function (o) { return o.expects === 'name'; }),
   'name obligation discharged');
var c11 = F.createController();
c11.greeting();
r = c11.userTurn('あの、名前…ミオ');
eq(c11.view().userName, 'ミオ', 'fragment name learned');
var c12 = F.createController();
c12.greeting();
c12.userTurn('ありがとう');
eq(c12.view().userName, null, 'thanks is not a name');
c12.userTurn('サクラです。よろしくね');
c12.userTurn('今日は天気の話をしよう');
c12.userTurn('話は変わるけど、猫を飼い始めた');
c12.userTurn('名前はモチ');
eq(c12.view().userName, 'サクラ', 'cat name does not overwrite user name');
c12.userTurn('猫の名前はモチ');
eq(c12.view().userName, 'サクラ', 'possessive cat name is not user name');

/* 3. 話題 push 条件と戻り */
eq(c12.view().topicStack.map(function (t) { return t.topic; }).join('→'),
   '天気→猫→モチ', 'explicit marker jump pushed; cat name is subtopic');
r = c12.userTurn('ところで、昨日のカレー美味しかった');
eq(c12.view().lastTopic, 'カレー', 'ところで jump pushes extracted topic');
r = c12.userTurn('あ、天気の話に戻ろう');
eq(r.plan.kind, 'topic-return', 'named return works');
eq(c12.view().lastTopic, '天気', 'returned to weather');
r = c12.userTurn('そういえば来月、沖縄に行くの');
eq(c12.view().lastTopic, '沖縄', 'そういえば jump pushed');
r = c12.userTurn('沖縄の話に戻るけど、飛行機予約した');
eq(r.plan.kind, 'topic-return', 'return to current named topic');
eq(c12.view().lastTopic, '沖縄', 'still on Okinawa');
var c13 = F.createController();
c13.greeting(); c13.userTurn('あの、名前…ミオ');
r = c13.userTurn('えっと、旅行の話…かな');
eq(c13.view().lastTopic, '旅行', 'fragment keyword extracted as topic');
r = c13.userTurn('あ、違う、病院じゃなくて…整体');
eq(c13.view().lastTopic, '旅行', 'fragment sentence not pushed as topic');
ok(c13.view().topicStack.every(function (t) {
  return t.topic.indexOf('じゃなくて') < 0 && t.topic.length <= 16;
}), 'no sentence-shaped topics on stack');

/* --- PERSONA_RALLIES 課題4-7 --- */
/* 4. 訂正の言い回し拡充: 謝罪＋対比 / 自己修復＋断片 */
var c14 = F.createController();
c14.greeting(); c14.userTurn('タクヤです'); c14.userTurn('仕事の話をしましょう');
c14.userTurn('昨日は琵琶湖に行きました');
r = c14.userTurn('すみません、琵琶湖ではなく霞ヶ浦でした');
eq(r.plan.kind, 'accept-correction', 'apology+contrast is correction');
ok(r.text.indexOf('霞ヶ浦') >= 0, 'correction reply names new value');
r = c14.userTurn('昨日どこへ行ったか覚えていますか');
ok(r.text.indexOf('霞ヶ浦') >= 0 && r.text.indexOf('琵琶湖') < 0,
   'corrected ground recalled, old superseded: ' + r.text);
var c15 = F.createController();
c15.greeting(); c15.userTurn('あの、名前…ミオ');
c15.userTurn('えっと、旅行の話…かな');
c15.userTurn('昨日、病院…行った');
r = c15.userTurn('あ、違う、病院じゃなくて…整体');
eq(r.plan.kind, 'accept-correction', 'self-repair fragment is correction');
eq(c15.view().lastTopic, '旅行', 'correction fragment not pushed as topic');
r = c15.userTurn('昨日どこ行ったか、覚えてる？');
ok(r.text.indexOf('整体') >= 0 && r.text.indexOf('病院') < 0,
   'fragment correction reflected in ground: ' + r.text);
/* 好み表明の対比は訂正にしない */
var c16 = F.createController();
c16.greeting(); c16.userTurn('ひできです'); c16.userTurn('映画');
r = c16.userTurn('雨じゃなくて雪がいい');
ok(r.plan.kind !== 'accept-correction',
   'preference contrast is not correction: ' + r.plan.kind);

/* 5. 低確信度・取り違え骨格は復唱しない */
var c17 = F.createController();
c17.greeting(); c17.userTurn('タクヤです'); c17.userTurn('仕事の話をしましょう');
r = c17.userTurn('血圧が高いと言われました');
ok(r.plan.kind !== 'echo-assert', 'reported passive not echoed');
ok(r.text.indexOf('言われまを') < 0, 'broken echo surface absent: ' + r.text);
r = c17.userTurn('明日も雨でしょうか');
eq(r.plan.kind, 'probability-answer',
   'probability question not echoed as assert');
ok(r.text.indexOf('でしょうかんだ') < 0, 'question echo absent');
var badSkel = S.analyze('レトロゲームにハマってる')[0];
eq(F.echoSafe(badSkel), false, 'echoSafe rejects split compound');
ok(badSkel.confidence < 0.65, 'parse warnings lower confidence');
eq(F.echoSafe(S.analyze('昨日は琵琶湖に行きました')[0]), true,
   'echoSafe accepts clean skeleton');

/* 6. 応答の単調さ軽減: 深掘り・相づちが回る */
var c18 = F.createController();
c18.greeting(); c18.userTurn('ひできです'); c18.userTurn('映画');
var followUps = {};
['昨日、京都に行ったんだ', '今日は現場でした', '来月、北海道へ行きます',
 '昼食は味噌ラーメンでした', '休みは釣りです', '飛行機は苦手です']
 .forEach(function (t) {
   var rr = c18.userTurn(t);
   followUps[rr.text.split('。').pop()] = true;
 });
ok(Object.keys(followUps).length >= 3,
   'follow-up questions vary: ' + Object.keys(followUps).join('/'));
ok(!Object.keys(followUps).every(function (q) {
  return q === 'もっと聞かせて？';
}), 'follow-up is not always motto kikasete');

/* 7. 別れの言い回し拡充 */
eq(S.analyze('では、また明日')[0].act, 'farewell', 'farewell: dewa mata ashita');
eq(S.analyze('また明日ね、続き話そう')[0].act, 'farewell',
   'farewell: mata ashita ne');
eq(S.analyze('また明日、続きをお話ししましょう')[0].act, 'farewell',
   'farewell: polite continuation');
ok(S.analyze('また今度誘ってください')[0].act !== 'farewell',
   'request with mata kondo is not farewell');
var c19 = F.createController();
c19.greeting(); c19.userTurn('タクヤです'); c19.userTurn('仕事の話をしましょう');
r = c19.userTurn('では、また明日');
eq(r.plan.kind, 'farewell', 'farewell plan at closing');
ok(r.text.indexOf('また明日') >= 0, 'farewell reply mentions tomorrow');

/* --- 継続ループ次課題1-5 --- */
/* 1. 安全な実体で内容に触れる受け止め／部分復唱 */
var c20 = F.createController();
c20.greeting(); c20.userTurn('タクヤです'); c20.userTurn('仕事の話をしましょう');
r = c20.userTurn('血圧が高いと言われました');
ok(r.text.indexOf('血圧の話だね') >= 0 && r.text.indexOf('そうなんだね') < 0,
   'safe entity acknowledgement: ' + r.text);
r = c20.userTurn('塩分を減らすよう言われました');
ok(r.text.indexOf('塩分の話だね') >= 0,
   'safe entity acknowledgement 2: ' + r.text);
var c21 = F.createController();
c21.greeting(); c21.userTurn('咲琴と申します');
c21.userTurn('源氏物語の話をいたしましょうか');
r = c21.userTurn('抹茶も好きですが、普段はほうじ茶を飲みます');
ok(r.text.indexOf('ほうじ茶の話だね') >= 0,
   'main-clause entity preferred: ' + r.text);
r = c21.userTurn('源氏物語では、夕顔の巻が好きです');
ok(r.text.indexOf('夕顔の巻が好きなんだね') >= 0,
   'partial echo of preference: ' + r.text);

/* 2. 骨格スロット・語順 */
eq(S.generate(S.analyze('資料まだ作ってない')[0]),
   '資料をまだ作っていない', 'adverb mada separated from object');
eq(S.generate(S.analyze('健康診断の結果、まだ見てない')[0]),
   '健康診断の結果をまだ見ていない', 'adverb mada word order');
eq(S.analyze('私の好きな食べ物は何だっけ')[0].act, 'question',
   'wh complement with dakke is question');
eq(F.echoSafe(S.analyze('竿はお貸しします')[0]), false,
   'honorific nominal object not echoed');
eq(F.echoSafe(S.analyze('話は変わるけど')[0]), false,
   'connective clause not echoed');
var c22 = F.createController();
c22.greeting(); c22.userTurn('サクラです。よろしくね');
c22.userTurn('今日は天気の話をしよう');
r = c22.userTurn('話は変わるけど、猫を飼い始めた');
ok(r.text.indexOf('猫の話だね') >= 0 &&
   r.text.indexOf('話は変わるけどなんだね') < 0,
   'main clause entity after connective: ' + r.text);
r = c22.userTurn('資料まだ作ってない');
ok(r.text.indexOf('資料をまだ作っていないんだね') >= 0,
   'echo with corrected adverb order: ' + r.text);

/* 3. 定義主語フィラー除去と想起の部分一致 */
var c23 = F.createController();
c23.greeting(); c23.userTurn('あの、名前…ミオ');
c23.userTurn('えっと、旅行の話…かな');
r = c23.userTurn('あの、湯豆腐とは…豆腐を温めた、やつ');
eq(c23.view().facts['湯豆腐'], '豆腐を温めたやつ',
   'definition subject filler removed');
ok(!c23.view().facts['あの湯豆腐'], 'polluted definition key absent');
r = c23.userTurn('覚えてる？ 湯豆腐');
eq(r.plan.kind, 'recall-fact', 'recall after filler definition');
ok(r.text.indexOf('豆腐を温めたやつ') >= 0, 'recall definition text');
var c23b = F.createController();
c23b.greeting(); c23b.userTurn('ミオです');
c23b.state().facts['あの湯豆腐'] = '豆腐を温めたやつ';
r = c23b.userTurn('覚えてる？ 湯豆腐');
eq(r.plan.kind, 'recall-fact', 'partial match recalls polluted key');
ok(r.text.indexOf('「湯豆腐」') >= 0, 'recall display uses cleaned word');

/* 4. 好み想起の言い回し */
c23.userTurn('湯豆腐が好き、かも');
r = c23.userTurn('私の好きなもの、何だっけ');
eq(r.plan.kind, 'partner-like-answer', 'fragment like recall phrasing');
ok(r.text.indexOf('湯豆腐') >= 0, 'like recall answers remembered like');
r = c23.userTurn('私の好きな食べ物は何だっけ');
eq(r.plan.kind, 'partner-like-answer', 'dakke like recall phrasing');

/* 5. 要約材料の選択・整形 */
c23.userTurn('仕事は…事務、かな');
c23.userTurn('趣味は…写真、かな');
r = c23.userTurn('何の話、してたっけ…');
eq(r.plan.kind, 'summary', 'summary plan');
ok(r.text.indexOf('旅行') >= 0 && r.text.indexOf('湯豆腐') >= 0,
   'summary keeps topic and content: ' + r.text);
ok(r.text.indexOf('名前…ミオ') < 0 && r.text.indexOf('旅行の話…かな') < 0,
   'summary excludes name intro and fragment originals: ' + r.text);
var c24 = F.createController();
c24.greeting(); c24.userTurn('タクヤです'); c24.userTurn('仕事の話をしましょう');
c24.userTurn('血圧が高いと言われました');
c24.userTurn('竿はお貸しします');
r = c24.userTurn('何の話をしていましたか');
ok(r.text.indexOf('タクヤだ') < 0 && r.text.indexOf('お貸しをする') < 0,
   'summary excludes identity and broken generation: ' + r.text);
ok(r.text.indexOf('血圧') >= 0, 'summary keeps health content: ' + r.text);

/* 知識教師ラリー: 「話を戻すと、<本題>」は本題を処理する */
var c25 = F.createController();
c25.greeting(); c25.userTurn('アオイと申します'); c25.userTurn('山の話をいたしましょうか');
r = c25.userTurn('話を戻すと、高山植物とは、高い山にだけ咲く植物のことです');
ok(r.plan.kind !== 'topic-return' && r.plan.kind !== 'topic-return-none',
   'return prefix with content processes content: ' + r.plan.kind);
eq(c25.view().facts['高山植物'], '高い山にだけ咲く植物のこと',
   'definition after return prefix learned with clean key');
r = c25.userTurn('話を戻すと、覚えていますか。高山植物とは何ですか');
eq(r.plan.kind, 'recall-fact', 'recall after return prefix');
r = c25.userTurn('話を戻すと');
ok(r.plan.kind === 'topic-return' || r.plan.kind === 'topic-return-none',
   'bare return still topic return: ' + r.plan.kind);


/* 知識教師残課題: 訂正接頭句・場所想起・likes汚染・約束・再言及抑制 */
var c26 = F.createController();
c26.greeting(); c26.userTurn('アオイと申します'); c26.userTurn('山の話がいいです');
c26.userTurn('話を戻すと、昨日は車山に行きました');
r = c26.userTurn('話を戻すと、すみません、車山ではなく霧ヶ峰でした');
ok(r.plan.kind !== 'apology', 'correction after return prefix not apology: '+r.plan.kind);
r = c26.userTurn('昨日どこへ行ったか覚えていますか');
ok(r.text.indexOf('霧ヶ峰') >= 0 && r.text.indexOf('車山') < 0,
   'place recall returns corrected place: ' + r.text);
c26.userTurn('話を戻すと、温泉も好きです');
ok(c26.view().likes.indexOf('話') < 0, 'likes excludes generic hanashi');
c26.userTurn('温泉まんじゅうは黒糖味が好きです');
ok(c26.view().likes.indexOf('黒糖味') < 0, 'likes excludes flavour attribute');
r = c26.userTurn('今度、温泉まんじゅうを持ってくるね');
eq(r.plan.kind, 'promise-accept', 'future bring promise captured');
ok(c26.view().commitments.some(function(c){return /温泉まんじゅう/.test(c.text);}),
   'promise commitment stored');
var c27 = F.createController();
c27.greeting(); c27.userTurn('タクヤです'); c27.userTurn('山の話をしましょう');
c27.userTurn('山の空気は冷たくて気持ちいいです');
c27.userTurn('仕事は事務です'); c27.userTurn('趣味は写真です');
c27.userTurn('天気は晴れです'); c27.userTurn('お茶を飲みました');
r = c27.userTurn('山の空気は冷たくて気持ちいいです');
ok(r.plan.kind !== 'recall-reference', 'repeated exact utterance not recall-reference: '+r.plan.kind);
ok(typeof c27.view().groundLive === 'number', 'view exposes groundLive count');

/* 次課題: 話題汚染・質問頻度・復唱表面・要約偏り */
var c28 = F.createController();
c28.greeting(); c28.userTurn('アオイと申します');
c28.userTurn('山の話をいたしましょうか');
c28.userTurn('ところで、星空の話をしよう');
r = c28.userTurn('話を戻すと、星空が好きです');
ok(c28.view().topicStack.every(function(t){return ['戻す','昨夜','山の話'].indexOf(t.topic)<0;}),
   'topic stack not contaminated by discourse/time: '+JSON.stringify(c28.view().topicStack));
ok(r.text.indexOf('戻すが好き') < 0, 'echo excludes discourse prefix: '+r.text);
r = c28.userTurn('話を戻すと、昨夜は流れ星を見ました');
ok(c28.view().topicStack.every(function(t){return t.topic!=='昨夜'&&t.topic!=='戻す';}),
   'time word not pushed as subtopic');
ok(r.text.indexOf('話を戻すと見た') < 0, 'echo surface clean of prefix: '+r.text);
c28.userTurn('星空と温泉が好きです');
ok(c28.view().likes.indexOf('星空')>=0 && c28.view().likes.indexOf('温泉')>=0,
   'coordination likes both remembered: '+c28.view().likes);
r = c28.userTurn('無事に帰ってきました');
ok(r.text.indexOf('帰ってきまを') < 0, 'masu stem echo absent: '+r.text);
r = c28.userTurn('雨の日は家で地図を眺めます');
ok(r.text.indexOf('眺めますだ') < 0 && r.text.indexOf('眺めますなんだ') < 0,
   'polite clause copula echo absent: '+r.text);
/* 質問頻度: 連続主張で毎回は質問しない */
var c29 = F.createController();
c29.greeting(); c29.userTurn('タクヤです'); c29.userTurn('映画');
var qCount = 0;
['昨日、京都に行ったんだ','今日は現場でした','来月、北海道へ行きます',
 '昼食は味噌ラーメンでした','休みは釣りです','飛行機は苦手です'].forEach(function(t){
  if (/[？?]/.test(c29.userTurn(t).text)) qCount++;
});
ok(qCount <= 3, 'follow-up question budget: '+qCount+'/6');
/* 要約: 約束と訂正を落とさず、接頭句を出さない */
var c30 = F.createController();
c30.greeting(); c30.userTurn('アオイと申します'); c30.userTurn('山の話をしましょう');
c30.userTurn('山小屋のカレーが好きです');
c30.userTurn('話を戻すと、昨日は車山に行きました');
c30.userTurn('話を戻すと、すみません、車山ではなく霧ヶ峰でした');
c30.userTurn('今度、温泉まんじゅうを持ってくるね');
r = c30.userTurn('何の話をしていましたか');
ok(r.text.indexOf('話を戻すと') < 0, 'summary excludes discourse prefix: '+r.text);
ok(r.text.indexOf('霧ヶ峰') >= 0, 'summary keeps corrected material: '+r.text);
ok(r.text.indexOf('温泉まんじゅう') >= 0, 'summary keeps commitment: '+r.text);


/* 次課題: 要約意味重複・好みカテゴリ・修復遮り・条件節 */
var c31 = F.createController();
c31.greeting(); c31.userTurn('アオイと申します');
c31.userTurn('山の話をいたしましょうか');
c31.userTurn('ケルンとは、石を積んで作る道しるべのことです');
c31.userTurn('霧の日はケルンが頼りです');
c31.userTurn('昨日は温泉に入りました');
c31.userTurn('星空が好きです');
r = c31.userTurn('何の話をしていましたか');
ok(!(/ケルンのこと/.test(r.text) && /ケルンが頼り/.test(r.text)),
   'summary semantic dedup on ケルン: '+r.text);
var c32 = F.createController();
c32.greeting(); c32.userTurn('咲琴と申します');
c32.userTurn('辛口が好きです');
r = c32.userTurn('私の好きな食べ物は何ですか');
ok(/食べ物そのものはまだ聞いてないけど/.test(r.text) &&
   /辛口が好きって言ってたね/.test(r.text),
   'food question cites taste inference without inventing item: '+r.text);
c32.userTurn('カレーが好きです');
r = c32.userTurn('私の好きな食べ物は何ですか');
ok(/カレー/.test(r.text) && r.text.indexOf('辛口') < 0,
   'food question answers food like only: '+r.text);
eq(F.likeCategory('夕顔の巻'), 'book', 'like category book');
eq(F.likeQuestionCategory('私の好きな食べ物は何ですか'), 'food',
   'like question category food');
var c33 = F.createController();
c33.greeting(); c33.userTurn('咲琴と申します');
c33.userTurn('源氏物語の話をいたしましょうか');
r = c33.userTurn('光源氏の母の、儚い美しさが心に残ります');
eq(r.plan.kind, 'receive-assert', 'safe assert not blocked by repair');
ok(r.text.indexOf('心の話') < 0, 'safe entity is not generic 心: '+r.text);
r = c33.userTurn('でも日焼けが心配');
eq(r.plan.kind, 'receive-assert', 'worry assert received');
ok(/日焼け/.test(r.text), 'worry entity mentioned: '+r.text);
r = c33.userTurn('晴れたら洗濯物を外に干したい');
ok(r.text.indexOf('晴れたら') === 0 &&
   r.text.indexOf('外に晴れたら') < 0,
   'conditional word order preserved: '+r.text);

/* 継続ループ: 教示誤学習・free義務・好みカテゴリ文脈・安全主張境界 */
var c34 = F.createController();
c34.greeting(); c34.userTurn('テストです');
r = c34.userTurn('人生って旅みたいなものだね');
ok(!c34.view().facts['人生'], 'simile not learned as fact');
r = c34.userTurn('ケルンとは石積みのことです');
eq(c34.view().facts['ケルン'], '石積みのこと', 'real definition still learned');
var c35 = F.createController();
c35.greeting(); c35.userTurn('テストです');
c35.userTurn('食べ物ではモンブランが好きです');
eq(c35.view().likeCategories['モンブラン'], 'food',
   'like category context retained (food)');
r = c35.userTurn('私の好きな食べ物は何だっけ？');
ok(/モンブラン/.test(r.text), 'unknown-string food like recalled: '+r.text);
var c36 = F.createController();
c36.greeting(); c36.userTurn('テストです');
c36.userTurn('好きな飲み物はルイボスです');
eq(c36.view().likeCategories['ルイボス'], 'drink',
   'explicit like statement category retained');
r = c36.userTurn('私の好きな飲み物は何だっけ？');
ok(/ルイボス/.test(r.text), 'explicit drink like recalled: '+r.text);
var c37 = F.createController();
c37.greeting(); c37.userTurn('テストです');
r = c37.userTurn('私の好きな食べ物は何だっけ？');
ok(c37.view().obligations.some(function(o){return o.expects==='free';}),
   'unknown category like question leaves obligation');
r = c37.userTurn('モンブラン');
eq(c37.view().likeCategories['モンブラン'], 'food',
   'short answer to category question retained');
ok(c37.view().topicStack.length === 0,
   'short like answer not pushed as topic');
/* free義務: 話題転換・質問は答えでなく、秘密は辞退、詳細は答え */
function freeCase(answer) {
  var c = F.createController();
  c.greeting(); c.userTurn('テストです');
  c.userTurn('昨日山へ行きました'); c.userTurn('頂上まで登りました');
  return { c: c, r: c.userTurn(answer) };
}
var fc = freeCase('ところで、猫が好きです');
eq(fc.r.verdict.verdict, 'unaddressed', 'topic shift does not discharge free');
ok(fc.c.view().obligations.length > 0, 'free obligation remains after shift');
fc = freeCase('何の話だっけ？');
eq(fc.r.verdict.verdict, 'unaddressed', 'question does not discharge free');
fc = freeCase('それは秘密です');
eq(fc.r.verdict.verdict, 'declined', 'secret is declined, not match');
fc = freeCase('頂上で朝焼けを見ました');
eq(fc.r.verdict.verdict, 'match', 'detail proposition discharges free');
/* 安全主張境界 */
var c38 = F.createController();
c38.greeting(); c38.userTurn('テストです');
r = c38.userTurn('雨の音が心に残ります');
eq(r.plan.kind, 'receive-assert', 'rain sound assert received');
ok(/雨の音/.test(r.text), 'rain sound entity mentioned: '+r.text);
r = c38.userTurn('量子の月が青く歌います');
ok(r.text.indexOf('青くを歌う') < 0, 'adverbial object not echoed: '+r.text);
r = c38.userTurn('あいうえおがかきくけこです');
ok(r.text.indexOf('いうえお') < 0, 'hiragana nonsense not entity: '+r.text);

/* 質問回答材料: 自己状態・能力・意見・方法・正直な不明 */
var c39 = F.createController();
c39.greeting(); c39.userTurn('テストです');
eq(c39.userTurn('元気ですか？').plan.kind, 'self-state-answer', 'self state q');
eq(c39.userTurn('日本語が話せますか？').plan.kind, 'capability-answer', 'capability q');
eq(c39.userTurn('この映画はどうですか？').plan.kind, 'opinion-answer', 'opinion q');
r = c39.userTurn('どうすれば上手になりますか？');
eq(r.plan.kind, 'howto-answer', 'howto q');
ok(r.text.indexOf('どうすれば上手のこと') < 0, 'howto entity clean: '+r.text);
eq(c39.userTurn('近くに駅はありますか？').plan.kind, 'unknown-answer', 'exist unknown q');
eq(c39.userTurn('明日は休みですか？').plan.kind, 'copula-answer', 'copula yesno schedule q');
eq(c39.userTurn('ゾルトラークって何？').plan.kind, 'learn-ask', 'unknown word still learn-ask');


/* teacher2 課題: ます語幹汚染・likes汎用・小話題・コピュラyesno */
var c40 = F.createController();
c40.greeting(); c40.userTurn('ウミです'); c40.userTurn('パンの話');
r = c40.userTurn('無事に焼けました');
ok(r.text.indexOf('焼けま') < 0, 'masu stem not echoed: ' + r.text);
r = c40.userTurn('話を戻すと、昨日は窯を温めました');
ok(c40.view().topicStack.every(function (t) {
  return t.topic.indexOf('温めま') < 0;
}), 'masu stem not topic: ' + JSON.stringify(c40.view().topicStack));
r = c40.userTurn('仕事はパン職人です');
ok(c40.view().topicStack.every(function (t) { return t.topic !== '仕事'; }),
   'compound mention does not push subtopic 仕事');
c40.userTurn('塩パンが好きです');
c40.userTurn('パンと海が好きです');
c40.userTurn('あんパンが好きです');
ok(c40.view().likes.indexOf('パン') < 0,
   'generic like パン not stored beside specifics: ' + c40.view().likes);
ok(c40.view().likes.indexOf('塩パン') >= 0 &&
   c40.view().likes.indexOf('あんパン') >= 0, 'specific likes kept');
r = c40.userTurn('私の好きな食べ物は何だっけ');
ok(r.text.indexOf('塩パンとあんパン') >= 0 &&
   r.text.indexOf('塩パンとパン') < 0, 'food recall no generic: ' + r.text);
eq(c40.userTurn('あなたは学生ですか？').plan.kind, 'copula-answer',
   'self-role copula q');
r = c40.userTurn('これはパンですか？');
eq(r.plan.kind, 'copula-answer', 'demonstrative copula q');
ok(r.text.indexOf('見えない') >= 0, 'demonstrative honest: ' + r.text);
eq(c40.userTurn('彼は先生ですか？').plan.subtype, 'third-person',
   'third person copula q');
eq(c40.userTurn('今日はいい天気ですか？').plan.subtype, 'weather-schedule',
   'weather copula q');
eq(c40.userTurn('それは本当ですか？').plan.subtype, 'truth',
   'truth copula q');
r = c40.userTurn('何の話をしてたっけ');
ok(r.text.indexOf('仕事→') < 0 && r.text.indexOf('→仕事') < 0,
   'summary path no non-subtopic entity: ' + r.text);

/* --- unknown-answer / gratitude / energy invitation / episodic place --- */
var c41 = F.createController(); c41.greeting();
c41.userTurn('ソラと申します'); c41.userTurn('星の話をいたしましょうか');
eq(c41.userTurn('駅はどこですか').plan.kind, 'unknown-answer',
   'wh place q does not recall topic ground');
ok(c41.userTurn('いくらですか').text.indexOf('値段') >= 0,
   'price q named as price');
ok(c41.userTurn('何時に始まりますか').text.indexOf('時刻') >= 0,
   'time q named as time');
ok(c41.userTurn('大丈夫。ありがとう').text.indexOf('無理しないで') >= 0,
   'wellbeing thanks context');
ok(c41.userTurn('助かったよ、ありがとう').text.indexOf('役に立てて') >= 0,
   'helped thanks context');
eq(c41.userTurn('ありがとう').text, 'どういたしまして。', 'plain thanks');
c41.userTurn('温かいココアが好きです');
r = c41.userTurn('私の好きな飲み物は何ですか');
ok(r.text.indexOf('ココア') >= 0, 'drink category recall: ' + r.text);
ok(c41.view().likes.filter(function (l) { return /ココア/.test(l); }).length === 1,
   'modified/bare like dedup: ' + c41.view().likes);
var c42 = F.createController(); c42.greeting();
c42.userTurn('アオイだよ'); c42.userTurn('山の話');
for (var ei = 0; ei < 90; ei++) c42.userTurn('今日は山を歩きました');
ok(c42.view().stats.energy >= 30,
   'energy does not drain to decline in long rally: ' + c42.view().stats.energy);
eq(c42.userTurn('今度の日曜、一緒に海へ行きませんか').plan.kind,
   'invitation-accept', 'future invitation accepted after long rally');
var c43 = F.createController(); c43.greeting();
c43.userTurn('ソラと申します'); c43.userTurn('星の話');
c43.userTurn('昨日は天文台へ行きました');
for (var pi = 0; pi < 60; pi++) c43.userTurn('今夜は星がきれいです');
r = c43.userTurn('昨日どこへ行ったか覚えていますか');
ok(r.text.indexOf('天文台') >= 0, 'episodic place survives ground cap: ' + r.text);


/* --- situational yesno / nested relative echo --- */
var c44 = F.createController(); c44.greeting();
c44.userTurn('タロウです'); c44.userTurn('私は学生です');
eq(c44.userTurn('私は学生ですか？').plan.kind, 'recall-answer',
   'partner attribute yesno from ground');
eq(c44.userTurn('私は先生ですか？').plan.kind, 'copula-answer',
   'partner attribute mismatch not recalled');
c44.userTurn('今日は休みです');
eq(c44.userTurn('今日は休みですか？').plan.kind, 'recall-answer',
   'schedule yesno same time from ground');
r = c44.userTurn('明日も休みですか？');
eq(r.plan.kind, 'copula-answer', 'schedule yesno different time unknown');
ok(r.text.indexOf('明日の休み') >= 0 && r.text.indexOf('も休み') < 0,
   'schedule wording no mo contamination: ' + r.text);
c44.userTurn('近くに駅があります');
eq(c44.userTurn('近くに駅はありますか？').plan.kind, 'recall-answer',
   'exist yesno same entity recalled');
eq(c44.userTurn('近くに病院はありますか？').plan.kind, 'unknown-answer',
   'exist yesno place-only match not recalled');
r = c44.userTurn('明日は雨が降りますか？');
ok(r.plan.wh === 'situational' && r.text.indexOf('明日の天気') >= 0,
   'weather forecast situational named: ' + r.text);
r = c44.userTurn('山は寒いですか？');
ok(r.plan.wh === 'situational' && r.text.indexOf('山が寒いかどうか') >= 0,
   'property situational named: ' + r.text);
c44.userTurn('コーヒーが好きです');
r = c44.userTurn('コーヒーは好きですか？');
ok(r.text.indexOf('そっちが好き') >= 0 || r.text.indexOf('タロウさんが好き') >= 0,
   'like yesno acknowledges partner like: ' + r.text);


/* --- unknown remaining safe subset / double nested --- */
var c45 = F.createController(); c45.greeting();
r = c45.userTurn('明日は晴れますか？');
ok(r.plan.wh === 'situational' && r.text.indexOf('明日の天気') >= 0,
   'weather verb situational: ' + r.text);
r = c45.userTurn('彼は明日来ますか？');
ok(r.plan.wh === 'third-action' && r.text.indexOf('彼が明日') >= 0,
   'third person action named: ' + r.text);
r = c45.userTurn('この本は面白いですか？');
ok(r.plan.wh === 'opinion' && r.text.indexOf('この本') >= 0,
   'opinion property named: ' + r.text);
r = c45.userTurn('この店は開いていますか？');
ok(r.plan.wh === 'open' && r.text.indexOf('開いているかどうか') >= 0,
   'open state not existence: ' + r.text);
r = c45.userTurn('駅まで歩いて行けますか？');
ok(r.plan.wh === 'route' && r.text.indexOf('駅ままで') < 0,
   'route potential named: ' + r.text);
r = c45.userTurn('彼は日本語を話せますか？');
ok(r.plan.wh === 'third-action', 'third person ability not capability: ' + r.text);
r = c45.userTurn('あなたは明日忙しいですか？');
eq(r.plan.kind, 'self-state-answer', 'addressee busy is self state');
r = c45.userTurn('祖母が編んだ帽子をかぶった子供が公園で遊んだ');
ok(r.text.indexOf('祖母が編んだ帽子をかぶった子供が公園で遊んだ') >= 0,
   'double nested relative echo intact: ' + r.text);


/* --- 貢献層（会話品質の骨格） --- */
var cQ = F.createController(); cQ.greeting();
cQ.userTurn('タクヤです'); cQ.userTurn('仕事の話をしましょう');
r = cQ.userTurn('今日は現場でした。疲れました');
ok(r.text.indexOf('お疲れさま') >= 0, 'empathy for fatigue: ' + r.text);
r = cQ.userTurn('来月、北海道へ行きます');
ok(r.text.indexOf('楽しみにしてる') >= 0 &&
   r.text.indexOf('どうなった') < 0,
   'specific future question, no past follow-up: ' + r.text);
ok(F.contribution.affectOf('腰が痛いです').valence < 0,
   'affect judge negative');
ok(F.contribution.specificQuestion(cQ.state(), 'ブラックバスが好きです',
   null, 'ブラックバス').text.indexOf('どこが一番好き') >= 0,
   'specific like question');
var cQ2 = F.createController(); cQ2.greeting();
cQ2.userTurn('アオイです'); cQ2.userTurn('山の話をしましょう');
var sawDisclosure = false;
['昨日は霧ヶ峰に行きました','温泉が好きです','星空も好きです',
 '週に三回、山に登ります','雲海を見ました'].forEach(function (x) {
  var rr = cQ2.userTurn(x);
  if (rr.text.indexOf('ぼくは') >= 0) sawDisclosure = true;
});
ok(sawDisclosure, 'self-disclosure card appears for contribution balance');
ok(F.contribution.SELF_CARDS.length >= 10, 'self cards present');

console.log('foundation.test.js: ' + n + ' assertions passed');
