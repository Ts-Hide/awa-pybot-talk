'use strict';
const assert = require('assert');
const { createRobot } = require('../robot.js');
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const bot = createRobot(null, { random: rnd });
const log = [];
let n = 0;
function say(input, expectRe, label) {
  const out = bot.reply(input); n++;
  log.push(`あなた: ${input}\nピコ: ${out}`);
  if (expectRe) assert.match(out, expectRe, `${label || input} -> ${out}`);
  return out;
}
// greeting / name memory
say('こんにちは', /こんにちは/);
say('私の名前はタロウです', /タロウさんだね/);
say('私の名前は何ですか？', /タロウさんだよ/);
say('あなたの名前は何ですか？', /ピコ/);
// teaching + recall
say('カピバラは大きなネズミの仲間だよ', /覚えた|メモした/);
say('カピバラって何？', /大きなネズミの仲間/);
say('何を覚えてる？', /カピバラ/);
// unknown word -> ask to be taught, then teach, then recall
say('ゾルトラークって何？', /教えてくれる/);
say('人を殺す魔法だよ', /覚えた/);
say('ゾルトラークって何？', /人を殺す魔法/);
// likes
say('ラーメンが好き', /ラーメン/);
say('私の好きなものは何？', /ラーメン/);
say('ピーマンが苦手', /ピーマン/);
// praise / scold effects
const mood0 = bot.state().stats.mood;
say('えらいね、すごい！', /ほめられた|ありがとう|ぽかぽか/);
assert.ok(bot.state().stats.mood >= mood0 && bot.state().praiseCount === 1, 'praise raises mood (cap 100)');
const mood1 = bot.state().stats.mood;
say('だめだよ、それは違う', /ごめんなさい|反省|しゅん/);
assert.ok(bot.state().stats.mood < mood1, 'scold lowers mood');
// topics + follow-up stays on topic
say('今日はいい天気で晴れてる', /天気|空/);
say('散歩に行ったよ', /散歩|体|眠れ|へえ|なるほど|うん/);
say('音楽を聴くのが好きなんだ', /音楽|矩形波|歌/);
say('クラリネットを演奏するよ', /音楽|楽器|曲|へえ|なるほど|うん/);
// empathy
say('今日は仕事で疲れた', /おつかれさま/);
say('ちょっと悲しいことがあった', /つらかった|聞くよ/);
say('うれしいことがあったんだ', /よかった/);
// time/date/joke/help
say('今何時？', /時.*分/);
say('今日は何曜日？', /曜日/);
say('冗談を言って', /ロボット|754|ピコ/);
say('何ができるの？', /覚える|教えて/);
// unknown question: no topic jump, asks back
const unk = say('量子力学の波動関数の収縮とは何ですか？', /知らない|教えて|わからなかった|ヒント/);
assert.ok(!/タイヤ|tyre/.test(unk));
// verbosity learning
say('静かにして', /ごめん|反省|しゅん/);
assert.strictEqual(bot.state().verbosity, 0);
say('もっと話して', /おしゃべり/);
assert.strictEqual(bot.state().verbosity, 2);
// farewell
say('またね', /またね/);
// growth: keep talking past stage boundary
let grew = false;
for (let i = 0; i < 15; i++) { const o = bot.reply('うん、そうだね'); if (/成長した/.test(o)) grew = true; n++; }
assert.ok(bot.state().turns >= 30, 'turns counted: ' + bot.state().turns);
assert.ok(['ものしり', 'りっぱ'].includes(bot.stage().name), 'stage advanced: ' + bot.stage().name);
// regression: name introduction with spaces / trailing phrases (user screenshot)
for (const [input, name] of [
  ['私は ヒデキ よろしく！', 'ヒデキ'],
  ['私の名前は ヒデキ 覚えてね。', 'ヒデキ'],
  ['私は　ヒデキ　です', 'ヒデキ'],
  ['名前はヒデキ覚えてね', 'ヒデキ'],
  ['ヒデキと呼んで', 'ヒデキ'],
  ['私はヒデキだよ', 'ヒデキ'],
]) {
  const b = createRobot(null, { random: rnd });
  const o = b.reply(input);
  assert.match(o, new RegExp(name + 'さんだね'), `${input} -> ${o}`);
  assert.strictEqual(b.state().userName, name, input);
  assert.match(b.reply('私の名前は何ですか？'), new RegExp(name + 'さんだよ'));
}
// non-names must not be captured
{
  const b = createRobot(null, { random: rnd });
  b.reply('私は元気です');
  assert.strictEqual(b.state().userName, null);
  b.reply('私はラーメンが好きです');
  assert.strictEqual(b.state().userName, null);
}
// persistence round-trip
const saved = bot.serialize();
const bot2 = createRobot(saved, { random: rnd });
assert.strictEqual(bot2.state().userName, 'タロウ');
assert.match(bot2.reply('カピバラって何？'), /大きなネズミ/);
assert.match(bot2.greeting(), /タロウさん/);
// praise/scold buttons API
bot2.scold(); const m0 = bot2.state().stats.mood; bot2.praise();
assert.ok(bot2.state().stats.mood > m0);
const m1 = bot2.state().stats.mood; bot2.scold();
assert.ok(bot2.state().stats.mood < m1);
// reset
bot2.reset(); assert.strictEqual(bot2.state().turns, 0);

console.log(log.join('\n'));
console.log(`\nOK: ${n} scripted turns + persistence/button/reset assertions passed`);
console.log('final state:', JSON.stringify(bot.state()));
