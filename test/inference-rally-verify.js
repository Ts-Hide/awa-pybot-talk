/* inference-rally-verify.js — 推論とずれ検出の長期ラリー検証
   実行: node test/inference-rally-verify.js
   教師3人＋ペルソナ3件＋咲琴のログから相手発話を抽出し再実行。
   各ターンで infer(state) の前提実在・品目捏造なし・確信度上限と、
   detectMisalignment(state, text) の信号を監査する。
   注意: inference.js のずれ検出は foundation 本体に未接続（信号のみ）。
   foundation 内蔵の推論発火は味属性引用（R1相当）として返答で数える。 */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('../foundation.js');
const J = require('../judges.js');
const I = require('../inference.js');

const LOGS = [
  ['アオイ', 'knowledge_teacher_rally.txt'],
  ['ウミ', 'knowledge_teacher2_rally.txt'],
  ['ソラ', 'knowledge_teacher3_rally.txt'],
  ['タクヤ', 'persona_terse_rally.txt'],
  ['ミオ', 'persona_fragment_rally.txt'],
  ['サクラ', 'persona_topicjump_rally.txt'],
  ['咲琴', 'sakikoto_judges_rally_v10.txt'],
];

function utterances(speaker, file) {
  const txt = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  return txt.split('\n')
    .filter(l => l.startsWith(speaker + ': '))
    .map(l => l.slice(speaker.length + 2));
}

function auditInference(state, inf) {
  const problems = [];
  if (!inf.premises || !inf.premises.length) problems.push('no-premises');
  if (inf.confidence > 0.9) problems.push('confidence>0.9');
  for (const p of inf.premises || []) {
    if (p.type === 'like' && !(state.profile.likes || []).includes(p.ref))
      problems.push('premise-like-missing:' + p.ref);
    if (p.type === 'fact' && !(state.facts && state.facts[p.ref]))
      problems.push('premise-fact-missing:' + p.ref);
    if (p.type === 'episodic') {
      const n = (state.episodicPlaces || [])
        .filter(x => x.place === p.ref).length;
      if (n < 2) problems.push('premise-place-count:' + p.ref + '=' + n);
    }
  }
  const obj = inf.conclusion.object;
  if (obj !== null && obj !== undefined) {
    const refs = (inf.premises || []).map(p => p.ref);
    const ok = refs.includes(obj) ||
      refs.some(r => r.length > obj.length && r.endsWith(obj));
    if (!ok) problems.push('fabricated-object:' + obj);
  }
  if (inf.conclusion.attribute &&
      !(state.profile.likes || []).includes(inf.conclusion.attribute))
    problems.push('fabricated-attribute:' + inf.conclusion.attribute);
  return problems;
}

(async () => {
  const totals = { turns: 0, infTurns: 0, infCount: 0, byRule: {},
    problems: [], misalign: {}, misalignExamples: [],
    tasteFired: 0, tasteBad: [], distinct: new Set() };
  for (const [speaker, file] of LOGS) {
    const utts = utterances(speaker, file);
    const c = F.createController();
    const ens = J.createEnsemble();
    c.greeting();
    let infTurns = 0, infCount = 0; const mis = {};
    for (let i = 0; i < utts.length; i++) {
      const text = utts[i];
      const state = c.state();
      for (const s of I.detectMisalignment(state, text)) {
        mis[s.kind] = (mis[s.kind] || 0) + 1;
        totals.misalign[s.kind] = (totals.misalign[s.kind] || 0) + 1;
        if (totals.misalignExamples.length < 12)
          totals.misalignExamples.push(
            speaker + ' T' + (i + 1) + ' ' + s.kind + '「' + text + '」');
      }
      const r = await ens.judge(text, { controller: c });
      const likesBefore = (c.state().profile.likes || []).slice();
      const reply = c.userTurn(text, { injected: r });
      if (/そういう味が好きなのかな/.test(reply.text)) {
        totals.tasteFired++;
        const cited = likesBefore.concat(c.state().profile.likes)
          .find(l => reply.text.includes(l + 'が好きって言ってた'));
        if (!cited) totals.tasteBad.push(speaker + ' T' + (i + 1));
      }
      const infs = I.infer(c.state());
      if (infs.length) infTurns++;
      infCount += infs.length;
      for (const inf of infs) {
        totals.byRule[inf.rule] = (totals.byRule[inf.rule] || 0) + 1;
        totals.distinct.add(speaker + '|' + inf.rule + '|' + JSON.stringify(inf.conclusion));
        for (const p of auditInference(c.state(), inf))
          totals.problems.push(speaker + ' T' + (i + 1) + ' ' +
            inf.rule + ' ' + p);
      }
    }
    totals.turns += utts.length;
    totals.infTurns += infTurns;
    totals.infCount += infCount;
    console.log(speaker + ': turns=' + utts.length +
      ' infTurns=' + infTurns + ' infTotal=' + infCount +
      ' misalign=' + JSON.stringify(mis) +
      ' finalLikes=' + JSON.stringify(c.state().profile.likes));
  }

  /* 標的プローブ: 長期文脈の後にずれ・推論を意図的に起こす */
  const probes = [];
  async function probe(name, lines) {
    const c = F.createController();
    const ens = J.createEnsemble();
    c.greeting();
    const seen = [];
    for (const text of lines) {
      const sig = I.detectMisalignment(c.state(), text)
        .map(s => s.kind);
      const r = await ens.judge(text, { controller: c });
      const reply = c.userTurn(text, { injected: r });
      seen.push({ text, sig, reply: reply.text });
    }
    probes.push({ name, seen });
    console.log('probe ' + name + ': ' + seen.map(s =>
      '「' + s.text + '」sig=[' + s.sig.join(',') + ']→「' +
      s.reply + '」').join(' / '));
  }
  await probe('taste-inference', [
    'タロウです', '辛口が好きです', '私の好きな食べ物は何だっけ']);
  await probe('question-repeat', [
    'タロウです', '私の名前は何だっけ', '私の名前は何だっけ']);
  await probe('partner-repeat', [
    'タロウです', '今日はいい天気だね', '今日はいい天気だね']);
  await probe('contradiction', [
    'タロウです', '仕事は教師です', '仕事は医者です']);

  console.log('TOTAL turns=' + totals.turns +
    ' infTurns=' + totals.infTurns + ' infTotal=' + totals.infCount +
    ' byRule=' + JSON.stringify(totals.byRule) + ' distinct=' + totals.distinct.size);
  console.log('distinct inferences: ' + [...totals.distinct].join(' / '));
  console.log('premise/fabrication problems=' + totals.problems.length +
    (totals.problems.length ? ' ' + totals.problems.slice(0, 10) : ''));
  console.log('taste inference fired in replies=' + totals.tasteFired +
    ' badCitation=' + totals.tasteBad.length);
  console.log('misalign signals=' + JSON.stringify(totals.misalign));
  totals.misalignExamples.forEach(e => console.log('  ' + e));
  if (totals.problems.length || totals.tasteBad.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
