/* knowledge-teacher3-rally.js — 第三の知識保持ペルソナ教師
   夜の天文台助手「ソラ」。質問多めで話題が少し飛ぶが、
   ピコ返答に即興適応しアジェンダへ戻る。オリジナル知識カード。
   実行: node test/knowledge-teacher3-rally.js
   出力: knowledge_teacher3_rally.txt */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('../foundation.js');
const J = require('../judges.js');

const PERSONA = {
  name: 'ソラ',
  profile: '29歳、夜の天文台助手。星と温かい飲み物が好き。質問多め。',
};
const AGENDA = [];
function add(kind, say, opt) {
  AGENDA.push(Object.assign({ id: AGENDA.length + 1, kind, say }, opt || {}));
}
add('name', 'ソラと申します');
add('topic', '星の話をいたしましょうか');
add('fact', '昨日は天文台へ行きました');
add('correction', 'すみません、丘ではなく天文台でした', { expectState: '天文台' });
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '天文台' });
add('like', '星空が好きです', { expectState: '星空' });
add('like', '温かいココアが好きです', { expectState: 'ココア' });
add('fact', '仕事は天文台の助手です');
add('fact', '夜八時に仕事を始めます');
add('definition', '流星群とは、たくさんの流れ星が見える現象のことです', { term: '流星群' });
add('definition', '赤道儀とは、星を追いかける架台のことです', { term: '赤道儀' });
add('fact', '今夜は流星群が見えます');
add('recall-def', '覚えていますか。流星群とは何ですか', { expect: '流れ星' });
add('fact', '先週は山の天文台へ行きました');
add('fact', '望遠鏡で月を見ました');
add('definition', 'シーイングとは、大気の揺れで星がにじむことです', { term: 'シーイング' });
add('like', '天の川が好きです', { expectState: '天の川' });
add('recall-like', '私の好きな飲み物は何ですか', { expect: 'ココア' });
add('fact', '雨の日は望遠鏡の掃除をします');
add('dislike', '曇り空は苦手です');
add('definition', '黄道とは、太陽の通り道のことです', { term: '黄道' });
add('fact', '冬は星がきれいに見えます');
add('plan', '来月、新しい望遠鏡を買います');
add('promise', '明日、星の写真をあげるね');
add('recall-def', '覚えていますか。赤道儀とは何ですか', { expect: '架台' });
add('summary', '何の話をしていましたか');
add('topic', 'ところで、月の話をしよう');
add('like', '満月が好きです', { expectState: '満月' });
add('fact', '昨夜は月の明かりが強かったです');
add('definition', '掩蔽とは、星が月に隠れる現象のことです', { term: '掩蔽' });
add('fact', '掩蔽は短い時間で終わります');
add('recall-def', '覚えていますか。シーイングとは何ですか', { expect: '大気' });
add('fact', '夏は天の川を見ます');
add('correction', 'すみません、川ではなく天の川でした', { expectState: '天の川' });
add('fact', '肩が少し痛いです');
add('fact', '整体で診てもらいました');
add('definition', '対日照とは、太陽の反対側の淡い光のことです', { term: '対日照' });
add('fact', '対日照は暗い夜に見えます');
add('recall-def', '覚えていますか。黄道とは何ですか', { expect: '太陽' });
add('invite', '今度の土曜、一緒に星を見に行きませんか');
add('fact', '新しいレンズを買いました');
add('definition', '極軸とは、地球の自転軸の向きのことです', { term: '極軸' });
add('fact', '極軸を合わせると星を追えます');
add('recall-def', '覚えていますか。掩蔽とは何ですか', { expect: '隠れる' });
add('summary', '何の話をしてたっけ');
add('topic', 'ところで、望遠鏡の話をしよう');
add('fact', '昨日は望遠鏡を磨きました');
add('definition', 'ファインダーとは、星を探す小さな望遠鏡のことです', { term: 'ファインダー' });
add('recall-def', '覚えていますか。対日照とは何ですか', { expect: '光' });
add('recall-like', '私の好きなもの、何だっけ', { expect: '星空' });
add('plan', '来週、山の天文台に行きます');
add('promise', '今度、星空の写真を持ってくるね');
add('recall-def', '覚えていますか。極軸とは何ですか', { expect: '自転' });
add('fact', '今日は風が弱いです');
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '天文台' });
add('recall-def', '覚えていますか。流星群とは何ですか', { expect: '流れ星' });
add('summary', '何の話をしていましたか');
add('fact', 'そろそろ天文台に戻ります');
add('farewell', 'では、また明日');

