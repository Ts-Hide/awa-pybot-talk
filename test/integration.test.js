/* integration.test.js — Phase 1 scripted tests through the live path:
   parser -> skeleton -> ActMapper -> DialogueState -> Policy -> Realizer,
   with Pico's own utterance registered back into the state. */
'use strict';
const C = require('../controller.js');
const S = require('../state.js');
let n = 0;
function ok(cond, msg) { n++; if (!cond) { console.error('FAIL:', msg); process.exit(1); } }
function eq(a, b, msg) { ok(a === b, msg + ' (got ' + a + ', want ' + b + ')'); }
function fresh(seed) {
  let saved = null;
  const tc = C.createTurnController({
    state: S.createState(), random: () => (seed == null ? 0.1 : seed),
    onSave: st => { saved = S.serialize(st); },
  });
  tc.saved = () => saved;
  return tc;
}

/* --- hamburger: answer received, choice question never repeated --- */
let tc = fresh();
let r = tc.userTurn('あなたは、ハンバーグしってる？');
eq(r.plan.kind, 'know-answer', 'know question answered');
ok(r.text.includes('自分で作るの？それともお店？'), 'choice question asked');
let pending = S.pendingFor(tc.state(), 'user');
ok(pending && pending.expects === 'choice', 'own question is an obligation (self-binding)');
r = tc.userTurn('自分で作る。お店でも食べられる。');
eq(r.plan.kind, 'accept-answer', 'answer read as second pair part');
ok(!r.text.includes('自分で作るの？それともお店？'), 'choice question NOT repeated');
ok(r.text.includes('自分で作るんだね'), 'answer echoed');
ok(r.effects.some(e => e.kind === 'obligation-discharged'), 'obligation discharged');

/* --- unknown word: teaching insertion and return --- */
tc = fresh();
r = tc.userTurn('ゾルトラークって何？');
eq(r.plan.kind, 'learn-ask', 'unknown word asks to be taught');
pending = S.pendingFor(tc.state(), 'user');
ok(pending && pending.meta.teachWord === 'ゾルトラーク', 'teaching obligation registered');
r = tc.userTurn('人を殺す魔法だよ');
eq(r.plan.kind, 'learned', 'definition accepted as answer');
eq(tc.state().semantic.facts['ゾルトラーク'], '人を殺す魔法', 'fact learned');
r = tc.userTurn('ゾルトラークって何？');
eq(r.plan.kind, 'recall', 'taught word recalled');
ok(r.text.includes('人を殺す魔法'), 'recall speaks the definition');

/* direct teaching also works */
tc = fresh();
r = tc.userTurn('ゾルトラークは人を殺す魔法だよ');
eq(tc.state().semantic.facts['ゾルトラーク'], '人を殺す魔法', 'direct teach stored');

/* --- repair: unknown -> repair question -> answer -> resume --- */
tc = fresh();
r = tc.userTurn('ほげほげふがふが');
eq(r.plan.kind, 'repair', 'unknown utterance triggers repair');
pending = S.pendingFor(tc.state(), 'user');
ok(pending && pending.expects === 'repair', 'repair obligation registered');
r = tc.userTurn('うん、そういうこと');
eq(r.plan.kind, 'repair-accepted', 'repair answer accepted');
ok(tc.state().phase !== 'repair', 'phase resumed after repair');

/* --- praise/scold by natural language only (cards drive status) --- */
tc = fresh();
const mood0 = tc.view().stats.mood, aff0 = tc.view().stats.affection;
r = tc.userTurn('すごいね');
eq(r.cards[0].act, 'praise', 'praise card born from words');
eq(r.plan.kind, 'praise', 'praise plan');
ok(tc.view().stats.mood > mood0, 'praise raises mood');
ok(tc.view().stats.affection > aff0, 'praise raises affection');
eq(tc.view().praiseCount, 1, 'praise counted');
const mood1 = tc.view().stats.mood;
r = tc.userTurn('だめだよ');
eq(r.cards[0].act, 'scold', 'scold card born from words');
ok(tc.view().stats.mood < mood1, 'scold lowers mood');
eq(tc.view().scoldCount, 1, 'scold counted');
r = tc.userTurn('静かにして');
eq(tc.state().procedural.verbosity, 0, 'quiet request learned');

