/* Self-improvement loop experiment (see IMPROVEMENT_LOOP.md).
   Replay corpus dialogues one by one (teacher forcing, as in
   replay-corpus.js), detect violations per phase, propose improvements
   as STATE UPDATES (learned-state data: intake conditions, policy
   weights/thresholds, lexicon entries, ground cap — not code edits),
   re-replay accumulated train dialogues as regression check, accept
   only if the score improves, repeat across conversations.
   Train/holdout split is deterministic; holdout is never used for
   proposals. Aggregate statistics only; corpus text stays outside
   the repo (JDD: CC BY-NC-ND 4.0).

   Usage:
     node test/improvement-loop.js            # run the loop
     node test/improvement-loop.js --eval train|holdout|trainN <learned.json>
       (child-process evaluation; fresh lexicon per evaluation) */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const Foundation = require('../foundation.js');
const Skeleton = require('../skeleton.js');
const { loadJDD } = require('./replay-corpus.js');

const TRAIN_N = 200, HOLDOUT_N = 200, BATCH = 50;

/* deterministic split across topics */
function shuffled(dialogues) {
  const idx = dialogues.map((_, i) => i);
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.map(i => dialogues[i]);
}
function split() {
  const all = shuffled(loadJDD(100000));
  return { train: all.slice(0, TRAIN_N),
           holdout: all.slice(TRAIN_N, TRAIN_N + HOLDOUT_N) };
}

/* plan kind -> coarse act category (candidate coverage).
   invitation-accept/decline added vs replay-corpus.js (was 'other'). */
const PLAN_CATEGORY = {
  'accept-answer': 'ack', 'accept-detail': 'ack', 'accept-declined': 'ack',
  'confirm-accepted': 'ack', 'confirm-released': 'ack', 'ack': 'ack',
  'echo-assert': 'assert', 'receive-assert': 'assert', 'empathize': 'emotion', 'summary': 'assert',
  'recall-reference': 'assert', 'recall-fact': 'assert', 'know-answer': 'assert',
  'like-answer': 'assert', 'name-answer': 'assert', 'explain': 'assert',
  'recall-answer': 'assert',
  'learned': 'ack', 'name-learned': 'ack', 'memorize': 'ack',
  'greeting': 'greeting', 'farewell': 'farewell', 'thanks': 'thanks',
  'apology': 'apology', 'praise': 'praise', 'scold': 'scold',
  'invitation': 'invitation', 'invitation-accept': 'ack',
  'invitation-decline': 'ack', 'offer': 'offer', 'offer-accept': 'ack',
  'promise': 'promise', 'promise-accept': 'ack',
  'repair': 'question', 'learn-ask': 'question', 'confirm-ambiguity': 'question',
  're-ask': 'question', 'question-fallback': 'question',
  'contradiction-check': 'question', 'topic-answer': 'question',
  'topic-accepted': 'question', 'follow-up-question': 'question',
  'rephrase': 'assert', 'request-decline': 'assert', 'fallback': 'other',
  'chatty': 'assert', 'brief': 'ack', 'quiet': 'ack', 'play': 'assert',
  'shiritori': 'assert', 'count': 'assert', 'accept-correction': 'ack',
  'correction-unclear': 'question', 'drop-obligation': 'ack',
  'request-explain': 'assert', 'request-play': 'assert',
  'request-memorize': 'ack', 'request-brief': 'ack',
  'request-quiet': 'ack', 'request-chatty': 'ack', 'request-count': 'assert',
  'request-shiritori': 'assert', 'gentle-remind': 'question',
};

