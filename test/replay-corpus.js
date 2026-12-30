/* Corpus replay harness (teacher forcing).
   Treats a corpus dialogue as partner (A) vs self (B) conversation:
   - Partner utterances go through the real foundation TurnController
     (userTurn), so skeleton/act/state updates run for real.
   - Pico's generated reply is NOT spoken; instead the corpus B utterance
     is registered as "what I said" (own utterance): its questions become
     obligations owed by the partner, its assertions are presented to the
     common-ground pipeline. Pico-generated obligations from the discarded
     reply are removed so they do not double-count.
   - Partner questions create harness-tracked obligations owed by self;
     the corpus B utterance is checked with validateAnswer.
   Aggregate statistics only; corpus text stays outside the repo.
   Usage: node test/replay-corpus.js [jdd|nucc|both] [maxDialogues] */
'use strict';
const fs = require('fs');
const path = require('path');
const Foundation = require('../foundation.js');
const Skeleton = require('../skeleton.js');

const HOME = process.env.HOME;
const JDD_DIR = path.join(HOME, 'workspace/corpus-data/jdd/data');
const NUCC_DIR = path.join(HOME, 'workspace/nucc-data/nucc');

function loadJDD(max) {
  const dialogues = [];
  for (const f of fs.readdirSync(JDD_DIR).filter(x => x.endsWith('.json')).sort()) {
    const data = JSON.parse(fs.readFileSync(path.join(JDD_DIR, f), 'utf8'));
    for (const d of data) {
      dialogues.push(d.utterances.map(u => ({ speaker: u.speaker, text: u.utterance })));
      if (dialogues.length >= max) return dialogues;
    }
  }
  return dialogues;
}

function loadNUCC(max) {
  const dialogues = [];
  const files = fs.readdirSync(NUCC_DIR).filter(x => x.endsWith('.txt')).sort();
  for (const f of files) {
    if (dialogues.length >= max) break;
    const lines = fs.readFileSync(path.join(NUCC_DIR, f), 'utf8').split(/\r?\n/);
    const turns = [];
    for (const line of lines) {
      if (!line || line.startsWith('＠')) continue;
      const m = line.match(/^([A-Za-z]+\d+|[A-Za-z]+)：(.*)$/);
      if (m) turns.push({ speaker: m[1], text: m[2] });
      else if (turns.length) turns[turns.length - 1].text += line;
    }
    // self = second most frequent speaker; everyone else = partner
    const freq = {};
    turns.forEach(t => { freq[t.speaker] = (freq[t.speaker] || 0) + 1; });
    const ranked = Object.keys(freq).sort((a, b) => freq[b] - freq[a]);
    const self = ranked[1] || ranked[0];
    dialogues.push(turns.slice(0, 300).map(t => ({
      speaker: t.speaker === self ? 'B' : 'A',
      text: t.text.replace(/＊+/g, '').trim(),
    })).filter(t => t.text));
  }
  return dialogues;
}

function expectsOf(skeletons, text) {
  const q = skeletons.find(s => s.act === 'question');
  if (!q) return null;
  if (q.subtype === 'choice' || /それとも/.test(text)) return 'choice';
  if (q.subtype === 'yesno') return 'yesno';
  return 'free';
}

/* plan kind -> coarse act category, for candidate-coverage comparison
   against the corpus next (self) utterance's act. */
const PLAN_CATEGORY = {
  'accept-answer': 'ack', 'accept-detail': 'ack', 'accept-declined': 'ack',
  'confirm-accepted': 'ack', 'confirm-released': 'ack', 'ack': 'ack',
  'echo-assert': 'assert', 'receive-assert': 'assert', 'empathize': 'emotion', 'summary': 'assert',
  'recall-reference': 'assert', 'recall-fact': 'assert', 'know-answer': 'assert',
  'like-answer': 'assert', 'name-answer': 'assert', 'explain': 'assert',
  'learned': 'ack', 'name-learned': 'ack', 'memorize': 'ack',
  'greeting': 'greeting', 'farewell': 'farewell', 'thanks': 'thanks',
  'apology': 'apology', 'praise': 'praise', 'scold': 'scold',
  'invitation': 'invitation', 'offer': 'offer', 'offer-accept': 'ack',
  'promise': 'promise', 'promise-accept': 'ack',
  'repair': 'question', 'learn-ask': 'question', 'confirm-ambiguity': 'question',
  're-ask': 'question', 'question-fallback': 'question',
  'contradiction-check': 'question', 'topic-answer': 'question',
  'topic-accepted': 'question', 'rephrase': 'assert',
  'request-decline': 'assert', 'fallback': 'other', 'chatty': 'assert',
  'brief': 'ack', 'quiet': 'ack', 'play': 'assert', 'shiritori': 'assert',
  'count': 'assert', 'accept-correction': 'ack', 'correction-unclear': 'question',
  'probability-answer': 'assert', 'self-state-answer': 'assert',
  'capability-answer': 'assert', 'opinion-answer': 'assert',
  'howto-answer': 'assert', 'unknown-answer': 'assert', 'copula-answer': 'assert', 'confirm-yes': 'ack', 'speculation-receive': 'ack',
  'drop-obligation': 'ack',
};

