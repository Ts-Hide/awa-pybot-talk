/* inference.js — 推論とずれ検出の試作（INFERENCE_DESIGN.md）。
   推論は事実ではない: 前提（premises）必須、確信度上限0.9、
   結論に品目を捏造しない。純関数で候補を返すだけ。
   UMD: browser (window.PicoInference) and Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory();
  else root.PicoInference = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TASTE = /^(辛口|甘口|中辛|激辛|薄味|濃い味|甘い|辛い|酸っぱい|苦い)$/;
  var CAT_WORDS = [
    ['food', /(食べ物|料理|魚|肉|野菜|果物|麺|ごはん|パン|菓子)/],
    ['drink', /(飲み物|お茶|酒|ジュース)/],
    ['animal', /(動物|魚|鳥|虫)/],
    ['place', /(場所|山|海|川|湖|町|村|島|温泉)/],
    ['book', /(本|物語|巻|小説|漫画)/],
    ['music', /(音楽|歌|曲|楽器)/],
    ['sport', /(スポーツ|競技|運動)/]
  ];
  var GENERIC = { 'パン': 'food', '本': 'book', '映画': 'movie',
    '音楽': 'music', '魚': 'animal', '花': null, '車': null };

  function mk(kind, conclusion, premises, rule, confidence, hedge, turn) {
    return { kind: kind, conclusion: conclusion, premises: premises,
             rule: rule, confidence: Math.min(0.9, confidence),
             hedge: hedge, createdTurn: turn || 0,
             status: 'active', source: 'rule' };
  }

  /* R1 属性→カテゴリ / R2 定義→カテゴリ / R3 具体→汎用 /
     R5 場所反復。state は foundation の DialogueState 形。 */
  function infer(state) {
    var out = [];
    if (!state || !state.profile) return out;
    var likes = state.profile.likes || [];
    var turn = state.turn || 0;
    likes.forEach(function (like) {
      if (TASTE.test(like)) {
        out.push(mk('attribute-category',
          { subject: 'partner', predicate: 'likes-category',
            object: null, category: 'food', attribute: like },
          [{ type: 'like', ref: like, turn: turn }],
          'R1', 0.8, 'cite', turn));
      }
      var def = state.facts && state.facts[like];
      if (def) {
        for (var i = 0; i < CAT_WORDS.length; i++) {
          if (CAT_WORDS[i][1].test(def)) {
            out.push(mk('definition-category',
              { subject: 'partner', predicate: 'likes-category',
                object: like, category: CAT_WORDS[i][0] },
              [{ type: 'like', ref: like, turn: turn },
               { type: 'fact', ref: like, turn: turn }],
              'R2', 0.75, 'cite', turn));
            break;
          }
        }
      }
      Object.keys(GENERIC).forEach(function (g) {
        if (like !== g && like.length > g.length &&
            like.slice(-g.length) === g) {
          out.push(mk('specific-generic',
            { subject: 'partner', predicate: 'likes',
              object: g, category: GENERIC[g] },
            [{ type: 'like', ref: like, turn: turn }],
            'R3', 0.6, 'guess', turn));
        }
      });
    });
    var places = {};
    (state.episodicPlaces || []).forEach(function (p) {
      places[p.place] = (places[p.place] || 0) + 1;
    });
    Object.keys(places).forEach(function (place) {
      if (places[place] >= 2) {
        out.push(mk('place-repeat',
          { subject: 'partner', predicate: 'frequents',
            object: place, category: 'place' },
          [{ type: 'episodic', ref: place, turn: turn }],
          'R5', 0.55, 'guess', turn));
      }
    });
    /* 否定済み推論は再提示しない */
    var denied = (state.inferred || []).filter(function (x) {
      return x.status === 'denied';
    });
    return out.filter(function (inf) {
      return !denied.some(function (d) {
        return d.rule === inf.rule &&
          JSON.stringify(d.conclusion) === JSON.stringify(inf.conclusion);
      });
    });
  }

  var CAT_LABEL = { food: '食べ物', drink: '飲み物', animal: '動物',
    book: '本や巻', music: '音楽', movie: '映画', sport: 'スポーツ',
    place: '場所' };

  /* 好み質問へ事実が無い時、推論で根拠つきに答える。
     品目は捏造しない。該当推論が無ければ null。 */
  function answerLikeWithInference(state, category, name) {
    var infs = infer(state).filter(function (inf) {
      return inf.conclusion.category === category &&
             inf.conclusion.predicate === 'likes-category';
    });
    if (!infs.length) return null;
    var inf = infs[0];
    var nm = name ? name + 'さんは' : '';
    if (inf.rule === 'R1') {
      return { text: (CAT_LABEL[category] || 'もの') +
          'そのものはまだ聞いてないけど、' + nm +
          inf.conclusion.attribute + 'が好きって言ってたね。' +
          'そういう味が好きなのかな？',
        inference: inf };
    }
    return { text: nm + inf.conclusion.object +
        'が好きなんだよね。そういう' +
        (CAT_LABEL[category] || 'もの') + 'が好きなのかな？',
      inference: inf };
  }

  function norm(t) {
    return String(t || '').replace(/[\s。、！？!?…・]/g, '');
  }

  /* M1 相手反復 / M2 質問反復 / M3 自分反復 / M6 矛盾（素朴）。
     state.history は foundation 実形 {speaker:'user'|'pico', text}
     （旧 by 形も受ける）。信号を返すだけ。表に出すかは骨格の予算。 */
  function detectMisalignment(state, text) {
    var out = [];
    var hist = (state && state.history) || [];
    var n = norm(text);
    if (!n) return out;
    var recent = hist.slice(-10);
    function who(h) { return h.speaker || h.by; }
    var userSame = recent.filter(function (h) {
      return who(h) === 'user' && norm(h.text) === n;
    });
    var isQuestion = /[？?]|ですか|ますか|だっけ|かな$/.test(text);
    if (userSame.length && isQuestion) {
      out.push({ kind: 'question-repeat', severity: 0.7,
        evidence: { text: text }, suggestedAction: 'repair',
        confidence: 0.85 });
    } else if (userSame.length) {
      out.push({ kind: 'partner-repeat', severity: 0.4,
        evidence: { text: text }, suggestedAction: 'ack',
        confidence: 0.85 });
    }
    var ownSame = recent.filter(function (h) {
      return who(h) === 'pico' && norm(h.text) === n;
    });
    if (ownSame.length) {
      out.push({ kind: 'self-repeat', severity: 0.6,
        evidence: { text: text }, suggestedAction: 'check',
        confidence: 0.9 });
    }
    /* M6: 共通基盤の命題と、同じ主語で述語が食い違う素朴検出。
       「XはYだ」形同士で Y が違う場合のみ。訂正マーカーがあれば除外。 */
    var m = String(text).match(/^(.{1,12}?)(?:は|が)(.{1,20}?)(?:だ|です|だった|でした)[。！]?$/);
    /* 形容・評価述語（静か／好き等）は両立するので矛盾にしない。
       長期ラリー検証で「星空は静かです」が誤検出された。 */
    var EVAL = /(好き|苦手|静か|きれい|綺麗|美味しい|おいしい|楽しい|嬉しい|うれしい|悲しい|暑い|寒い|忙しい|元気|大丈夫|有名|便利|簡単|難しい|大切|大事|気持ちいい|すごい|いい|良い|悪い|多い|少ない|高い|安い|近い|遠い|新しい|古い|大きい|小さい)$/;
    if (m && !EVAL.test(m[2]) && !/(ではなく|じゃなく|違)/.test(text)) {
      var ground = ((state && state.commonGround) || []).filter(
        function (g) { return !g.superseded; });
      var conflict = ground.some(function (g) {
        var gm = String(g.text || '').match(
          /^(.{1,12}?)(?:は|が)(.{1,20}?)(?:だ|です|だった|でした)/);
        return gm && gm[1] === m[1] && !EVAL.test(gm[2]) &&
          norm(gm[2]) !== norm(m[2]);
      });
      if (conflict) {
        out.push({ kind: 'contradiction', severity: 0.65,
          evidence: { text: text, subject: m[1] },
          suggestedAction: 'check', confidence: 0.6 });
      }
    }
    return out;
  }

  return { infer: infer,
           answerLikeWithInference: answerLikeWithInference,
           detectMisalignment: detectMisalignment };
});
