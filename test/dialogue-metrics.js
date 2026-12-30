/* dialogue-metrics.js — 会話品質指標（GAP_DESIGN ギャップ6）。
   回帰検知用。指標に最適化しない（Goodhart回避）。
   使い方: node test/dialogue-metrics.js [--record] */
'use strict';
var F = require('../foundation.js');
var scenarios = require('./scenarios.js');

var totals = { turns: 0, obligationsAdded: 0, obligationsDischarged: 0,
  repairObligations: 0, repairDischarged: 0, questions: 0, repeats: 0,
  fallback: 0, confirm: 0, groundGrowth: 0, secondPartTotal: 0,
  secondPartCovered: 0, failures: [] };

scenarios.forEach(function (sc) {
  var c = F.createController();
  c.greeting();
  totals.obligationsAdded++; /* greeting の name 義務 */
  var seenQuestions = {};
  var groundBefore = 0;
  sc.turns.forEach(function (t, i) {
    var r = c.userTurn(t);
    totals.turns++;
    r.effects.forEach(function (e) {
      if (e.type === 'obligation-added') {
        totals.obligationsAdded++;
        if (e.expects === 'confirm' || e.expects === 'definition')
          totals.repairObligations++;
      }
      if (e.type === 'obligation-discharged') {
        totals.obligationsDischarged++;
        if (e.expects === 'confirm' || e.expects === 'definition')
          totals.repairDischarged++;
      }
    });
    if (/[？?]$/.test(r.text.trim()) || r.plan.question) {
      totals.questions++;
      if (seenQuestions[r.text]) totals.repeats++;
      seenQuestions[r.text] = true;
    }
    if (r.plan.kind === 'fallback') totals.fallback++;
    if (r.plan.kind === 'confirm-ambiguity') totals.confirm++;
    var types = r.acts.map(function (a) { return a.type; });
    if (types.some(function (x) {
      return ['invitation', 'promise', 'offer', 'request'].indexOf(x) >= 0;
    })) {
      totals.secondPartTotal++;
      if (r.plan.kind !== 'fallback') totals.secondPartCovered++;
    }
    var exp = sc.expectPlan && sc.expectPlan[i];
    if (exp && r.plan.kind !== exp)
      totals.failures.push(sc.name + ' turn' + i + ': plan ' +
        r.plan.kind + ' != ' + exp + ' (' + t + ' -> ' + r.text + ')');
    var inc = sc.expectIncludes && sc.expectIncludes[i];
    if (inc && r.text.indexOf(inc) < 0)
      totals.failures.push(sc.name + ' turn' + i + ': reply lacks ' + inc);
  });
  totals.groundGrowth += c.view().commonGround.length - groundBefore;
});

function ratio(a, b) { return b ? a / b : 1; }
var metrics = {
  scenarios: scenarios.length,
  turns: totals.turns,
  adjacencyCompletion: +ratio(totals.obligationsDischarged,
    totals.obligationsAdded).toFixed(3),
  repairSuccess: +ratio(totals.repairDischarged,
    totals.repairObligations).toFixed(3),
  questionRepeatRate: +ratio(totals.repeats, totals.questions).toFixed(3),
  fallbackRate: +ratio(totals.fallback, totals.turns).toFixed(3),
  confirmRate: +ratio(totals.confirm, totals.turns).toFixed(3),
  secondPartCoverage: +ratio(totals.secondPartCovered,
    totals.secondPartTotal).toFixed(3),
  groundGrowth: totals.groundGrowth,
};
console.log('シナリオ ' + metrics.scenarios + '件 / ターン ' + metrics.turns);
console.log('隣接ペア完了率 ' + metrics.adjacencyCompletion +
  '  修復成功率 ' + metrics.repairSuccess +
  '  質問繰り返し率 ' + metrics.questionRepeatRate);
console.log('フォールバック率 ' + metrics.fallbackRate +
  '  確認発火率 ' + metrics.confirmRate +
  '  act第二部カバー率 ' + metrics.secondPartCoverage +
  '  共通基盤成長 +' + metrics.groundGrowth);

var bad = [];
if (totals.failures.length) bad = bad.concat(totals.failures);
if (metrics.questionRepeatRate > 0) bad.push('質問繰り返し率 > 0');
if (metrics.confirmRate > 0.1 + 1 / metrics.turns) bad.push('確認発火率 > 0.1');
if (metrics.secondPartCoverage < 1) bad.push('act第二部カバー率 < 1');
if (metrics.groundGrowth <= 0) bad.push('共通基盤が成長していない');

if (process.argv.indexOf('--record') >= 0) {
  var fs = require('fs'), path = require('path');
  var line = '| ' + new Date().toISOString().slice(0, 10) + ' | ' +
    metrics.scenarios + ' | ' + metrics.turns + ' | ' +
    metrics.adjacencyCompletion + ' | ' + metrics.repairSuccess + ' | ' +
    metrics.questionRepeatRate + ' | ' + metrics.fallbackRate + ' | ' +
    metrics.confirmRate + ' | ' + metrics.secondPartCoverage + ' | +' +
    metrics.groundGrowth + ' |\n';
  var file = path.join(__dirname, '..', 'METRICS.md');
  if (!fs.existsSync(file))
    fs.writeFileSync(file, '# METRICS.md — 会話品質指標の履歴\n\n' +
      '回帰検知用（GAP_DESIGN ギャップ6）。指標に最適化しない。\n\n' +
      '| 日付 | シナリオ | ターン | 隣接ペア完了 | 修復成功 | 質問繰り返し | ' +
      'フォールバック | 確認発火 | 第二部カバー | 共通基盤成長 |\n' +
      '|---|---|---|---|---|---|---|---|---|---|\n');
  fs.appendFileSync(file, line);
  console.log('METRICS.md に追記しました');
}
if (bad.length) {
  console.error('FAIL:\n' + bad.join('\n'));
  process.exit(1);
}
console.log('dialogue-metrics: all thresholds OK');
