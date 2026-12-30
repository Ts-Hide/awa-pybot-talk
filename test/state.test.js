/* state.test.js — dialogue state machine core tests.
   Includes the hamburger screenshot scenario: user asks
   「あなたは、ハンバーグ しってる？」, Pico asks back
   「それ、自分で作るの？それともお店？」, user answers
   「自分で作る。お店でも食べられる。」 — the answer must discharge
   Pico's pending question instead of repeating it. */
'use strict';
const S = require('../state.js');
let n = 0;
function ok(cond, msg) { n++; if (!cond) { console.error('FAIL:', msg); process.exit(1); } }
function eq(a, b, msg) { ok(a === b, msg + ' (got ' + a + ', want ' + b + ')'); }

/* --- hamburger scenario --- */
let st = S.createState();
eq(st.phase, 'idle', 'initial phase');
S.applyTurn(st, { speaker: 'user', type: 'greeting', text: 'こんにちは' });
eq(st.phase, 'opening', 'greeting opens');
let r = S.applyTurn(st, { speaker: 'user', type: 'question',
  text: 'あなたは、ハンバーグ しってる？', topic: 'food', entities: ['ハンバーグ'] });
eq(st.phase, 'topic', 'question moves to topic phase');
eq(S.currentTopic(st), 'food', 'topic is food');
ok(S.pendingFor(st, 'pico'), 'user question obligates pico');
ok(r.effects.some(e => e.kind === 'obligation-created'), 'obligation effect');
/* pico answers (discharges) and asks a follow-up with options */
r = S.applyTurn(st, { speaker: 'pico', type: 'answer',
  text: '知ってるよ。お肉をこねて焼くやつだね。', topic: 'food', entities: ['ハンバーグ'] });
ok(r.effects.some(e => e.kind === 'obligation-discharged'), 'pico answer discharges');
ok(!S.pendingFor(st, 'pico'), 'no pending for pico after answer');
r = S.applyTurn(st, { speaker: 'pico', type: 'question',
  text: 'それ、自分で作るの？それともお店？', topic: 'food',
  expects: 'choice', options: ['自分で作る', 'お店'] });
const pending = S.pendingFor(st, 'user');
ok(pending && pending.expects === 'choice', 'pico question obligates user with options');
/* user answers: must be read as second pair part, not a new assertion */
r = S.applyTurn(st, { speaker: 'user', type: 'answer',
  text: '自分で作る。お店でも食べられる。', entities: ['ハンバーグ', 'お店'] });
ok(r.effects.some(e => e.kind === 'obligation-discharged' &&
   e.answer.includes('自分で作る')), 'user answer discharges pico question');
ok(!S.pendingFor(st, 'user'), 'no repeated question pending');
eq(S.currentTopic(st), 'food', 'topic stays food after answer');

/* --- unaddressed obligation is noticed, repair insertion --- */
st = S.createState();
S.applyTurn(st, { speaker: 'pico', type: 'question', text: '名前は？', expects: 'name' });
r = S.applyTurn(st, { speaker: 'user', type: 'question', text: 'ところで天気は？' });
ok(r.effects.some(e => e.kind === 'obligation-unaddressed'), 'unaddressed noticed');
S.applyTurn(st, { speaker: 'user', type: 'repair', text: 'え、どういう意味？' });
eq(st.phase, 'repair', 'repair phase entered');
S.applyTurn(st, { speaker: 'pico', type: 'answer', text: '名前を教えてほしいな' });
ok(st.phase !== 'repair', 'repair resumes previous phase');

/* --- phase machine legality --- */
st = S.createState();
eq(S.setPhase(st, 'closing'), true, 'idle->closing legal');
eq(S.setPhase(st, 'topic'), false, 'closing->topic illegal');
eq(S.setPhase(st, 'opening'), true, 'closing->opening legal');

/* --- topic stack --- */
st = S.createState();
S.pushTopic(st, 'food', ['ハンバーグ']);
S.pushTopic(st, 'food', ['お店']);
eq(st.topicStack.length, 1, 'same topic merges');
ok(st.topicStack[0].entities.includes('お店'), 'entities merge');
S.pushTopic(st, 'music', []);
eq(S.currentTopic(st), 'music', 'new topic on top');
S.popTopic(st);
eq(S.currentTopic(st), 'food', 'pop returns to food');

