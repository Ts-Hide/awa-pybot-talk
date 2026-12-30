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

/* absent learned = original behaviour */
ctl = Foundation.createController({});
ctl.userTurn('私はヒデキです。');
ok(ctl.state().profile.userName === 'ヒデキ', 'default name intake intact');

console.log(`learned.test.js: ${n} assertions passed`);
