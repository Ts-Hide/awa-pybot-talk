/* sakikoto-judges-rally.js — 咲琴25ターンを判定機アンサンブル経由で再生。
   投票カードを foundation へ注入し、応答は投票結果で決まる。
   実行: node test/sakikoto-judges-rally.js > sakikoto_judges_rally_v9.txt */
'use strict';
const F = require('../foundation.js');
const J = require('../judges.js');

const UTTERANCES = [
  '咲琴と申します。よろしくお願いしますね',
  '源氏物語の話をいたしましょうか',
  '今朝、桐壺の巻を読み返していたのです',
  '光源氏の母の、儚い美しさが心に残ります',
  'お茶を淹れながら読むのが、私の楽しみです',
  '抹茶も好きですが、普段はほうじ茶を飲みます',
  '昨日は近くの川沿いを散歩しました',
  '桜のつぼみが、少しふくらんでいましたよ',
  'あら、私の名前は咲琴です。覚えてくださいね',
  '春は、物語の中でも心が動く季節ですね',
  '源氏物語では、夕顔の巻が好きです',
  '夕顔とは、光源氏が愛した儚い女性のことです',
  '夕顔って覚えていますか？',
  'すごいですね、よく覚えていました',
  '私は図書館で働いています',
  '休みの日は、写本の写真を眺めたりします',
  '今夜は雨の音を聞きながら、若紫の巻を読むつもりです',
  '若紫とは、のちに紫の上となる少女のことです',
  '私の好きな巻は何でしたか？',
  '昨日はどこを散歩しましたか？',
  '違うのです、昨日は川沿いではなく、神社の庭を散歩しました',
  '明日も川沿いを一緒に散歩しませんか',
  'その前に、ほうじ茶を淹れて差し上げますね',
  '何の話をしていましたか？',
  'また明日、続きをお話ししましょう',
];

(async () => {
  const c = F.createController();
  const ens = J.createEnsemble(); /* 規則のみ（埋め込みはVM到達不可） */
  console.log('咲琴×ピコ 会話ラリー v9（judges＋foundation、Node実行）');
  console.log('条件: 前回 sakikoto_judges_rally_v8.txt と同じ咲琴発話25ターン・同じ順序。');
  console.log('変更: 次課題1-5対応（安全な実体受け止め／骨格語順／定義主語・想起部分一致／好み想起／要約材料）。');
  console.log('判定機: 規則6種のみ。埋め込み判定機はVMからCDN到達不可のため未使用。');
  console.log('');
  console.log('ピコ: ' + c.greeting());
  for (let i = 0; i < UTTERANCES.length; i++) {
    const text = UTTERANCES[i];
    const r = await ens.judge(text, { controller: c });
    const reply = c.userTurn(text, { injected: r });
    const v = reply.view;
    console.log('');
    console.log('--- ターン ' + (i + 1) + '/25 ---');
    console.log('咲琴: ' + text);
    console.log('［投票］' + r.votes.map(x =>
      x.judge + '=' + x.label + '(' + x.confidence.toFixed(2) + ')').join(' / '));
    console.log('［結合］act=' + r.combined.act +
      ' margin=' + (r.combined.margin === null
        ? 'null(単独投票)' : r.combined.margin.toFixed(3)) +
      ' disagree=' + r.combined.disagree + ' ambiguous=' + r.ambiguous);
    console.log('ピコ: ' + reply.text);
    if (reply.lint && reply.lint.fixes.length)
      console.log('［lint］' + reply.lint.fixes.map(f =>
        f.rule + ': 「' + f.before + '」→「' + f.after + '」').join(' / '));
    console.log('［plan］' + reply.plan.kind +
      ' ［effects］' + JSON.stringify(reply.effects));
    console.log('［状態］名前=' + (v.userName || '（未）') +
      ' 話題=' + (v.lastTopic || '（未）') +
      ' スタック=[' + (v.topicStack||[]).map(t=>t.topic+(t.kind==='subtopic'?'(小)':'')).join('→') + ']' +
      ' 義務=' + JSON.stringify(v.obligations) +
      ' facts=' + JSON.stringify(v.facts) +
      ' likes=' + JSON.stringify(v.likes) +
      ' commitments=' + v.commitments.length +
      ' ground=' + (v.groundLive!=null?v.groundLive:v.commonGround.length) +
      ' stats=' + JSON.stringify(v.stats));
  }
})().catch(e => { console.error(e); process.exit(1); });
