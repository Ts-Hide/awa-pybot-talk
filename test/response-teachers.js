/* Response-side teachers evaluation.
   1. RealPersonaChat (CC BY-SA 4.0, nu-dialogue/real-persona-chat):
      replay as partner vs self; persona fact intake/use probe.
   2. Dialogue Breakdown Detection Challenge chat corpus (MIT,
      Project Next NLP / NTT docomo chat API): our violation signals
      vs annotator breakdown labels (O=not, T=possible, X=breakdown).
   Corpora live OUTSIDE the repo; only aggregate stats are reported.
   Usage: node test/response-teachers.js [rpcDialogues] */
'use strict';
const fs = require('fs');
const path = require('path');
const Foundation = require('../foundation.js');
const Skeleton = require('../skeleton.js');
const { replay } = require('./replay-corpus.js');

const HOME = process.env.HOME;
const RPC_DIR = path.join(HOME, 'workspace/corpus-data/rpc/real_persona_chat');
const DBDC_DIR = path.join(HOME, 'workspace/corpus-data/dbdc/extracted/json');

function loadRPC(max) {
  const files = fs.readdirSync(path.join(RPC_DIR, 'dialogues'))
    .filter(f => f.endsWith('.json')).sort();
  const stride = Math.max(1, Math.floor(files.length / max));
  const dialogues = [], meta = [];
  for (let i = 0; i < files.length && dialogues.length < max; i += stride) {
    const d = JSON.parse(fs.readFileSync(
      path.join(RPC_DIR, 'dialogues', files[i]), 'utf8'));
    const [a, b] = d.interlocutors;
    dialogues.push(d.utterances.map(u => ({
      speaker: u.interlocutor_id === a ? 'A' : 'B', text: u.text })));
    meta.push({ partner: a, self: b });
  }
  const interlocutors = JSON.parse(fs.readFileSync(
    path.join(RPC_DIR, 'interlocutors.json'), 'utf8'));
  return { dialogues, meta, interlocutors, totalFiles: files.length };
}

function personaProbe(rpc) {
  // Feed partner persona sentences as partner assertions; measure intake
  // (common ground / facts / profile growth) and later memory-use plans
  // when asked a generic recall question.
  const M = { speakers: 0, sentences: 0, needsRepair: 0, ground: 0,
    facts: 0, likes: 0, plans: {} };
  const seen = new Set();
  for (const m of rpc.meta) {
    if (seen.has(m.partner)) continue;
    seen.add(m.partner);
    const persona = (rpc.interlocutors[m.partner] || {}).persona || [];
    if (!persona.length) continue;
    M.speakers++;
    const ctl = Foundation.createController({});
    for (const s of persona) {
      M.sentences++;
      const sk = Skeleton.analyze(s);
      if (sk.some(x => x.needsRepair)) M.needsRepair++;
      try { ctl.userTurn(s); } catch (e) { /* count only */ }
    }
    const st = ctl.state();
    M.ground += st.commonGround.length;
    M.facts += Object.keys(st.facts || {}).length;
    M.likes += ((st.profile || {}).likes || []).length;
    try {
      const r = ctl.userTurn('私の好きなものは何だっけ？');
      M.plans[r.plan.kind] = (M.plans[r.plan.kind] || 0) + 1;
    } catch (e) { /* ignore */ }
  }
  return M;
}

function loadDBDC() {
  const out = [];
  for (const group of fs.readdirSync(DBDC_DIR).sort()) {
    const dir = path.join(DBDC_DIR, group);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      out.push(d.turns.map(t => ({
        speaker: t.speaker, text: t.utterance,
        labels: (t.annotations || []).map(a => a.breakdown),
      })));
    }
  }
  return out;
}

