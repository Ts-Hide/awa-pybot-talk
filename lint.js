/* lint.js — 生成文の表層 Lint（決定的・意味保存のみ）。
   骨格→表層生成や復唱テンプレートが生む「ですんだね」「は夕顔の巻が」
   のような表層の崩れを、規則で検出して自動修正する層。
   LLM 校正の前段: 決定的で検査可能、確信が持てなければ原文を残す。
   入力: 生成文 (+任意 context {plan, skeleton, userName, echo})
   出力: {text, fixes:[{rule,before,after}]}
   UMD: browser (window.PicoLint) and Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicoLint = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* 連用形の末尾かな -> 終止形の末尾かな（飲みます->飲む 等）。
     一段動詞（食べます->食べる）は末尾が え/い 段で判別できないため、
     ここでは五段の い段->う段 のみ扱い、それ以外は「る」を付ける
     （食べます: べ+る、見ます: 見+る は誤るので漢字語幹は対象外）。 */
  var I_TO_U = { 'い': 'う', 'き': 'く', 'ぎ': 'ぐ', 'し': 'す', 'ち': 'つ',
                 'に': 'ぬ', 'び': 'ぶ', 'み': 'む', 'り': 'る' };
  /* ます形 -> 終止形。確信が持てない形は null（原文を残す）。 */
  var MASU_EXCEPTIONS = { '起き': '起きる', '着': '着る', '見': '見る',
    '寝': '寝る', '居': '居る', '借り': '借りる',
    '足り': '足りる', '来': '来る' };
  function masuToPlain(stem) {
    for (var k in MASU_EXCEPTIONS)
      if (stem.slice(-k.length) === k)
        return stem.slice(0, -k.length) + MASU_EXCEPTIONS[k];
    if (/し$/.test(stem)) return stem.slice(0, -1) + 'する';      /* します/眺めたりします */
    if (/き$/.test(stem) && stem.length <= 2) return stem.slice(0, -1) + 'くる'; /* 来ます/きます */
    if (/あり$/.test(stem)) return stem.slice(0, -2) + 'ある';    /* あります */
    if (/おり$/.test(stem)) return stem.slice(0, -2) + 'いる';    /* おります */
    var last = stem.charAt(stem.length - 1);
    if (I_TO_U[last]) return stem.slice(0, -1) + I_TO_U[last];    /* 飲みます->飲む */
    if (/[えけげせてでねへべぺめれ]/.test(last)) return stem + 'る'; /* 食べます->食べる */
    return null;
  }

  /* ました -> た（音便）: 行きました->行った / 飲みました->飲んだ /
     書きました->書いた / 話しました->話した。単純に「た」を付ける
     と「行きた」になるため、語幹末尾で分ける。一段動詞の例外は
     表で持つ（起きました->起きた、借りました->借りた）。 */
  var MASU_PAST_EXCEPTIONS = { '起き': '起きた', '借り': '借りた',
    '足り': '足りた', '降り': '降りた', '着': '着た', '見': '見た',
    '寝': '寝た', '居': '居た', '来': '来た', 'し': 'した',
    '行き': '行った' };
  function masuPast(stem) {
    if (/(て|で)い$/.test(stem)) return stem + 'た'; /* ふくらんでいました */
    for (var k in MASU_PAST_EXCEPTIONS)
      if (stem.slice(-k.length) === k)
        return stem.slice(0, -k.length) + MASU_PAST_EXCEPTIONS[k];
    var last = stem.charAt(stem.length - 1);
    if ('いちり'.indexOf(last) >= 0) return stem.slice(0, -1) + 'った';
    if ('にびみ'.indexOf(last) >= 0) return stem.slice(0, -1) + 'んだ';
    if (last === 'き') return stem.slice(0, -1) + 'いた';
    if (last === 'ぎ') return stem.slice(0, -1) + 'いだ';
    if (last === 'し') return stem.slice(0, -1) + 'した';
    return stem + 'た'; /* 一段: 食べました->食べた */
  }

  /* 規則表。各規則は apply(text, ctx) -> newText。
     順序が意味を持つ（丁寧形の複合形を先に、単純形を後に）。 */
  var RULES = [
    { id: 'polite-nda-complex',
      desc: '丁寧形＋んだね の複合崩れ（ておりますんだ/ていましたんだ/ましたんだ）',
      apply: function (t) {
        return t
          .replace(/ておりますんだ/g, 'ているんだ')
          .replace(/ておりましたんだ/g, 'ていたんだ')
          .replace(/ていましたんだ/g, 'ていたんだ')
          .replace(/てましたんだ/g, 'てたんだ')
          .replace(/([^\s、。！？「」]{1,12}?)ましたんだ/g,
            function (m, stem) { return masuPast(stem) + 'んだ'; })
          .replace(/でしたんだ/g, 'だったんだ')
          .replace(/んですんだ/g, 'んだ');
      } },
    { id: 'polite-desu-nda',
      desc: 'ですんだね -> なんだね（名詞・形容詞述語の復唱）',
      apply: function (t) {
        return t.replace(/たいですんだ/g, 'たいんだ')
                .replace(/ですんだ/g, 'なんだ')
                .replace(/ですだね/g, 'だね');
      } },
    { id: 'polite-masu-nda',
      desc: 'ますんだね -> 終止形＋んだね（飲みますんだ->飲むんだ）',
      apply: function (t) {
        return t.replace(/([^\s、。！？「」]{1,12}?)ますんだ/g, function (m, stem) {
          var plain = masuToPlain(stem);
          return plain ? plain + 'んだ' : m;
        }).replace(/([^\s、。！？「」]{1,12}?)ますだね/g, function (m, stem) {
          var plain = masuToPlain(stem);
          return plain ? plain + 'んだね' : m;
        });
      } },
    { id: 'adjective-nda',
      desc: 'い形容詞・意向形＋なんだ/だね の崩れ（いいなんだね/気持ちいいだね/しようんだね/かっただ）',
      apply: function (t) {
        return t
          .replace(/(いい|ほしい|うれしい|楽しい|おいしい|忙しい|難しい|やさしい|すごい|近い|遠い|高い|安い|暑い|寒い|冷たい|暖かい|明るい|暗い|新しい|古い|大きい|小さい|多い|少ない|早い|遅い|強い|弱い|重い|軽い|広い|狭い|長い|短い|若い|痛い|眠い|怖い|寂しい|懐かしい|気持ちいい|温かい|涼しい|蒸し暑い|ぬるい|眩しい|まぶしい|痒い|かゆい|だるい|つらい|辛い|甘い|苦い|酸っぱい|しょっぱい|美味しい|おいしい|香ばしい|柔らかい|硬い|固い|鋭い|鈍い|深い|浅い|厚い|薄い|細い|太い|丸い|四角い|正しい|詳しい|忙しい)なんだ/g, '$1んだ')
          .replace(/(気持ちいい|いい|ほしい|うれしい|楽しい|おいしい|すごい|温かい|涼しい|眩しい|まぶしい|美味しい|柔らかい|正しい)だね/g, '$1ね')
          .replace(/(気持ちいい|いい|ほしい|うれしい|楽しい|おいしい|すごい)だ(?=[。！？]|$)/g, '$1')
          .replace(/(しよう|行こう|見よう|食べよう|飲もう|話そう)んだ/g, '$1')
          .replace(/かっただ(?=[。！？]|$)/g, 'かった')
          .replace(/([^\\s、。！？「」]{1,12}?)ますなんだ/g, function (m, stem) {
            var plain = masuToPlain(stem);
            return plain ? plain + 'んだ' : m;
          });
      } },
    { id: 'particle-contamination',
      desc: '助詞の混入・重複（は夕顔の巻が/もすが好き/はは）',
      apply: function (t) {
        return t
          /* 文頭・読点直後の余分な「は」（後ろに「が」主格が続く場合のみ） */
          .replace(/(^|[、。])は(?=[^、。！？]{1,20}が)/g, '$1')
          /* 「もすが好き」型: ですが の断片が好悪述語に混入 */
          .replace(/([もは])すが(?=好き|嫌い|苦手)/g, '$1')
          /* 同一助詞の連続（はは/がが/をを） */
          .replace(/はは/g, 'は').replace(/がが/g, 'が').replace(/をを/g, 'を');
      } },
    { id: 'nda-duplication',
      desc: 'んだ の重複（んだんだね/だんだね）',
      apply: function (t) {
        return t.replace(/なんだなんだ/g, 'なんだ')
                .replace(/んだんだ/g, 'んだ')
                .replace(/ながらだんだ/g, 'ながらなんだ')
                .replace(/ことだんだ/g, 'ことなんだ')
                .replace(/だんだ/g, 'なんだ');
      } },
    { id: 'echo-polite-final',
      desc: '復唱・要約文中の丁寧な文末をピコの常体に正規化（echo 文脈のみ）',
      echoOnly: true,
      apply: function (t) {
        return t
          .replace(/ております(?=[。！？]|$)/g, 'ている')
          .replace(/ておりました(?=[。！？]|$)/g, 'ていた')
          .replace(/ていました(?=[。！？]|$)/g, 'ていた')
          .replace(/([^\s、。！？「」]{1,12}?)ました(?=[。！？]|$)/g,
            function (m, stem) { return masuPast(stem); })
          .replace(/でした(?=[。！？]|$)/g, 'だった')
          .replace(/たいです(?=[。！？]|$)/g, 'たい')
          /* い形容詞＋です は だ を付けない（気持ちいいだ 防止。
             adjective-nda より後に走るためここでも守る） */
          .replace(/(いい|ほしい|うれしい|楽しい|おいしい|忙しい|難しい|やさしい|すごい|近い|遠い|高い|安い|暑い|寒い|冷たい|暖かい|温かい|涼しい|明るい|暗い|新しい|古い|大きい|小さい|多い|少ない|早い|遅い|強い|弱い|重い|軽い|広い|狭い|長い|短い|若い|痛い|眠い|怖い|寂しい|懐かしい|気持ちいい|美味しい|柔らかい|正しい|甘い|辛い|苦い)です(?=[。！？]|$)/g, '$1')
          .replace(/です(?=[。！？]|$)/g, 'だ')
          .replace(/([^\s、。！？「」]{1,12}?)ます(?=[。！？]|$)/g,
            function (m, stem) {
              var plain = masuToPlain(stem);
              return plain || m;
            });
      } },
    { id: 'echo-first-person',
      desc: '復唱文中の相手の一人称を名前へ（私は->咲琴さんは、echo+名前ありのみ）',
      echoOnly: true,
      apply: function (t, ctx) {
        if (!ctx.userName) return t;
        var nm = ctx.userName + 'さん';
        return t.replace(/私は/g, nm + 'は')
                .replace(/私の/g, nm + 'の')
                .replace(/私も/g, nm + 'も');
      } },
    { id: 'punctuation',
      desc: '句読点の重複・衝突（。。/、、/？。）',
      apply: function (t) {
        return t.replace(/。。+/g, '。').replace(/、、+/g, '、')
                .replace(/？。/g, '？').replace(/！。/g, '！')
                .replace(/、。/g, '。');
      } },
  ];

  /* echo 文脈とみなす plan（相手の文を復唱・要約する生成） */
  var ECHO_PLANS = ['echo-assert', 'receive-assert', 'summary',
                    'confirm-accepted', 'recall-reference', 'rephrase'];

  function lint(text, context) {
    var ctx = context || {};
    var planKind = ctx.plan && (ctx.plan.kind || ctx.plan);
    var echo = ctx.echo === true ||
      (planKind && ECHO_PLANS.indexOf(planKind) >= 0);
    var out = String(text == null ? '' : text);
    var fixes = [];
    RULES.forEach(function (rule) {
      if (rule.echoOnly && !echo) return;
      var before = out;
      out = rule.apply(out, ctx);
      if (out !== before)
        fixes.push({ rule: rule.id, before: before, after: out });
    });
    return { text: out, fixes: fixes };
  }

  return { lint: lint, rules: RULES.map(function (r) {
             return { id: r.id, desc: r.desc, echoOnly: !!r.echoOnly };
           }),
           ECHO_PLANS: ECHO_PLANS };
});
