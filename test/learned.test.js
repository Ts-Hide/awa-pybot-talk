/* Learned-state hooks: improvements as data (IMPROVEMENT_LOOP.md). */
'use strict';
const assert = require('assert');
const Foundation = require('../foundation.js');
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

/* nameStrict: 私はXです alone does not set name; explicit marker does */
let ctl = Foundation.createController(
  { learned: { intake: { nameStrict: true } } });
ctl.userTurn('私はヒデキです。');
ok(!ctl.state().profile.userName, 'nameStrict blocks bare identity');
ctl.userTurn('私の名前はヒデキです。');
ok(ctl.state().profile.userName === 'ヒデキ', 'explicit name accepted');

/* teachStrict: classification is not learned as fact */
ctl = Foundation.createController(
  { learned: { intake: { teachStrict: true } } });
ctl.userTurn('ゾルトラークは人を殺す魔法だよ。');
ok(!ctl.state().facts['ゾルトラーク'], 'teachStrict blocks unmarked def');
ctl.userTurn('ゾルトラークとは人を殺す魔法だよ。');
ok(ctl.state().facts['ゾルトラーク'], 'marked definition learned');

/* answerFromGround: question about mentioned entity is answered */
ctl = Foundation.createController(
  { learned: { policy: { answerFromGround: true } } });
ctl.userTurn('昨日、京都に行ったよ。');
const r = ctl.userTurn('京都はどうだった？');
ok(r.plan.kind !== 'question-fallback',
   'answerFromGround avoids question-fallback: ' + r.plan.kind);

/* groundCap bounds live common ground */
ctl = Foundation.createController({ learned: { groundCap: 2 } });
for (let i = 0; i < 6; i++) ctl.userTurn('今日はいい天気だね。');
ok(ctl.state().commonGround.filter(g => !g.superseded).length <= 2,
   'groundCap enforced');

/* preset learned is default; learned:false = original behaviour */
ok(Foundation.PRESET_LEARNED.intake.nameStrict &&
   Foundation.PRESET_LEARNED.policy.answerFromGround,
   'preset carries validated learned info');
ctl = Foundation.createController({});
ctl.userTurn('私はヒデキです。');
ok(!ctl.state().profile.userName, 'preset nameStrict is default');
ctl = Foundation.createController({ learned: false });
ctl.userTurn('私はヒデキです。');
ok(ctl.state().profile.userName === 'ヒデキ', 'learned:false original intake');
/* structural receiver: teachStrict no longer falls back */
ctl = Foundation.createController(
  { learned: { intake: { teachStrict: true } } });
const rr = ctl.userTurn('ゾルトラークは人を殺す魔法だよ。');
ok(rr.plan.kind === 'receive-assert',
   'teachStrict assertion received, not fallback: ' + rr.plan.kind);
ok(!ctl.state().facts['ゾルトラーク'], 'still not learned as fact');
/* mid-confidence assertion receiver with lowered confirm threshold */
ctl = Foundation.createController(
  { learned: { policy: { confirmThreshold: 0.5 } } });
const rm = ctl.userTurn('アトリエで描いた');
ok(rm.plan.kind !== 'fallback' && rm.plan.kind !== 'confirm-ambiguity',
   'mid-confidence received without confirm: ' + rm.plan.kind);

console.log(`learned.test.js: ${n} assertions passed`);

/* confirm mechanism still works when threshold raised via override */
ctl = Foundation.createController(
  { learned: { policy: { confirmThreshold: 0.65 } } });
ctl.userTurn('私の名前はヒデキです');
const rc = ctl.userTurn('アトリエで描いた');
ok(rc.plan.kind === 'confirm-ambiguity',
   'confirm override fires: ' + rc.plan.kind);
console.log(`learned.test.js: ${n} assertions passed (incl. preset)`);