const IMPROV_ANSWERS = [
  [/名前/, 'ソラです'],
  [/どんな話|何の話|話をしよう/, '星の話がいい'],
  [/好きな飲み物|飲み物は何/, '温かいココアが好きです'],
  [/好き/, '星空とココアが好きです'],
  [/どこ/, '天文台に行きました'],
  [/いつ/, '昨日の夜です'],
  [/仕事/, '天文台の助手です'],
  [/天気/, '今夜は晴れています'],
  [/大丈夫/, '大丈夫。ありがとう'],
  [/どうなった|それで/, '星がよく見えました'],
  [/どんなところ/, '静かな山の上です'],
  [/聞かせて|もっと|詳しく/, '星空は静かです'],
];
function improvAnswer(q) {
  for (const [re, ans] of IMPROV_ANSWERS) if (re.test(q)) return ans;
  return 'そうですね。星はきれいです';
}
function classify(reply, item) {
  const t = reply.text || '';
  const plan = reply.plan && reply.plan.kind;
  if (plan === 'repair-clarify' || /読めなかった|詳しく教えて/.test(t)) return 'repair';
  if (item && /^recall/.test(item.kind)) {
    return (item.expect && t.includes(item.expect)) ? 'recall-ok' : 'recall-fail';
  }
  if (/[？?]/.test(t)) return 'question';
  if (/fallback/.test(plan || '')) return 'fallback';
  return 'ack';
}
function stateHas(view, word) {
  const s = JSON.stringify(view.facts) + JSON.stringify(view.likes) +
    JSON.stringify(view.commonGround) + (view.userName || '');
  return s.includes(word);
}