function replay(dialogues, label, opts) {
  const M = {
    label, dialogues: dialogues.length, partnerTurns: 0, selfTurns: 0,
    partnerActs: {}, selfActs: {}, plans: {},
    obligationsCreated: 0, obligationsDischarged: 0, obligationsExpired: 0,
    obligationsOpenAtEnd: 0, verdicts: {},
    selfObligations: 0, selfVerdicts: {},
    groundPresented: 0, groundAccepted: 0, groundExpired: 0,
    groundFinalTotal: 0, groundFinalMax: 0,
    fallback: 0, repairPlans: 0, learnAsk: 0, factsLearned: 0,
    nameSet: 0, contradictions: 0, corrections: 0,
    pileupDialogues: 0, maxOpenObligations: 0,
    candidateMatch: 0, candidateTotal: 0,
    statsSaturated: 0, errors: 0,
  };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };

  for (const turns of dialogues) {
    const ctl = Foundation.createController(opts || {});
    const state = ctl.state();
    let selfObligation = null; // partner question owed by self
    let pileup = false;
    let prevPlan = null;

    for (const turn of turns) {
      try {
        if (turn.speaker === 'A') {
          M.partnerTurns++;
          const beforeIds = new Set(state.obligations.map(o => o.id));
          const groundBefore = state.commonGround.length;
          const r = ctl.userTurn(turn.text);
          (r.userCards || []).forEach(s => inc(M.partnerActs, s.act));
          inc(M.plans, r.plan.kind);
          if (r.plan.kind === 'fallback' || r.plan.kind === 'question-fallback') M.fallback++;
          if (r.plan.kind === 'repair' || r.plan.kind === 'confirm-ambiguity') M.repairPlans++;
          if (r.plan.kind === 'learn-ask') M.learnAsk++;
          if (r.plan.kind === 'contradiction-check') M.contradictions++;
          if (r.verdict) inc(M.verdicts, r.verdict.verdict);
          r.effects.forEach(e => {
            if (e.type === 'obligation-discharged') M.obligationsDischarged++;
            if (e.type === 'obligation-expired') M.obligationsExpired++;
            if (e.type === 'grounding-expired') M.groundExpired++;
            if (e.type === 'learned') M.factsLearned++;
            if (e.type === 'corrected') M.corrections++;
          });
          M.groundAccepted += Math.max(0, state.commonGround.length - groundBefore);
          // discard Pico-generated reply obligations (corpus B replaces it)
          state.obligations = state.obligations.filter(
            o => beforeIds.has(o.id) || o.status !== 'open');
          prevPlan = r.plan.kind;
          // partner question -> obligation owed by self
          const exp = expectsOf(r.userCards || [], turn.text);
          if (exp) { selfObligation = { expects: exp, options: null }; M.selfObligations++; }
          const open = state.obligations.filter(o => o.status === 'open').length;
          M.maxOpenObligations = Math.max(M.maxOpenObligations, open);
          if (open > 3) pileup = true;
        } else {
          M.selfTurns++;
          const skels = Skeleton.analyze(turn.text);
          skels.forEach(s => inc(M.selfActs, s.act));
          // candidate coverage: would Pico's plan category match corpus act?
          if (prevPlan && skels.length) {
            M.candidateTotal++;
            const cat = PLAN_CATEGORY[prevPlan] || 'other';
            if (skels.some(s => s.act === cat)) M.candidateMatch++;
          }
          prevPlan = null;
          // does corpus self utterance answer partner's question?
          if (selfObligation) {
            const v = Foundation.validateAnswer(selfObligation, skels, turn.text);
            if (v) inc(M.selfVerdicts, v.verdict);
            selfObligation = null;
          }
          // register as own utterance: question -> obligation for partner
          const exp = expectsOf(skels, turn.text);
          if (exp) {
            state.obligations.push({
              id: 1000000 + M.obligationsCreated, expects: exp, options: null,
              question: turn.text, sinceTurn: state.turn, attempts: 0,
              unaddressed: 0, status: 'open',
              expiresTurn: state.turn + 6, meta: { corpus: true },
            });
            M.obligationsCreated++;
          }
          const main = skels[0];
          if (main && ['assert', 'teach', 'emotion'].includes(main.act)) {
            state.ungrounded.push({
              text: turn.text, turn: state.turn, source: 'pico',
              skeleton: JSON.parse(JSON.stringify(main)),
              entities: [], canonical: null, superseded: false,
            });
            M.groundPresented++;
          }
          state.working.lastOwn = { text: turn.text, planKind: 'corpus',
            skeleton: main || null, turn: state.turn };
        }
      } catch (e) { M.errors++; }
    }
    M.obligationsOpenAtEnd += state.obligations.filter(o => o.status === 'open').length;
    M.groundFinalTotal += state.commonGround.length;
    M.groundFinalMax = Math.max(M.groundFinalMax, state.commonGround.length);
    if (state.profile.userName) M.nameSet++;
    if (pileup) M.pileupDialogues++;
    if (state.stats.mood >= 100 || state.stats.mood <= 0 ||
        state.stats.affection >= 100) M.statsSaturated++;
  }
  return M;
}

