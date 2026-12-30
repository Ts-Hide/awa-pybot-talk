/* knowledge-teacher2-rally.js — 第二の知識保持ペルソナ教師（並列ラリー）
   海辺のパン職人「ウミ」。断片寄りの話し方だが、ピコ返答に即興適応し
   アジェンダへ戻る。共有エンジンは読むだけ（並列作業のため未編集）。
   実行: node test/knowledge-teacher2-rally.js
   出力: knowledge_teacher2_rally.txt */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('../foundation.js');
const J = require('../judges.js');

const PERSONA = {
  name: 'ウミ',
  profile: '41歳、海辺の小さなパン屋の職人。朝は海、昼は窯。言葉は短め。',
};

const AGENDA = [];
function add(kind, say, opt) {
  AGENDA.push(Object.assign({ id: AGENDA.length + 1, kind, say }, opt || {}));
}
/* 断片寄り: 短い文・体言止め・言いさしを混ぜる */
add('name', 'あの、名前…ウミ');
add('topic', 'パンの話…かな');
add('fact', '昨日は港へ行った');
add('correction', 'あ、違う、港じゃなくて…市場でした', { expectState: '市場' });
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '市場' });
add('like', '塩パンが好きです', { expectState: '塩パン' });
add('like', '海も好き', { expectState: '海' });
add('fact', '仕事はパン職人です');
add('fact', '朝四時に起きます');
add('definition', 'ルヴァンとは、天然酵母の種のことです', { term: 'ルヴァン' });
add('definition', 'クープとは、パンの表面の切り込みのことです', { term: 'クープ' });
add('fact', '今朝はクープがきれいに開きました');
add('recall-def', '覚えていますか。ルヴァンとは何ですか', { expect: '酵母' });
add('fact', '先週は島へ行きました');
add('fact', '船に乗りました');
add('definition', 'バヌトンとは、発酵に使う籠のことです', { term: 'バヌトン' });
add('like', 'あんパンが好きです', { expectState: 'あんパン' });
add('recall-like', '私の好きな食べ物は何ですか', { expect: '塩パン' });
add('fact', '雨の日は窯の掃除をします');
add('dislike', '湿気は苦手です');
add('definition', 'オートリーズとは、生地を休ませる工程のことです', { term: 'オートリーズ' });
add('fact', '夏は海で泳ぎます');
add('plan', '来月、新しい窯を買います');
add('promise', '明日、焼きたてのパンをあげるね');
add('recall-def', '覚えていますか。クープとは何ですか', { expect: '切り込み' });
add('summary', '何の話をしていましたか');
add('topic', 'ところで、海の話をしよう');
add('like', '夕焼けが好きです', { expectState: '夕焼け' });
add('fact', '昨夜は波の音を聞きました');
add('definition', '潮騒とは、波の音のこと', { term: '潮騒' });
add('fact', '潮騒は夜に大きく聞こえます');
add('recall-def', '覚えていますか。バヌトンとは何ですか', { expect: '籠' });
add('fact', '冬は牡蠣を食べます');
add('correction', 'すみません、牡蠣ではなく帆立でした', { expectState: '帆立' });
add('fact', '手首が少し痛いです');
add('fact', '整体で診てもらいました');
add('definition', 'プールとは、酵母の元種のこと', { term: 'プール' });
add('fact', 'プールは毎日継ぎます');
add('recall-def', '覚えていますか。オートリーズとは何ですか', { expect: '休ませる' });
add('invite', '今度の日曜、一緒に海へ行きませんか');
add('fact', '新しい粉を買いました');
add('definition', 'ミッシュとは、ドイツの混ぜ粉パンのことです', { term: 'ミッシュ' });
add('fact', 'ミッシュは酸味があります');
add('recall-def', '覚えていますか。潮騒とは何ですか', { expect: '波' });
add('summary', '何の話をしてたっけ');
add('topic', 'ところで、窯の話をしよう');
add('fact', '昨日は窯を温めました');
add('definition', '薪窯とは、薪で焼く窯のことです', { term: '薪窯' });
add('recall-def', '覚えていますか。ミッシュとは何ですか', { expect: 'パン' });
add('recall-like', '私の好きなもの、何だっけ', { expect: '塩パン' });
add('plan', '来週、港の朝市に行きます');
add('promise', '今度、塩パンを持ってくるね');
add('recall-def', '覚えていますか。薪窯とは何ですか', { expect: '薪' });
add('fact', '今日は風が強いです');
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '市場' });
add('recall-def', '覚えていますか。ルヴァンとは何ですか', { expect: '酵母' });
add('summary', '何の話をしていましたか');
add('fact', 'そろそろ店に戻ります');
add('farewell', 'では、また明日');

const IMPROV_ANSWERS = [
  [/名前/, 'ウミです'],
  [/どんな話|何の話|話をしよう/, 'パンの話がいい'],
  [/好きな食べ物|食べ物は何/, '塩パンが好きです'],
  [/好き/, 'パンと海が好きです'],
  [/どこ/, '市場に行きました'],
  [/いつ/, '昨日です'],
  [/仕事/, 'パン職人です'],
  [/天気/, '今日は風が強いです'],
  [/大丈夫/, '大丈夫。ありがとう'],
  [/どうなった|それで/, '無事に焼けました'],
  [/どんなところ/, '静かな海辺です'],
  [/聞かせて|もっと|詳しく/, '窯の火は温かいです'],
];
function improvAnswer(q) {
  for (const [re, ans] of IMPROV_ANSWERS) if (re.test(q)) return ans;
  return 'そうですね。海は気持ちいいです';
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
  out.push('知識保持ペルソナ教師2「ウミ」（海辺のパン職人・断片寄り）×ピコ 即興長ラリー');
  out.push(PERSONA.profile);
  out.push('アジェンダ ' + AGENDA.length + '項目。並列ラリー（共有エンジン未編集）。');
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
    out.push('ウミ: ' + say);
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
  fs.writeFileSync(path.join(__dirname, '..', 'knowledge_teacher2_rally.txt'),
    out.join('\n') + '\n');
  console.log(JSON.stringify(M, null, 2));
  console.log('final:', v.userName, JSON.stringify(v.facts),
    JSON.stringify(v.likes), 'oblig', v.obligations.length);
}
run().catch(e => { console.error(e); process.exit(1); });