function breakdownEval(dialogues) {
  const signals = ['needsRepair', 'unansweredQuestion', 'lowConfidence',
    'repetition', 'topicDiscontinuity', 'anySignal'];
  const conf = {}; // signal -> {tp,fp,fn,tn} for gold X-majority and TX-majority
  signals.forEach(s => { conf[s] = { X: [0,0,0,0], TX: [0,0,0,0] }; });
  const labelDist = { O: 0, T: 0, X: 0 };
  let systemTurns = 0;
  for (const turns of dialogues) {
    let prevUser = null, prevSystemText = null;
    for (const t of turns) {
      if (t.speaker === 'U') { prevUser = t; continue; }
      if (!t.labels.length) { prevSystemText = t.text; continue; }
      systemTurns++;
      const frac = { O: 0, T: 0, X: 0 };
      t.labels.forEach(l => { frac[l]++; labelDist[l]++; });
      const n = t.labels.length;
      const goldX = frac.X / n >= 0.5;
      const goldTX = (frac.T + frac.X) / n >= 0.5;
      const skels = Skeleton.analyze(t.text);
      const sig = {};
      sig.needsRepair = skels.some(s => s.needsRepair);
      sig.lowConfidence = skels.length > 0 &&
        Math.max(...skels.map(s => s.confidence || 0)) < 0.5;
      sig.repetition = prevSystemText !== null && t.text === prevSystemText;
      sig.unansweredQuestion = false;
      if (prevUser) {
        const usk = Skeleton.analyze(prevUser.text);
        const q = usk.find(s => s.act === 'question');
        if (q) {
          const exp = q.subtype === 'choice' ? 'choice'
            : q.subtype === 'yesno' ? 'yesno' : 'free';
          const v = Foundation.validateAnswer(
            { expects: exp, options: null }, skels, t.text);
          sig.unansweredQuestion = !!v &&
            (v.verdict === 'mismatch' || v.verdict === 'unaddressed');
        }
      }
      /* topic continuity (semantic signal): system assert with entities
         sharing nothing with previous user utterance = possible drift */
      sig.topicDiscontinuity = false;
      if (prevUser) {
        const ents = sk => sk.flatMap(x => ['ARG0','ARG1','ARG2']
          .map(r => x.roles && x.roles[r]).filter(v => v && v.text && !v.zero)
          .map(v => v.text));
        const sysEnts = ents(skels).filter(e =>
          !['私','あなた','ぼく','僕'].includes(e));
        const userEnts = ents(Skeleton.analyze(prevUser.text));
        const mainAct = skels[0] && skels[0].act;
        sig.topicDiscontinuity = mainAct === 'assert' &&
          sysEnts.length > 0 && userEnts.length > 0 &&
          !sysEnts.some(e => userEnts.includes(e) ||
            prevUser.text.includes(e));
      }
      sig.anySignal = signals.slice(0, 5).some(s => sig[s]);
      for (const s of signals) {
        const c = conf[s];
        c.X[sig[s] ? (goldX ? 0 : 1) : (goldX ? 2 : 3)]++;
        c.TX[sig[s] ? (goldTX ? 0 : 1) : (goldTX ? 2 : 3)]++;
      }
      prevSystemText = t.text;
    }
  }
  return { systemTurns, labelDist, conf };
}

function pr(c) {
  const [tp, fp, fn, tn] = c;
  const p = tp + fp ? tp / (tp + fp) : 0;
  const r = tp + fn ? tp / (tp + fn) : 0;
  return `P=${p.toFixed(3)} R=${r.toFixed(3)} ` +
    `F1=${p + r ? (2 * p * r / (p + r)).toFixed(3) : '0'} ` +
    `(tp${tp} fp${fp} fn${fn} tn${tn})`;
}

if (require.main === module) {
  const max = parseInt(process.argv[2] || '500', 10);
  const rpc = loadRPC(max);
  console.log(`RPC files ${rpc.totalFiles}, sampled ${rpc.dialogues.length}`);
  const { report } = require('./replay-corpus.js');
  console.log(report(replay(rpc.dialogues, 'RealPersonaChat (sample)')));
  const pp = personaProbe(rpc);
  console.log('persona probe:', JSON.stringify(pp));
  const dbdc = loadDBDC();
  console.log(`DBDC dialogues ${dbdc.length}`);
  const be = breakdownEval(dbdc);
  console.log('system turns', be.systemTurns, 'labels', JSON.stringify(be.labelDist));
  for (const s of Object.keys(be.conf)) {
    console.log(`${s}: goldX ${pr(be.conf[s].X)} | goldTX ${pr(be.conf[s].TX)}`);
  }
}
module.exports = { loadRPC, personaProbe, loadDBDC, breakdownEval };