/* ---- evaluation with violation detectors, per phase ---- */
function evaluate(dialogues, learned) {
  const M = {
    dialogues: dialogues.length, partnerTurns: 0,
    /* phase 1: input card */
    needsRepair: 0, unknownPredicate: 0, lowConfidence: 0, fragments: 0,
    unknownLemmas: {},
    /* phase 2: memory intake */
    factsLearned: 0, factsNoMarker: 0, nameSet: 0, nameNoMarker: 0,
    /* phase 3: output derivation */
    plans: {}, fallback: 0, questionFallback: 0,
    candidateMatch: 0, candidateTotal: 0, planNextAct: {},
    /* phase 4: cumulative */
    obligationsCreated: 0, obligationsDischarged: 0, obligationsOpen: 0,
    pileupDialogues: 0, groundFinalTotal: 0, groundFinalMax: 0,
    errors: 0,
  };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };

  for (const turns of dialogues) {
    const ctl = Foundation.createController({ learned });
    const state = ctl.state();
    let prevPlan = null, pileup = false;
    for (const turn of turns) {
      try {
        if (turn.speaker === 'A') {
          M.partnerTurns++;
          const beforeIds = new Set(state.obligations.map(o => o.id));
          const factsBefore = Object.keys(state.facts).length;
          const nameBefore = state.profile.userName;
          const r = ctl.userTurn(turn.text);
          (r.userCards || []).forEach(s => {
            if (s.needsRepair) {
              M.needsRepair++;
              const lemma = (s.predicate && s.predicate.lemma) || '?';
              inc(M.unknownLemmas, lemma);
            }
            if (s.predicate && s.predicate.frame === 'unknown')
              M.unknownPredicate++;
            if (s.confidence < 0.5) M.lowConfidence++;
            if (s.act === 'fragment') M.fragments++;
          });
          inc(M.plans, r.plan.kind);
          if (r.plan.kind === 'fallback') M.fallback++;
          if (r.plan.kind === 'question-fallback') {
            M.fallback++; M.questionFallback++;
          }
          if (Object.keys(state.facts).length > factsBefore) {
            M.factsLearned++;
            if (!/とは|って|というのは|教えて/.test(turn.text))
              M.factsNoMarker++;
          }
          if (state.profile.userName &&
              state.profile.userName !== nameBefore) {
            M.nameSet++;
            if (!/名前は|呼んで/.test(turn.text)) M.nameNoMarker++;
          }
          r.effects.forEach(e => {
            if (e.type === 'obligation-discharged')
              M.obligationsDischarged++;
          });
          state.obligations = state.obligations.filter(
            o => beforeIds.has(o.id) || o.status !== 'open');
          prevPlan = r.plan.kind;
          const open = state.obligations
            .filter(o => o.status === 'open').length;
          if (open > 3) pileup = true;
        } else {
          const skels = Skeleton.analyze(turn.text);
          if (prevPlan && skels.length) {
            M.candidateTotal++;
            const cat = PLAN_CATEGORY[prevPlan] || 'other';
            if (skels.some(s => s.act === cat)) M.candidateMatch++;
            inc(M.planNextAct, prevPlan + '->' + (skels[0].act || 'none'));
          }
          prevPlan = null;
          const q = skels.find(s => s.act === 'question');
          if (q) {
            state.obligations.push({
              id: 2000000 + M.obligationsCreated,
              expects: q.subtype === 'yesno' ? 'yesno' : 'free',
              options: null, question: turn.text, sinceTurn: state.turn,
              attempts: 0, unaddressed: 0, status: 'open',
              expiresTurn: state.turn + 6, meta: { corpus: true },
            });
            M.obligationsCreated++;
          }
          const main = skels[0];
          if (main && ['assert', 'teach', 'emotion'].includes(main.act))
            state.ungrounded.push({
              text: turn.text, turn: state.turn, source: 'pico',
              skeleton: JSON.parse(JSON.stringify(main)),
              entities: [], canonical: null, superseded: false,
            });
          state.working.lastOwn = { text: turn.text, planKind: 'corpus',
            skeleton: main || null, turn: state.turn };
        }
      } catch (e) { M.errors++; }
    }
    M.obligationsOpen += state.obligations
      .filter(o => o.status === 'open').length;
    const liveGround = state.commonGround.filter(g => !g.superseded).length;
    M.groundFinalTotal += liveGround;
    M.groundFinalMax = Math.max(M.groundFinalMax, liveGround);
    if (pileup) M.pileupDialogues++;
  }
  M.candidateCoverage = M.candidateTotal
    ? M.candidateMatch / M.candidateTotal : 0;
  M.fallbackRate = M.partnerTurns ? M.fallback / M.partnerTurns : 0;
  M.questionFallbackRate = M.partnerTurns
    ? M.questionFallback / M.partnerTurns : 0;
  M.repairPlanRate = M.partnerTurns
    ? ((M.plans['repair'] || 0) + (M.plans['confirm-ambiguity'] || 0)) /
      M.partnerTurns : 0;
  /* score: coverage rewarded; fallback/repair interruptions penalised;
     false intake penalised lightly. Regression gate uses this. */
  M.score = M.candidateCoverage - 0.5 * M.fallbackRate -
    0.2 * M.repairPlanRate -
    0.001 * (M.factsNoMarker + M.nameNoMarker) / Math.max(1, M.dialogues);
  return M;
}

