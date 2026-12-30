/* judges.test.js — 小判定機アンサンブルのテスト（Node）。
   実行: node test/judges.test.js */
'use strict';
const assert = require('assert');
const J = require('../judges.js');
const F = require('../foundation.js');

let n = 0;
function ok(cond, msg) { assert.ok(cond, msg); n++; }

(async () => {
  const rule = J.createEnsemble();
  ok(!rule.hasEmbedding, 'rule-only default');

  const r1 = await rule.judge('すごいね', {});
  ok(r1.combined.act === 'praise', 'praise act');
  ok(r1.votes.length === 6, 'six rule judges vote');
  ok(r1.votes.every(v => typeof v.confidence === 'number'), 'confidences numeric');

  const r2 = await rule.judge('咲琴と申します', {});
  ok(r2.combined.act === 'assert', 'known rule miss: 申します→assert (embedding target)');

  /* AnswerJudge は義務文脈で答えを判定する */
  const r3 = await rule.judge('ラーメン', { pending: { expects: 'topic', options: null } });
  const ans = r3.votes.find(v => v.judge === 'AnswerJudge');
  ok(ans && ans.label !== 'no-obligation', 'answer judge uses pending obligation');

  /* 埋め込み判定機は embedFn 注入で差し替え可能（モックで検証） */
  const mockEmbed = async (texts) => texts.map(t => {
    /* 「申します/はじめまして」系を greeting 方向へ寄せる玩具埋め込み */
    const g = /申します|はじめまして|こんにちは|おはよう/.test(t) ? 1 : 0;
    const q = /ですか|ますか|何|どこ/.test(t) ? 1 : 0;
    return [g, q, 0.1];
  });
  const both = J.createEnsemble({ embedFn: mockEmbed });
  ok(both.hasEmbedding, 'embedding ensemble');
  const r4 = await both.judge('咲琴と申します', {});
  const emb = r4.votes.find(v => v.judge === 'EmbeddingActJudge');
  ok(emb && emb.label === 'greeting', 'embedding judge says greeting');
  ok(r4.combined.disagree === true, 'disagreement surfaced, not hidden');

  /* 評価ハーネス */
  const ev = await J.evaluateAct(rule);
  ok(ev.n === 26 && ev.correct >= 20, 'rule-only act accuracy baseline: ' + ev.correct + '/' + ev.n);
  console.log('rule-only act accuracy:', ev.correct + '/' + ev.n,
    '(' + Math.round(ev.accuracy * 100) + '%)');
  ev.rows.filter(r => !r.ok).forEach(r =>
    console.log('  NG', r.text, r.gold, '->', r.pred));

  /* --- margin: 単独投票では null（全員一致に見せない） --- */
  ok(r1.combined.margin === null && r1.combined.singleVoter === true &&
     r1.combined.voters === 1, 'single voter margin is null');
  ok(r4.combined.margin !== null && r4.combined.voters === 2,
     'two voters have a real margin');

  /* --- 1. 投票カード注入: 応答が投票 act で決まる --- */
  const c1 = F.createController(); c1.greeting();
  const inj = await both.judge('咲琴と申します', { controller: c1 });
  /* 義務優先: 名前義務の下では「咲琴と申します」は名前の答え。
     埋め込みの greeting 投票より義務解釈が先に立つ。 */
  ok(inj.combined.obligationFirst &&
     inj.combined.obligationFirst.value === '咲琴',
     'obligation-first interpretation wins over act vote');
  ok(inj.skeletons[0] === inj.card, 'skeletons head is voted card');
  const repAmb = c1.userTurn('咲琴と申します', { injected: inj });
  ok(repAmb.plan.kind === 'name-learned' &&
     c1.view().userName === '咲琴',
     'name obligation discharged by formula, got ' + repAmb.plan.kind);
  /* 明確な投票カード（act 修正済み）を注入すると応答がそれで決まる */
  const c1c = F.createController(); c1c.greeting();
  c1c.userTurn('ひできです'); /* 名前義務を解消してから注入を試す */
  const card = JSON.parse(JSON.stringify(inj.card));
  card.actRule = card.act; card.act = 'greeting';
  card.actCorrectedBy = 'ensemble';
  const rep1 = c1c.userTurn('こんにちは', { injected: {
    card, skeletons: [card],
    combined: { act: 'greeting', ambiguous: false, margin: 0.5, voters: 2 },
    votes: inj.votes } });
  ok(rep1.plan.kind === 'greeting',
     'injected greeting act drives greeting plan, got ' + rep1.plan.kind);
  ok(rep1.effects.some(e => e.type === 'judge-injected'),
     'injection recorded in effects');
  const c1b = F.createController(); c1b.greeting();
  const rep1b = c1b.userTurn('咲琴と申します'); /* 注入なしでも義務優先 */
  ok(rep1b.plan.kind === 'name-learned' && c1b.view().userName === '咲琴',
     'obligation-first works without injection too');

  /* --- 2. 義務優先順位の統一: AnswerJudge は最後の義務を見る --- */
  const c2 = F.createController(); c2.greeting(); /* name 義務 */
  const g = await rule.judge('こんにちは', { controller: c2 });
  c2.userTurn('こんにちは', { injected: g }); /* topic 義務が追加される */
  ok(c2.pending() && c2.pending().expects === 'topic',
     'foundation pending is latest (topic), not oldest (name)');
  const rAns = await rule.judge('好きな食べ物', { controller: c2 });
  const ans2 = rAns.votes.find(v => v.judge === 'AnswerJudge');
  ok(/expects=topic/.test(ans2.detail),
     'AnswerJudge sees same obligation as foundation: ' + ans2.detail);
  ok(ans2.label === 'match', 'keyword matches topic obligation');

  /* --- 3. RepairJudge -> 聞き返し、義務 mismatch に数えない --- */
  const c3 = F.createController(); c3.greeting();
  c3.userTurn('咲琴と申します'); c3.userTurn('源氏物語の話をいたしましょうか');
  const rSafe = await rule.judge('光源氏の母の、儚い美しさが心に残ります',
                                { controller: c3 });
  ok(rSafe.votes.find(v => v.judge === 'RepairJudge').label === 'ok',
     'safe declarative assert is not repair');
  const repSafe = c3.userTurn('光源氏の母の、儚い美しさが心に残ります',
                           { injected: rSafe });
  ok(repSafe.plan.kind === 'receive-assert',
     'safe assert received, got ' + repSafe.plan.kind);
  const c3b = F.createController(); c3b.greeting();
  c3b.userTurn('咲琴と申します'); c3b.userTurn('源氏物語の話をいたしましょうか');
  const beforeB = c3b.pending();
  const rRep = await rule.judge('謎の概念の断片',
                                { controller: c3b });
  ok(rRep.votes.find(v => v.judge === 'RepairJudge').label === 'repair',
     'repair judge fires on unknown fragment');
  const rep3 = c3b.userTurn('謎の概念の断片',
                           { injected: rRep });
  ok(rep3.plan.kind === 'repair-clarify',
     'repair signal becomes clarification, got ' + rep3.plan.kind);
  ok(/詳しく教えて/.test(rep3.text), 'clarification asks for more detail');
  ok(beforeB.attempts === 0 && beforeB.status === 'open',
     'pending obligation not penalized as mismatch');
  ok(rep3.effects.some(e => e.type === 'obligation-suspended-repair'),
     'suspension recorded');

  /* 安全主張境界: 雨の音は受け止め、未知の長いひらがな列は実体にしない */
  const rRain = await rule.judge('雨の音が心に残ります', { controller: c3 });
  ok(rRain.votes.find(v => v.judge === 'RepairJudge').label === 'ok',
     'rain-sound declarative is safe assert');
  ok(F.isSafeAssert(null, '雨の音が心に残ります',
     require('../skeleton.js').analyze('雨の音が心に残ります'), []),
     'isSafeAssert shared boundary (rain)');
  ok(!F.isSafeAssert(null, 'あいうえおがかきくけこです',
     require('../skeleton.js').analyze('あいうえおがかきくけこです'), []),
     'isSafeAssert rejects hiragana nonsense entity');

  console.log('judges.test.js: ' + n + ' assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
