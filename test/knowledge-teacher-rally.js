/* knowledge-teacher-rally.js — 知識保持ペルソナ教師の即興長ラリー
   実行: node test/knowledge-teacher-rally.js
   出力: knowledge_teacher_rally.txt（リポジトリ直下）

   設計（PERSONA_RALLIES.md「知識保持ペルソナ教師と即興ラリー」）:
   - コーパス本文は使わない。話題・行為・知識の型だけを蒸留し、
     オリジナルの知識カードを持つペルソナ「アオイ」が教師になる。
   - ペルソナは知識アジェンダ（事実・定義・好み・訂正・約束・想起確認・
     要約確認）を順序付きで持ち、ピコ返答を分類して即興適応する:
     質問には答える／修復要求には短く言い換える／想起失敗には
     ヒントを出して後で再確認する／逸れたら1〜2ターン付き合って
     「話を戻すと」でアジェンダへ戻る。
   - アジェンダ完了は状態（名前・facts・likes・共通基盤・約束）または
     想起返答への期待語包含で判定する。 */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('../foundation.js');
const J = require('../judges.js');

/* ---------- 知識カード（オリジナル） ---------- */
const PERSONA = {
  name: 'アオイ',
  profile: '34歳、山岳ガイドの補助。山と温泉と星空が好き。',
  likes: ['そば', '温泉', '星空', '山小屋のカレー'],
  definitions: [
    ['雲海', '山の上から見下ろす雲の海のこと'],
    ['稜線', '山の尾根のいちばん高い線のこと'],
    ['山小屋', '登山者が泊まる山の中の宿のこと'],
    ['沢登り', '沢の中を登っていく登山のこと'],
    ['高山植物', '高い山にだけ咲く植物のこと'],
    ['ビバーク', '山で緊急に野宿すること'],
    ['ケルン', '石を積んで作る道しるべのこと'],
    ['雪渓', '夏まで残る雪の谷のこと'],
  ],
};

/* ---------- アジェンダ ----------
   kind: name/topic/fact/definition/like/dislike/plan/correction/
         promise/invite/recall-def/recall-like/recall-place/summary/farewell
   say: ペルソナ発話（variants は言い直し用）
   expect: 想起返答に含まれるべき語 / check: 状態判定関数名 */
const AGENDA = [];
function add(kind, say, opt) {
  AGENDA.push(Object.assign({ id: AGENDA.length + 1, kind, say }, opt || {}));
}

add('name', 'アオイと申します。山のガイドをしています');
add('topic', '山の話をいたしましょうか');
add('fact', '昨日は車山に行きました');
add('correction', 'すみません、車山ではなく霧ヶ峰でした',
  { expectState: '霧ヶ峰' });
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '霧ヶ峰' });
add('like', 'そばが好きです', { expectState: 'そば' });
add('like', '温泉も好きです', { expectState: '温泉' });
add('fact', '仕事は山岳ガイドの補助です');
add('fact', '週に三回、山に登ります');
add('definition', '雲海とは、山の上から見下ろす雲の海のことです',
  { term: '雲海' });
add('definition', '稜線とは、山の尾根のいちばん高い線のことです',
  { term: '稜線' });
add('fact', '今朝は雲海が見えました');
add('recall-def', '覚えていますか。雲海とは何ですか', { expect: '雲' });
add('fact', '先週は北アルプスに行きました');
add('fact', '山小屋に泊まりました');
add('definition', '山小屋とは、登山者が泊まる山の中の宿のことです',
  { term: '山小屋' });
add('like', '山小屋のカレーが好きです', { expectState: 'カレー' });
add('recall-like', '私の好きな食べ物は何ですか', { expect: 'そば' });
add('fact', '雨の日は家で地図を眺めます');
add('dislike', '雷は苦手です');
add('definition', '沢登りとは、沢の中を登っていく登山のことです',
  { term: '沢登り' });
add('fact', '夏は沢登りをします');
add('plan', '来月、槍ヶ岳に行きます');
add('promise', '明日、山の写真を見せてあげるね');
add('recall-def', '覚えていますか。稜線とは何ですか', { expect: '尾根' });
add('summary', '何の話をしていましたか');
add('topic', 'ところで、星空の話をしよう');
add('like', '星空が好きです', { expectState: '星空' });
add('fact', '昨夜は流れ星を見ました');
add('definition', '高山植物とは、高い山にだけ咲く植物のことです',
  { term: '高山植物' });
add('fact', '高山植物は夏に咲きます');
add('recall-def', '覚えていますか。高山植物とは何ですか', { expect: '植物' });
add('fact', '冬はスキーをします');
add('correction', 'すみません、スキーではなくスノーボードでした',
  { expectState: 'スノーボード' });
add('fact', '膝が少し痛いです');
add('fact', '病院で診てもらいました');
add('definition', 'ビバークとは、山で緊急に野宿することです',
  { term: 'ビバーク' });