/* ---- improvement proposals: violations -> state updates ---- */
function propose(M, learned) {
  /* each improvement is proposed and regression-tested ONE at a time
     (greedy), so a harmful change cannot hide inside a bundle */
  const base = JSON.parse(JSON.stringify(learned));
  base.intake = base.intake || {};
  base.policy = base.policy || {};
  base.lexicon = base.lexicon || { nouns: {}, predicates: [] };
  const out = [];
  const add = (label, mutate) => {
    const next = JSON.parse(JSON.stringify(base));
    mutate(next);
    out.push({ label, learned: next });
  };
  const next = base; const actions = { push: () => {} };

  /* phase 2: false teach intake -> strict intake condition */
  if (M.factsNoMarker >= 10 && !base.intake.teachStrict)
    add(`intake.teachStrict=true (factsNoMarker=${M.factsNoMarker})`,
        n => { n.intake.teachStrict = true; });
  /* phase 2: name over-setting -> strict name condition */
  if (M.nameNoMarker >= 5 && !base.intake.nameStrict)
    add(`intake.nameStrict=true (nameNoMarker=${M.nameNoMarker})`,
        n => { n.intake.nameStrict = true; });
  /* phase 3: question-fallback -> answer from accumulated state */
  if (M.questionFallback >= 20 && !base.policy.answerFromGround)
    add(`policy.answerFromGround=true (questionFallback=${M.questionFallback})`,
        n => { n.policy.answerFromGround = true; });
  /* phase 3/4: ambiguity-confirm interruptions -> lower threshold */
  const confirms = M.plans['confirm-ambiguity'] || 0;
  const cur = base.policy.confirmThreshold != null
    ? base.policy.confirmThreshold : 0.65;
  if (confirms >= 10 && cur > 0.35) {
    const nt = Math.max(0.35, cur - 0.15);
    add(`policy.confirmThreshold ${cur}->${nt} (confirmPlans=${confirms})`,
        n => { n.policy.confirmThreshold = nt; });
  }
  /* phase 3: echo vs follow-up question, evidence-weighted */
  const echoQ = M.planNextAct['echo-assert->question'] || 0;
  const echoA = M.planNextAct['echo-assert->assert'] || 0;
  const fw = base.policy.followUpAfterAssert || 0;
  if (echoQ > echoA * 0.5 && fw < 0.3)
    add(`policy.followUpAfterAssert=0.3 (echo->question=${echoQ} vs echo->assert=${echoA})`,
        n => { n.policy.followUpAfterAssert = 0.3; });
  /* phase 4: ground bloat -> cap */
  if (M.groundFinalMax > 40 && !base.groundCap)
    add(`groundCap=30 (groundFinalMax=${M.groundFinalMax})`,
        n => { n.groundCap = 30; });
  /* phase 1: frequent short unknown predicate -> lexicon entry.
     Long clause-shaped unknowns are structural, not state-fixable. */
  const known = new Set(base.lexicon.predicates.map(p => p.lemma));
  Object.entries(M.unknownLemmas)
    .filter(([lemma, n]) => n >= 3 && lemma.length <= 6 && !known.has(lemma))
    .slice(0, 20)
    .forEach(([lemma, n]) => {
      add(`lexicon.predicate += ${lemma} (x${n})`,
          nx => nx.lexicon.predicates.push(
            { lemma, frame: 'learned', forms: [lemma] }));
    });
  return out;
}

