/* persona-rallies.js — 3ペルソナ×ピコ ラリー（judges＋foundation注入経路）
   実行: node test/persona-rallies.js
   出力: persona_terse_rally.txt / persona_fragment_rally.txt /
         persona_topicjump_rally.txt（リポジトリ直下） */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('../foundation.js');
const J = require('../judges.js');

const PERSONAS = [
  {
    id: 'terse',
    file: 'persona_terse_rally.txt',
    title: '簡潔で丁寧な男性（タクヤ）×ピコ 会話ラリー',
    desc: '短文・丁寧体・簡潔。仕事／趣味／食べ物／旅行／健康／天気／レトロ等、話題を変えながら25ターン。',
    speaker: 'タクヤ',
    utterances: [
      'タクヤです',
      '仕事の話をしましょう',
      '今日は現場でした。疲れました',
      '腰が痛いです',
      '休みは釣りです',
      'ブラックバスが好きです',
      'ブラックバスとは、淡水に住む肉食の魚です',
      '覚えていますか。ブラックバスとは何ですか',
      '私の好きな魚は何ですか',
      '昨日は琵琶湖に行きました',
      '昨日どこへ行ったか覚えていますか',
      'すみません、琵琶湖ではなく霞ヶ浦でした',
      '昼食は味噌ラーメンでした',
      '明日も雨でしょうか',
      '雨なら家でファミコンをします',
      'ファミコンとは、任天堂の8ビット家庭用ゲーム機です',
      'よく覚えていますね。すごいです',
      '来月、北海道へ行きます',
      '飛行機は苦手です。船で行きます',
      '血圧が高いと言われました',
      '塩分を減らすよう言われました',
      '今度の日曜、一緒に釣りに行きませんか',
      '竿はお貸しします',
      '何の話をしていましたか',
      'では、また明日',
    ],
  },
  {
    id: 'fragment',
    file: 'persona_fragment_rally.txt',
    title: '断片で話す相手（ミオ）×ピコ 会話ラリー',
    desc: '言い淀み・途切れ・断片・自己修復が多い話し方。旅行／食べ物／仕事／健康／趣味／天気／レトロ等25ターン。',
    speaker: 'ミオ',
    utterances: [
      'あの、名前…ミオ',
      'えっと、旅行の話…かな',
      '京都、去年…',
      '紅葉が、すごく…',
      'あ、でも雨で…',
      '宿が、川の近くで…',
      '朝ごはん、湯豆腐…',
      '湯豆腐が好き、かも',
      'あの、湯豆腐とは…豆腐を温めた、やつ',
      '覚えてる？ 湯豆腐',
      '私の好きなもの、何だっけ',
      '仕事は…事務、かな',
      'パソコン、ずっと見てて…目が',
      '肩も、こってて…',
      '昨日、病院…行った',
      '昨日どこ行ったか、覚えてる？',
      'あ、違う、病院じゃなくて…整体',
      '趣味は…写真、かな',
      '猫を、撮るのが…',
      '明日、晴れる…かな',
      '晴れたら、公園…',
      'レトロなカメラ、持ってて…',
      'フィルムカメラとは、フィルムで撮るカメラ…だよ',
      '何の話、してたっけ…',
      'またね…明日も、話そ',
    ],
  },
  {
    id: 'topicjump',
    file: 'persona_topicjump_rally.txt',
    title: '話題が飛ぶ相手（サクラ）×ピコ 会話ラリー',
    desc: '話題が次々に飛び、前に戻ったりする話し方。天気／食べ物／仕事／旅行／健康／趣味／レトロ等25ターン。',
    speaker: 'サクラ',
    utterances: [
      'サクラです。よろしくね',
      '今日は天気の話をしよう',
      '朝から雨で、洗濯物が乾かないの',
      'ところで、昨日のカレー美味しかった',
      'カレーは辛口が好き',
      'あ、仕事の会議、明日だった',
      '資料まだ作ってない',
      'そういえば来月、沖縄に行くの',
      '海で泳ぎたいな',
      'でも日焼けが心配',
      '健康診断の結果、まだ見てない',
      '話は変わるけど、猫を飼い始めた',
      '名前はモチ',
      'モチとは、うちの白い猫のことだよ',
      '覚えてる？ モチって何',
      '私の好きな食べ物は何だっけ',
      'あ、天気の話に戻ろう',
      '明日は晴れるかな',
      '晴れたら洗濯物を外に干したい',
      'ところでレトロゲームにハマってる',
      'ゲームボーイとは、任天堂の携帯ゲーム機だよ',
      '休みの日はゲームばかり',
      '沖縄の話に戻るけど、飛行機予約した',
      '何の話をしてたっけ',
      'また明日ね、続き話そう',
    ],
  },
];

async function run(p) {
  const c = F.createController();
  const ens = J.createEnsemble(); /* 規則のみ（埋め込みはVM到達不可） */
  const out = [];
  out.push(p.title + '（judges＋foundation、Node実行）');
  out.push(p.desc);
  out.push('判定機: 規則6種のみ。埋め込み判定機はVMからCDN到達不可のため未使用。');
  out.push('');
  out.push('ピコ: ' + c.greeting());
  for (let i = 0; i < p.utterances.length; i++) {
    const text = p.utterances[i];
    const r = await ens.judge(text, { controller: c });
    const reply = c.userTurn(text, { injected: r });
    const v = reply.view;
    out.push('');
    out.push('--- ターン ' + (i + 1) + '/25 ---');
    out.push(p.speaker + ': ' + text);
    out.push('［投票］' + r.votes.map(x =>
      x.judge + '=' + x.label + '(' + x.confidence.toFixed(2) + ')').join(' / '));
    out.push('［結合］act=' + r.combined.act +
      ' margin=' + (r.combined.margin === null
        ? 'null(単独投票)' : r.combined.margin.toFixed(3)) +
      ' disagree=' + r.combined.disagree + ' ambiguous=' + r.ambiguous);
    out.push('ピコ: ' + reply.text);
    if (reply.lint && reply.lint.fixes.length)
      out.push('［lint］' + reply.lint.fixes.map(f =>
        f.rule + ': 「' + f.before + '」→「' + f.after + '」').join(' / '));
    out.push('［plan］' + reply.plan.kind +
      ' ［effects］' + JSON.stringify(reply.effects));
    out.push('［状態］名前=' + (v.userName || '（未）') +
      ' 話題=' + (v.lastTopic || '（未）') +
      ' スタック=[' + (v.topicStack || []).map(t =>
        t.topic + (t.kind === 'subtopic' ? '(小)' : '')).join('→') + ']' +
      ' 義務=' + JSON.stringify(v.obligations) +
      ' facts=' + JSON.stringify(v.facts) +
      ' likes=' + JSON.stringify(v.likes) +
      ' commitments=' + v.commitments.length +
      ' ground=' + (v.groundLive!=null?v.groundLive:v.commonGround.length) +
      ' stats=' + JSON.stringify(v.stats));
  }
  const dest = path.join(__dirname, '..', p.file);
  fs.writeFileSync(dest, out.join('\n') + '\n');
  console.log(p.file + ' written (' + p.utterances.length + ' turns)');
}

(async () => {
  for (const p of PERSONAS) await run(p);
})().catch(e => { console.error(e); process.exit(1); });
