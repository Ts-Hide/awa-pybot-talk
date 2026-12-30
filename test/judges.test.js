/* judges.test.js — 小判定機アンサンブルのテスト（Node）。
   実行: node test/judges.test.js */
'use strict';
const assert = require('assert');
const J = require('../judges.js');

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

  console.log('judges.test.js: ' + n + ' assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