add('fact', 'ビバークはしたことがありません');
add('recall-def', '覚えていますか。山小屋とは何ですか', { expect: '宿' });
add('invite', '今度の日曜、一緒に山に行きませんか');
add('fact', '登山靴を新しく買いました');
add('definition', 'ケルンとは、石を積んで作る道しるべのことです',
  { term: 'ケルン' });
add('fact', '霧の日はケルンが頼りです');
add('recall-def', '覚えていますか。沢登りとは何ですか', { expect: '沢' });
add('summary', '何の話をしてたっけ');
add('topic', 'ところで、温泉の話をしよう');
add('fact', '昨日は温泉に入りました');
add('fact', '露天風呂が気持ちよかったです');
add('definition', '雪渓とは、夏まで残る雪の谷のことです', { term: '雪渓' });
add('fact', '雪渓は夏でも冷たいです');
add('recall-def', '覚えていますか。ケルンとは何ですか', { expect: '石' });
add('recall-like', '私の好きなもの、何だっけ', { expect: 'そば' });
add('plan', '来週、八ヶ岳に行きます');
add('promise', '今度、温泉まんじゅうを持ってくるね');
add('fact', '温泉まんじゅうは黒糖味が好きです');
add('recall-def', '覚えていますか。ビバークとは何ですか', { expect: '野宿' });
add('fact', '今日は天気がいいです');
add('fact', '明日は雨の予報です');
add('recall-def', '覚えていますか。雪渓とは何ですか', { expect: '雪' });
add('summary', '何の話をしていましたか');
/* 長期保持の再確認サイクル（間隔を空けた想起） */
add('recall-def', '覚えていますか。雲海とは何ですか', { expect: '雲' });
add('fact', '山の天気は変わりやすいです');
add('recall-place', '昨日どこへ行ったか覚えていますか', { expect: '霧ヶ峰' });
add('fact', '地図を読むのが得意です');
add('recall-def', '覚えていますか。稜線とは何ですか', { expect: '尾根' });
add('like', '朝焼けが好きです', { expectState: '朝焼け' });
add('recall-like', '私の好きな食べ物は何ですか', { expect: 'そば' });
add('fact', '来年は海外の山に行きます');
add('summary', '何の話をしてたっけ');
add('fact', 'そろそろ帰ります');
add('farewell', 'では、また明日');

/* ピコの質問への即興回答（知識カードから答える） */
const IMPROV_ANSWERS = [
  [/名前/, 'アオイです'],
  [/どんな話|何の話|話をしよう/, '山の話がいいです'],
  [/好きな食べ物|食べ物は何/, 'そばが好きです'],
  [/好き/, '山と温泉と星空が好きです'],
  [/どこ/, '霧ヶ峰に行きました'],
  [/いつ/, '昨日です'],
  [/仕事/, '山岳ガイドの補助です'],
  [/天気/, '今日は晴れています'],
  [/大丈夫/, '大丈夫です。ありがとう'],
  [/どうなった|それで/, '無事に帰ってきました'],
  [/どんなところ/, '静かで気持ちいいところです'],
  [/聞かせて|もっと|詳しく/, '山の空気は冷たくて気持ちいいです'],
];
function improvAnswer(question) {
  for (const [re, ans] of IMPROV_ANSWERS) if (re.test(question)) return ans;
  return 'そうですね。山は気持ちいいです';
}