/* --- grounding: presentation -> acceptance --- */
st = S.createState();
S.applyTurn(st, { speaker: 'user', type: 'assert', text: '明日は雨だよ' });
eq(st.ungrounded.length, 1, 'assertion presented, not yet grounded');
eq(st.commonGround.length, 0, 'not in common ground yet');
S.applyTurn(st, { speaker: 'pico', type: 'ack', text: 'うん、わかった' });
eq(st.commonGround.length, 1, 'ack grounds it');
eq(st.ungrounded.length, 0, 'ungrounded cleared');

/* --- appraisal emotion (OCC) --- */
st = S.createState();
let e = S.appraise(st, { desirability: 0.9, realized: true });
eq(e.emotion, 'joy', 'desirable realized -> joy');
ok(st.self.mood > 0, 'mood rises');
e = S.appraise(st, { praiseworthiness: -0.8 });
eq(e.emotion, 'reproach', 'bad action -> reproach');
e = S.appraise(st, { desirability: 0.8, realized: false, likelihood: 0.9 });
eq(e.emotion, 'hope', 'likely desirable prospect -> hope');
e = S.appraise(st, { desirability: 0.8, realized: false, likelihood: 0.1 });
eq(e.emotion, 'fear', 'unlikely desirable prospect -> fear');

/* --- partner emotion estimate with uncertainty --- */
st = S.createState();
eq(st.partner.label, 'unknown', 'partner unknown at first');
S.observePartner(st, { valence: 0.8, arousal: 0.7, confidence: 0.8 });
S.observePartner(st, { valence: 0.9, arousal: 0.6, confidence: 0.8 });
eq(st.partner.label, 'joyful', 'consistent positive -> joyful');
ok(st.partner.confidence > 0.3, 'confidence grows');
const confBefore = st.partner.confidence;
S.observePartner(st, null);
ok(st.partner.confidence < confBefore, 'confidence decays without evidence');

/* --- word graph: importance, decay, spreading activation --- */
st = S.createState();
for (let i = 0; i < 3; i++) {
  st.turn++;
  S.applyTurn(st, { speaker: 'user', type: 'assert', text: 'ハンバーグとお店',
    entities: ['ハンバーグ', 'お店'] });
}
ok(S.importance(st, 'ハンバーグ') > S.importance(st, '存在しない語'),
   'known word more important than unknown');
const freshImportance = S.importance(st, 'ハンバーグ');
st.turn += 100; /* time passes: ACT-R power-law decay */
ok(S.importance(st, 'ハンバーグ') < freshImportance, 'importance decays with age');
const act = S.spreadingActivation(st, ['ハンバーグ'], 1);
ok(act['お店'] > 0, 'activation spreads to co-occurring word');
ok(act['ハンバーグ'] >= 1, 'seed keeps activation');

/* --- teaching + consolidation --- */
st = S.createState();
S.applyTurn(st, { speaker: 'user', type: 'teach', text: 'ゾルトラークは人を殺す魔法だよ',
  definition: { word: 'ゾルトラーク', meaning: '人を殺す魔法' } });
eq(st.semantic.facts['ゾルトラーク'], '人を殺す魔法', 'taught fact stored');
eq(st.phase, 'teaching', 'teaching phase');
for (let i = 0; i < 3; i++)
  S.applyTurn(st, { speaker: 'user', type: 'assert', text: 'x', entities: ['魔法', '杖'] });
const promoted = S.consolidate(st);
ok(promoted.includes('魔法') || promoted.includes('杖'),
   'frequent co-occurrence consolidates to semantic fact');

/* --- relationship --- */
st = S.createState();
const aff0 = st.relationship.affection;
S.applyTurn(st, { speaker: 'user', type: 'praise', text: 'えらいね' });
ok(st.relationship.affection > aff0, 'praise raises affection');
S.applyTurn(st, { speaker: 'user', type: 'scold', text: 'だめだよ' });
eq(st.relationship.scoldCount, 1, 'scold counted');

console.log('state.test.js: all ' + n + ' assertions passed');
