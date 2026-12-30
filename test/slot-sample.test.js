/* Hand-labelled skeleton slot semantic sample (original sentences).
   Measures act / predicate frame / ARG0 / ARG1 / ARG2 / modifier
   accuracy separately: round-trip agreement alone cannot detect
   swapped or merged slots. Labels are the intended reading. */
'use strict';
const Skeleton = require('../skeleton.js');
// [text, act, frame, ARG0, ARG1, ARG2, {modifier: text}]
const SAMPLE = [
  ['私は昨日京都で写真を撮りました','assert','photograph','私','写真',null,{time:'昨日',place:'京都'}],
  ['彼女は駅で友達に会いました','assert','meet','彼女',null,'友達',{place:'駅'}],
  ['彼は先生に本を貸しました','assert','lend','彼','本','先生',{}],
  ['母は子供に絵本を読んであげました','assert','read','母','絵本','子供',{}],
  ['私は病院で診察を受けました','assert','receive','私','診察',null,{place:'病院'}],
  ['彼は電車で会社へ行きました','assert','go','彼',null,'会社',{instrument:'電車'}],
  ['私は家で本を読んだ','assert','read','私','本',null,{place:'家'}],
  ['雨なら家でファミコンをします','assert','do','私','ファミコン',null,{place:'家',condition:'雨なら'}],
  ['晴れたら洗濯物を外に干したい','assert','dry','私','洗濯物','外',{condition:'晴れたら'}],
  ['私は仕事で疲れた','assert','tired','私',null,null,{cause:'仕事'}],
  ['ラーメンが好きです','assert','like','私','ラーメン',null,{}],
  ['京都に行きたい','assert','go','私',null,'京都',{}],
  ['彼は速く走る','assert','run','彼',null,null,{manner:'速く'}],
  ['私はスマホで写真を撮った','assert','photograph','私','写真',null,{instrument:'スマホ'}],
  ['彼女は歌が上手です','assert','skill','彼女','歌',null,{}],
  ['本は机の上にある','assert','exist',null,'本','机の上',{}],
  ['私は明日友達と映画を見る','assert','see','私','映画',null,{time:'明日',comitative:'友達'}],
  ['彼は窓を開けた','assert','open','彼','窓',null,{}],
  ['私は水を飲みたい','assert','drink','私','水',null,{}],
  ['先生は学生に質問した','assert','ask','先生',null,'学生',{}],
  ['病院で診てもらった','assert','examine','私',null,null,{place:'病院'}],
  ['友達が本を貸してくれた','assert','lend','友達','本',null,{}],
  ['私は先生に質問してもらった','assert','ask','私',null,'先生',{}],
  ['部屋には本がある','assert','exist',null,'本','部屋',{}],
  ['机の上に本がある','assert','exist',null,'本','机の上',{}],
  ['彼は駅から家まで歩いた','assert','walk','彼',null,null,{source:'駅',goal:'家'}],
  ['私は朝から晩まで働いた','assert','work','私',null,null,{source:'朝',goal:'晩'}],
  ['彼女は日本語を上手に話す','assert','talk','彼女','日本語',null,{manner:'上手'}],
  ['彼はゆっくりドアを開けた','assert','open','彼','ドア',null,{manner:'ゆっくり'}],
  ['私は水をたくさん飲んだ','assert','drink','私','水',null,{manner:'たくさん'}],
  ['あなたはハンバーグを知っていますか','question','know','あなた','ハンバーグ',null,{}],
  ['今日は仕事で疲れた','assert','tired','私',null,null,{time:'今日',cause:'仕事'}],
  ['私は昨日友達に手紙を送った','assert','send','私','手紙','友達',{time:'昨日'}],
  ['彼は会社で会議をした','assert','do','彼','会議',null,{place:'会社'}],
  ['彼女はピアノを弾く','assert','playInstrument','彼女','ピアノ',null,{}],
  ['私は毎朝公園を走る','assert','run','私','公園',null,{}],
  ['子供は庭で遊んでいる','assert','play','子供',null,null,{place:'庭'}],
  ['私は母に電話した','assert','call','私',null,'母',{}],
  ['彼は車を運転する','assert','drive','彼','車',null,{}],
  ['彼女は新しい本を買った','assert','buy','彼女','新しい本',null,{}],
  ['私は部屋を掃除した','assert','clean','私','部屋',null,{}],
  ['雨が降っている','assert','fall','雨',null,null,{}],
  ['猫は庭にいる','assert','exist',null,'猫','庭',{}],
  ['私は英語が分かる','assert','understand','私','英語',null,{}],
  ['彼はサッカーができる','assert','can','彼','サッカー',null,{}],
  ['私は明日早く起きる','assert','wake','私',null,null,{time:'明日'}],
  ['彼女は駅まで歩いた','assert','walk','彼女',null,null,{goal:'駅'}],
  ['私は本を友達に返した','assert','returnThing','私','本','友達',{}],
];
let pass = 0, fail = 0;
const stats = {};
function check(field, got, want, text) {
  stats[field] = stats[field] || { ok: 0, total: 0 };
  stats[field].total++;
  if (got === want) { stats[field].ok++; pass++; }
  else { fail++; console.log(`MISS ${field} 「${text}」 got=${got} want=${want}`); }
}
for (const [text, act, frame, a0, a1, a2, mods] of SAMPLE) {
  const s = Skeleton.analyze(text)[0] || {};
  const role = r => (s.roles && s.roles[r] && !s.roles[r].zero) ? s.roles[r].text
    : (s.roles && s.roles[r] ? s.roles[r].text : null);
  check('act', s.act, act, text);
  check('frame', s.predicate && s.predicate.frame, frame, text);
  check('ARG0', role('ARG0'), a0, text);
  check('ARG1', role('ARG1'), a1, text);
  check('ARG2', role('ARG2'), a2, text);
  for (const [k, v] of Object.entries(mods))
    check('mod:' + k, s.modifiers && s.modifiers[k] ? s.modifiers[k].text : null, v, text);
}
console.log('slot sample:', SAMPLE.length, 'sentences');
for (const [k, v] of Object.entries(stats))
  console.log(`  ${k}: ${v.ok}/${v.total} (${(100 * v.ok / v.total).toFixed(1)}%)`);
const total = Object.values(stats).reduce((a, v) => a + v.total, 0);
const ok = Object.values(stats).reduce((a, v) => a + v.ok, 0);
console.log(`  overall: ${ok}/${total} (${(100 * ok / total).toFixed(1)}%)`);
if (ok / total < 0.88) { console.log('slot-sample: FAIL below 88%'); process.exit(1); }
console.log('slot-sample: OK');