/* ピコ返答の分類 */
function classify(reply, item) {
  const t = reply.text || '';
  const plan = reply.plan && reply.plan.kind;
  if (plan === 'repair-clarify' || /読めなかった|詳しく教えて/.test(t))
    return 'repair';
  if (item && /^recall/.test(item.kind)) {
    if (item.expect && t.includes(item.expect)) return 'recall-ok';
    return 'recall-fail';
  }
  if (/[？?]$/.test(t.trim()) || /[？?]/.test(t)) return 'question';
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
  const M = {
    turns: 0, agendaTotal: AGENDA.length, agendaDone: 0,
    recallAttempts: 0, recallOk: 0, rephrases: 0,
    driftTurns: 0, returnAttempts: 0, returnOk: 0,
    improvAnswers: 0, repairs: 0, fallbacks: 0,
    questionsFromPico: 0, samples: [],
  };
  const done = new Set();
  const queue = AGENDA.slice();
  const requeue = []; /* 想起失敗の再確認（間隔を空ける） */
  let sinceRequeue = 0;

  out.push('知識保持ペルソナ教師「アオイ」×ピコ 即興長ラリー');
  out.push(PERSONA.profile);
  out.push('アジェンダ ' + AGENDA.length + '項目。ピコ返答に即興適応し、' +
    '逸れたら1〜2ターン付き合ってアジェンダへ戻る。');
  out.push('判定機: 規則6種のみ（埋め込みはVM到達不可）。');
  out.push('');
  out.push('ピコ: ' + c.greeting());

  let pendingReturn = false; /* 次のアジェンダ発話に戻り句を付ける */
  let lastReply = null;

  async function turn(say, note) {
    M.turns++;
    const r = await ens.judge(say, { controller: c });
    const reply = c.userTurn(say, { injected: r });
    const v = reply.view;
    out.push('');
    out.push('--- ターン ' + M.turns + (note ? '（' + note + '）' : '') + ' ---');
    out.push('アオイ: ' + say);
    out.push('ピコ: ' + reply.text);
    out.push('［plan］' + reply.plan.kind +
      ' 義務=' + v.obligations.length +
      ' スタック=[' + (v.topicStack || []).map(t => t.topic).join('→') + ']' +
      ' facts=' + Object.keys(v.facts).length +
      ' likes=' + JSON.stringify(v.likes) +
      ' ground=' + (v.groundLive!=null?v.groundLive:v.commonGround.length) +
      ' commitments=' + v.commitments.length);
    if (M.turns % 25 === 0) {
      M.samples.push({ turn: M.turns, obligations: v.obligations.length,
        stackDepth: (v.topicStack || []).length,
        ground: (v.groundLive!=null?v.groundLive:v.commonGround.length),
        facts: Object.keys(v.facts).length,
        commitments: v.commitments.length });
    }
    lastReply = reply;
    return reply;
  }

  while ((queue.length || requeue.length) && M.turns < 220) {
    /* 再確認は5ターン空けて差し込む */
    let item;
    if (requeue.length && sinceRequeue >= 5) {
      item = requeue.shift(); sinceRequeue = 0;
    } else if (queue.length) {
      item = queue.shift(); sinceRequeue++;
    } else {
      item = requeue.shift(); sinceRequeue = 0;
    }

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

    /* 修復要求: 短く言い換えて再提示（最大2回） */
    let tries = 0;
    while (cls === 'repair' && tries < 2) {
      M.repairs++; M.rephrases++; tries++;
      const short = item.term ? item.term + 'の話です'
        : say.replace(/^(話を戻すと、)/, '').split('。')[0] + 'です';
      reply = await turn(short, '言い直し');
      cls = classify(reply, item);
      if (cls !== 'repair') {
        /* 言い換えが通ったら元の内容をもう一度短く伝える */
        reply = await turn(say.replace(/^(話を戻すと、)/, ''),
          '再提示');
        cls = classify(reply, item);
      }
    }

    /* 想起判定 */
    if (/^recall/.test(item.kind)) {
      M.recallAttempts++;
      if (cls === 'recall-ok') {
        M.recallOk++; done.add(item.id);
      } else {
        /* ヒントを出して後で再確認 */
        M.rephrases++;
        const hint = item.term || item.expect;
        reply = await turn('ヒントは「' + hint + '」です', 'ヒント');
        if (!item.retried) {
          item.retried = true;
          requeue.push(item);
        }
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

    /* ピコが質問してきたら即興で答える（1ターン付き合う） */
    if (cls === 'question' && queue.length) {
      M.questionsFromPico++;
      const ans = improvAnswer(reply.text);
      const r2 = await turn(ans, '即興回答');
      M.improvAnswers++; M.driftTurns++;
      const cls2 = classify(r2, null);
      if (cls2 === 'question') {
        /* もう1ターンだけ付き合う */
        M.questionsFromPico++;
        await turn(improvAnswer(r2.text), '即興回答2');
        M.improvAnswers++; M.driftTurns++;
      }
      pendingReturn = true; /* 次はアジェンダへ戻る */
    }
  }

  M.agendaDone = done.size;
  const finalView = lastReply.view;
  out.push('');
  out.push('=== 指標 ===');
  out.push(JSON.stringify(M, null, 2));
  out.push('最終状態: 名前=' + finalView.userName +
    ' facts=' + JSON.stringify(finalView.facts) +
    ' likes=' + JSON.stringify(finalView.likes) +
    ' ground=' + (finalView.groundLive!=null?finalView.groundLive:finalView.commonGround.length) +
    ' commitments=' + finalView.commitments.length +
    ' 義務残=' + finalView.obligations.length +
    ' スタック=[' + (finalView.topicStack || []).map(t => t.topic).join('→') + ']');

  const dest = path.join(__dirname, '..', 'knowledge_teacher_rally.txt');
  fs.writeFileSync(dest, out.join('\n') + '\n');
  console.log(JSON.stringify(M, null, 2));
  console.log('final:', finalView.userName, JSON.stringify(finalView.facts),
    JSON.stringify(finalView.likes), 'ground', (finalView.groundLive!=null?finalView.groundLive:finalView.commonGround.length),
    'oblig', finalView.obligations.length);
}

run().catch(e => { console.error(e); process.exit(1); });
