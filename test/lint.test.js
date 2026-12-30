/* lint.test.js — 表層 Lint の単体＋foundation 統合テスト。
   実行: node test/lint.test.js */
'use strict';
const L = require('../lint.js');
const F = require('../foundation.js');
let n = 0, fail = 0;
function eq(actual, expected, label) {
  n++;
  if (actual !== expected) {
    fail++;
    console.log('FAIL ' + label + '\n  expected: ' + expected +
                '\n  actual:   ' + actual);
  }
}
function lint(text, ctx) { return L.lint(text, ctx).text; }

/* --- 代表例（ユーザー提示） --- */
eq(lint('お茶を淹れながら読むのが私の楽しみですんだね。もっと聞かせて？',
        { plan: 'receive-assert', userName: '咲琴' }),
   'お茶を淹れながら読むのが咲琴さんの楽しみなんだね。もっと聞かせて？',
   '代表例: ですんだね＋一人称');
eq(lint('お茶を淹れながら読むのが私の楽しみですんだね。もっと聞かせて？'),
   'お茶を淹れながら読むのが私の楽しみなんだね。もっと聞かせて？',
   '文脈なしでも ですんだね は直る');

/* --- 丁寧形＋んだね --- */
eq(lint('昨日は近くの川沿いを散歩しましたんだね。'),
   '昨日は近くの川沿いを散歩したんだね。', 'ましたんだ');
eq(lint('桜のつぼみが少しふくらんでいましたんだね。'),
   '桜のつぼみが少しふくらんでいたんだね。', 'ていましたんだ');
eq(lint('私は図書館で働いておりますんだね。',
        { plan: 'receive-assert', userName: '咲琴' }),
   '咲琴さんは図書館で働いているんだね。', 'ておりますんだ＋一人称');
eq(lint('休みの日は写本の写真を眺めたりしますんだね。'),
   '休みの日は写本の写真を眺めたりするんだね。', 'しますんだ');
eq(lint('普段はほうじ茶を飲みますんだね。'),
   '普段はほうじ茶を飲むんだね。', '飲みますんだ（五段）');
eq(lint('朝ごはんを食べますんだね。'),
   '朝ごはんを食べるんだね。', '食べますんだ（一段）');
eq(lint('春は物語の中でも心が動く季節ですんだね。'),
   '春は物語の中でも心が動く季節なんだね。', '名詞述語ですんだ');
eq(lint('京都に行きたいですんだね。'), '京都に行きたいんだね。', 'たいですんだ');

/* --- 助詞混入・重複 --- */
eq(lint('なるほど、は夕顔の巻が源氏物語で好きですんだね。もっと聞かせて？'),
   'なるほど、夕顔の巻が源氏物語で好きなんだね。もっと聞かせて？',
   'は夕顔の巻が');
eq(lint('話は変わるけど、抹茶もすが好きで飲みますんだね。'),
   '話は変わるけど、抹茶も好きで飲むんだね。', 'もすが好き');
eq(lint('今夜は雨の音を聞きながらだんだね。'),
   '今夜は雨の音を聞きながらなんだね。', 'ながらだんだね');

/* --- echo 文脈のみの正規化 --- */
eq(lint('私は図書館で働いております。それから、写本を眺めたりします。',
        { plan: 'summary', userName: '咲琴' }),
   '咲琴さんは図書館で働いている。それから、写本を眺めたりする。',
   '要約の丁寧文末＋一人称');
eq(lint('それは楽しみですね。'), 'それは楽しみですね。',
   '文脈なしの丁寧文は触らない');
eq(lint('私はピコだよ。'), '私はピコだよ。', '一人称は echo 外で触らない');

/* --- 正常文は不変・fixes 空 --- */
['こんにちは。今日はどんな話をしようか？', 'ありがとう、わかったよ。',
 '「源氏物語」の話だね。その話、聞かせて？', 'ぼくは言葉を覚えるのが好きだよ。']
 .forEach(function (t) {
   const r = L.lint(t, { plan: 'receive-assert', userName: '咲琴' });
   eq(r.text, t, '正常文不変: ' + t);
   eq(r.fixes.length, 0, 'fixes空: ' + t);
 });

/* --- fixes の記録 --- */
const r1 = L.lint('楽しみですんだね。');
eq(r1.fixes.length >= 1 && r1.fixes[0].rule, 'polite-desu-nda', 'fix rule名');
eq(r1.fixes[0].before, '楽しみですんだね。', 'fix before');
eq(r1.fixes[0].after, '楽しみなんだね。', 'fix after');

/* --- foundation 統合: Realizer 出力に Lint がかかる --- */
const c = F.createController();
c.greeting();
let r = c.userTurn('咲琴と申します。よろしくお願いしますね');
r = c.userTurn('源氏物語の話をいたしましょうか');
r = c.userTurn('お茶を淹れながら読むのが、私の楽しみです');
eq(/ですんだね/.test(r.text), false, '統合: ですんだね が残らない');
eq(r.lint.fixes.length > 0, true, '統合: lint fixes 記録');
eq(r.rawText !== r.text, true, '統合: rawText 保持');
eq(r.effects.some(e => e.type === 'lint'), true, '統合: effects に lint');
console.log('統合返答: ' + r.text + ' / raw: ' + r.rawText);

/* --- ました音便 --- */
eq(lint('昨日は琵琶湖に行きましたんだね。'),
   '昨日は琵琶湖に行ったんだね。', '行きましたんだ->行ったんだ');
eq(lint('本を読みましたんだね。'), '本を読んだね。', '読みましたんだ');
eq(lint('手紙を書きましたんだね。'), '手紙を書いたんだね。', '書きましたんだ');
eq(lint('家に帰りましたんだね。'), '家に帰ったんだね。', '帰りましたんだ');
eq(lint('昨日は霞ヶ浦に行きました。', { plan: 'summary' }),
   '昨日は霞ヶ浦に行った。', '要約の行きました');

eq(lint('カレーは辛口が好きだんだね。'), 'カレーは辛口が好きなんだね。',
   'だんだね->なんだね');

console.log('lint: ' + (n - fail) + '/' + n + ' passed');
process.exit(fail ? 1 : 0);