function pct(a, b) { return b ? (100 * a / b).toFixed(1) + '%' : 'n/a'; }
function top(o, n) {
  return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n || 8)
    .map(([k, v]) => `${k}:${v}`).join(' ');
}
function report(M) {
  const lines = [];
  lines.push(`## ${M.label}`);
  lines.push(`- dialogues ${M.dialogues}, partner turns ${M.partnerTurns}, self turns ${M.selfTurns}, errors ${M.errors}`);
  lines.push(`- partner acts: ${top(M.partnerActs, 10)}`);
  lines.push(`- self acts: ${top(M.selfActs, 10)}`);
  lines.push(`- plans: ${top(M.plans, 12)}`);
  lines.push(`- fallback ${M.fallback} (${pct(M.fallback, M.partnerTurns)}), repair/confirm plans ${M.repairPlans} (${pct(M.repairPlans, M.partnerTurns)}), learn-ask ${M.learnAsk}`);
  lines.push(`- obligations (self asked, partner owes): created ${M.obligationsCreated}, discharged ${M.obligationsDischarged} (${pct(M.obligationsDischarged, M.obligationsCreated)}), expired ${M.obligationsExpired}, open at end ${M.obligationsOpenAtEnd}`);
  lines.push(`- answer verdicts: ${top(M.verdicts)}`);
  lines.push(`- obligations (partner asked, self owes): ${M.selfObligations}, corpus-answer verdicts: ${top(M.selfVerdicts)}`);
  lines.push(`- common ground: presented(self) ${M.groundPresented}, accepted ${M.groundAccepted}, expired ungrounded ${M.groundExpired}, final avg ${(M.groundFinalTotal / M.dialogues).toFixed(1)}/dialogue max ${M.groundFinalMax}`);
  lines.push(`- candidate coverage (plan category == corpus next act): ${M.candidateMatch}/${M.candidateTotal} (${pct(M.candidateMatch, M.candidateTotal)})`);
  lines.push(`- anomalies: pileup(>3 open) dialogues ${M.pileupDialogues}, max open ${M.maxOpenObligations}, facts learned ${M.factsLearned}, name set in ${M.nameSet} dialogues, contradiction-checks ${M.contradictions}, corrections ${M.corrections}, stats saturated ${M.statsSaturated}`);
  return lines.join('\n');
}

if (require.main === module) {
  const which = process.argv[2] || 'both';
  const max = parseInt(process.argv[3] || '100000', 10);
  if (which === 'jdd' || which === 'both')
    console.log(report(replay(loadJDD(max), 'JDD (textbook)')));
  if (which === 'nucc' || which === 'both')
    console.log(report(replay(loadNUCC(Math.min(max, 129)), 'NUCC (real conversation)')));
}
module.exports = { loadJDD, loadNUCC, replay, report };