function evalChild(which, learned) {
  const tmp = path.join(__dirname, '.learned-tmp.json');
  fs.writeFileSync(tmp, JSON.stringify(learned));
  const out = execFileSync(process.execPath,
    [__filename, '--eval', which, tmp], { encoding: 'utf8' });
  return JSON.parse(out);
}

function fmt(M) {
  const p = x => (100 * x).toFixed(1) + '%';
  return `coverage ${p(M.candidateCoverage)} fallback ${p(M.fallbackRate)} ` +
    `qFallback ${p(M.questionFallbackRate)} repairPlan ${p(M.repairPlanRate)} ` +
    `facts ${M.factsLearned}(noMarker ${M.factsNoMarker}) ` +
    `name ${M.nameSet}(noMarker ${M.nameNoMarker}) ` +
    `needsRepair ${M.needsRepair} errors ${M.errors} groundAvg ${(M.groundFinalTotal / M.dialogues).toFixed(1)} ` +
    `score ${M.score.toFixed(4)}`;
}

function runLoop() {
  const log = [];
  let learned = { version: 1, intake: {}, policy: {},
                  lexicon: { nouns: {}, predicates: [] } };

  const baseTrain = evalChild('train', learned);
  const baseHold = evalChild('holdout', learned);
  log.push(`baseline train200:   ${fmt(baseTrain)}`);
  log.push(`baseline holdout200: ${fmt(baseHold)}`);

  /* iterate conversations in batches; after each batch, detect
     violations on accumulated train, propose state updates, and
     regression-check on ALL accumulated (past) conversations. */
  for (let end = BATCH; end <= TRAIN_N; end += BATCH) {
    const which = 'train' + end;
    let cur = evalChild(which, learned);
    log.push(`\nbatch up to ${end}: ${fmt(cur)}`);
    const proposals = propose(cur, learned);
    if (!proposals.length) { log.push('  proposals: none'); continue; }
    for (const p of proposals) {
      /* rebase proposal on current learned state */
      const cand = JSON.parse(JSON.stringify(p.learned));
      const candM = evalChild(which, cand);
      const ok = candM.score > cur.score &&
        candM.fallbackRate <= cur.fallbackRate + 0.02;
      log.push(`  ${ok ? 'ACCEPT' : 'reject'} ${p.label}`);
      log.push(`    regression (train${end}): ${fmt(candM)}`);
      if (ok) { learned = cand; cur = candM; }
    }
  }

  const finalTrain = evalChild('train', learned);
  const finalHold = evalChild('holdout', learned);
  log.push(`\nfinal train200:   ${fmt(finalTrain)}`);
  log.push(`final holdout200: ${fmt(finalHold)}`);
  log.push('\nlearned state: ' + JSON.stringify(learned, null, 1));

  /* structural vs state-fixable accounting (final train) */
  const structuralUnknown = Object.entries(finalTrain.unknownLemmas)
    .filter(([lemma, n]) => !(n >= 3 && lemma.length <= 6))
    .reduce((a, [, n]) => a + n, 0);
  log.push(`\nstructural unknowns (clause-shaped / rare): ${structuralUnknown}` +
    ` of needsRepair ${finalTrain.needsRepair}`);

  const outPath = path.join(__dirname, 'learned-state.json');
  fs.writeFileSync(outPath, JSON.stringify(
    { learned, baseline: { train: strip(baseTrain), holdout: strip(baseHold) },
      final: { train: strip(finalTrain), holdout: strip(finalHold) },
      structuralUnknown }, null, 1));
  console.log(log.join('\n'));
}
function strip(M) {
  const { unknownLemmas, planNextAct, ...rest } = M;
  return rest;
}

if (require.main === module) {
  if (process.argv[2] === '--eval') {
    const which = process.argv[3];
    const learned = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
    const { train, holdout } = split();
    const dialogues = which === 'holdout' ? holdout
      : which === 'train' ? train
      : train.slice(0, parseInt(which.replace('train', ''), 10));
    console.log(JSON.stringify(evaluate(dialogues, learned)));
  } else {
    runLoop();
  }
}
module.exports = { evaluate, propose, split };