/* --- name memory --- */
tc = fresh();
r = tc.userTurn('私はヒデキです');
eq(tc.view().userName, 'ヒデキ', 'name extracted from identity skeleton');
r = tc.userTurn('私の名前は何？');
ok(r.text.includes('ヒデキさんだよ'), 'name recalled: ' + r.text);
tc = fresh();
tc.userTurn('私の名前は ヒデキ よろしく！');
eq(tc.view().userName, 'ヒデキ', 'name variant with spaces');

/* --- likes --- */
tc = fresh();
r = tc.userTurn('ラーメンが好き');
eq(r.plan.kind, 'like', 'like plan');
ok(tc.state().profile.likes.includes('ラーメン'), 'like stored');

/* --- persistence: serialize -> deserialize keeps teaching/name/stats --- */
tc = fresh();
tc.userTurn('私はヒデキです');
tc.userTurn('ゾルトラークは人を殺す魔法だよ');
tc.userTurn('すごいね');
const saved = tc.saved();
ok(saved && saved.length > 100, 'state saved on turn');
const tc2 = C.createTurnController({ state: S.deserialize(saved), random: () => 0.1 });
eq(tc2.view().userName, 'ヒデキ', 'name persists');
eq(tc2.state().semantic.facts['ゾルトラーク'], '人を殺す魔法', 'teaching persists');
eq(tc2.view().praiseCount, 1, 'praise count persists');
r = tc2.userTurn('ゾルトラークって何？');
eq(r.plan.kind, 'recall', 'recall after reload');

/* --- migration from legacy robot v1 state --- */
const legacy = JSON.stringify({
  stats: { mood: 80, affection: 55, energy: 40, curiosity: 70 },
  turns: 42, userName: 'タロウ', likes: ['ラーメン'], dislikes: ['ピーマン'],
  facts: { 'カピバラ': '大きなネズミの仲間' }, topics: { food: 3 },
  lastTopic: 'food', pending: { type: 'teach', key: 'ゾルトラーク' },
  verbosity: 2, praiseCount: 5, scoldCount: 1, lastSeen: null,
});
const migrated = S.migrateLegacy(legacy);
eq(migrated.profile.userName, 'タロウ', 'migration: name');
eq(migrated.profile.exchanges, 42, 'migration: turns');
eq(migrated.semantic.facts['カピバラ'], '大きなネズミの仲間', 'migration: facts');
eq(migrated.stats.mood, 80, 'migration: stats');
eq(migrated.procedural.verbosity, 2, 'migration: verbosity');
pending = S.pendingFor(migrated, 'user');
ok(pending && pending.meta.teachWord === 'ゾルトラーク', 'migration: teach pending -> obligation');
const tc3 = C.createTurnController({ state: migrated, random: () => 0.1 });
r = tc3.userTurn('人を殺す魔法だよ');
eq(r.plan.kind, 'learned', 'migrated teaching obligation can be answered');

/* --- fallback path still answers and self-binds its question --- */
tc = fresh();
r = tc.userTurn('今何時？');
ok(/時.*分/.test(r.text), 'fallback answers time: ' + r.text);
r = tc.userTurn('量子力学って何？');
eq(r.plan.kind, 'learn-ask', 'unknown wh word goes to teaching, not fallback jump');

/* --- greeting / thanks / farewell acts --- */
tc = fresh();
eq(tc.userTurn('おはよう').plan.kind, 'greeting', 'greeting plan');
eq(tc.userTurn('ありがとう').plan.kind, 'thanks', 'thanks plan');
eq(tc.userTurn('またね').plan.kind, 'farewell', 'farewell plan');

console.log('integration.test.js: all ' + n + ' assertions passed');