async function run() {
  const c = F.createController();
  const ens = J.createEnsemble();
  const out = [];
  const M = { turns: 0, agendaTotal: AGENDA.length, agendaDone: 0,
    recallAttempts: 0, recallOk: 0, rephrases: 0, driftTurns: 0,
    returnAttempts: 0, returnOk: 0, improvAnswers: 0, repairs: 0,
    fallbacks: 0, questionsFromPico: 0 };
  const done = new Set();
  const queue = AGENDA.slice();
  const requeue = [];
  let sinceRequeue = 0;
  out.push('知識保持ペルソナ教師3「ソラ」（夜の天文台助手・質問多め）×ピコ 即興長ラリー');
  out.push(PERSONA.profile);
  out.push('アジェンダ ' + AGENDA.length + '項目。');
  out.push('');
  out.push('ピコ: ' + c.greeting());
  let pendingReturn = false;
  let lastReply = null;
  async function turn(say, note) {
    M.turns++;
    const r = await ens.judge(say, { controller: c });
    const reply = c.userTurn(say, { injected: r });
    const v = reply.view;
    out.push('');
    out.push('--- ターン ' + M.turns + (note ? '（' + note + '）' : '') + ' ---');
    out.push('ソラ: ' + say);
    out.push('ピコ: ' + reply.text);
    out.push('［plan］' + reply.plan.kind + ' 義務=' + v.obligations.length +
      ' スタック=[' + (v.topicStack || []).map(t => t.topic).join('→') + ']' +
      ' facts=' + Object.keys(v.facts).length +
      ' likes=' + JSON.stringify(v.likes) +
      ' ground=' + (v.groundLive != null ? v.groundLive : v.commonGround.length) +
      ' commitments=' + v.commitments.length);
    lastReply = reply;
    return reply;
  }
  while ((queue.length || requeue.length) && M.turns < 220) {
    let item;
    if (requeue.length && sinceRequeue >= 5) { item = requeue.shift(); sinceRequeue = 0; }
    else if (queue.length) { item = queue.shift(); sinceRequeue++; }
    else { item = requeue.shift(); sinceRequeue = 0; }
    let say = item.say;
    if (pendingReturn && item.kind !== 'farewell') {
      say = '話を戻すと、' + say;
      M.returnAttempts++;
    }
    const wasReturn = pendingReturn;
    pendingReturn = false;
    let reply = await turn(say, 'アジェンダ#' + item.id + ' ' + item.kind);
    let cls = classify(reply, item);
    if (wasReturn && cls !== 'repair' && cls !== 'fallback') M.returnOk++;
    let tries = 0;
    while (cls === 'repair' && tries < 2) {
      M.repairs++; M.rephrases++; tries++;
      const short = item.term ? item.term + 'の話です'
        : say.replace(/^(話を戻すと、)/, '').split('。')[0] + 'です';
      reply = await turn(short, '言い直し');
      cls = classify(reply, item);
      if (cls !== 'repair') {
        reply = await turn(say.replace(/^(話を戻すと、)/, ''), '再提示');
        cls = classify(reply, item);
      }
    }
    if (/^recall/.test(item.kind)) {
      M.recallAttempts++;
      if (cls === 'recall-ok') { M.recallOk++; done.add(item.id); }
      else {
        M.rephrases++;
        reply = await turn('ヒントは「' + (item.term || item.expect) + '」です', 'ヒント');
        if (!item.retried) { item.retried = true; requeue.push(item); }
        cls = classify(reply, null);
      }
    } else if (item.kind === 'definition') {
      if (stateHas(reply.view, item.term)) done.add(item.id);
      else if (!item.retried) { item.retried = true; requeue.push(item); }
    } else if (item.expectState) {
      if (stateHas(reply.view, item.expectState)) done.add(item.id);
    } else if (item.kind === 'name') {
      if (reply.view.userName === PERSONA.name) done.add(item.id);
    } else if (cls !== 'repair' && cls !== 'fallback') {
      done.add(item.id);
    }
    if (cls === 'fallback') M.fallbacks++;
    if (cls === 'question' && queue.length) {
      M.questionsFromPico++;
      const r2 = await turn(improvAnswer(reply.text), '即興回答');
      M.improvAnswers++; M.driftTurns++;
      if (classify(r2, null) === 'question') {
        M.questionsFromPico++;
        await turn(improvAnswer(r2.text), '即興回答2');
        M.improvAnswers++; M.driftTurns++;
      }
      pendingReturn = true;
    }
  }
  M.agendaDone = done.size;
  M.agendaMissed = AGENDA.filter(a => !done.has(a.id))
    .map(a => '#' + a.id + ' ' + a.kind + '「' + a.say + '」');
  const v = lastReply.view;
  out.push('');
  out.push('=== 指標 ===');
  out.push(JSON.stringify(M, null, 2));
  out.push('最終状態: 名前=' + v.userName + ' facts=' + JSON.stringify(v.facts) +
    ' likes=' + JSON.stringify(v.likes) +
    ' ground=' + (v.groundLive != null ? v.groundLive : v.commonGround.length) +
    ' commitments=' + v.commitments.length + ' 義務残=' + v.obligations.length +
    ' スタック=[' + (v.topicStack || []).map(t => t.topic).join('→') + ']');
  fs.writeFileSync(path.join(__dirname, '..', 'knowledge_teacher3_rally.txt'),
    out.join('\n') + '\n');
  console.log(JSON.stringify(M, null, 2));
  console.log('final:', v.userName, JSON.stringify(v.facts),
    JSON.stringify(v.likes), 'oblig', v.obligations.length);
}
run().catch(e => { console.error(e); process.exit(1); });
