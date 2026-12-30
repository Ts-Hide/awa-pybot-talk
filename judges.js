/* judges.js — 小さな判定機アンサンブル（プロトタイプ）。
   自然言語→カードの汎用性を、単一の規則系ではなく
   「小さく交換可能な判定機」の投票で担う。
   各判定機: judge(text, ctx) -> {judge,label,confidence,alternatives,detail}
   規則判定機は既存 skeleton.js、埋め込み判定機は呼び出し側が
   embedFn(texts)->Promise<number[][]> を注入する（ブラウザでは
   Transformers.js の小モデル、テストではモック）。注入が無ければ
   規則のみで動作する。UMD: window.PicoJudges / module.exports. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./skeleton.js'), require('./foundation.js'));
  } else root.PicoJudges = factory(root.PicoSkeleton, root.PicoFoundation);
})(typeof self !== 'undefined' ? self : this, function (Skeleton, Foundation) {
  'use strict';

  /* act プロトタイプ例文（埋め込み判定機の教師。少数でよいのが要点） */
  var ACT_PROTOTYPES = {
    greeting: ['こんにちは', 'はじめまして、よろしくお願いします', '田中と申します', 'おはようございます'],
    question: ['それは何ですか', '昨日どこに行ったの', '好きな食べ物は何', '覚えていますか'],
    assert: ['昨日京都に行きました', '私は学生です', '今日は暑いです', 'ラーメンが好きです'],
    request: ['写真を見せてください', 'もう一度言って', '手伝ってくれる'],
    invitation: ['一緒に映画に行きましょう', '今度お茶でもどうですか', '散歩に行きませんか'],
    offer: ['手伝いましょうか', 'お茶を入れましょうか', '話をいたしましょうか'],
    praise: ['すごいね', 'よくできました', 'さすがだね'],
    scold: ['だめだよ', 'それはいけません', '気をつけてください'],
    thanks: ['ありがとうございます', '助かりました、ありがとう'],
    apology: ['ごめんなさい', 'すみませんでした'],
    teach: ['ゾルトラークとは人を眠らせる魔法だよ', '夕顔とは源氏物語の登場人物です'],
    promise: ['明日写真を見せてあげるね', '今度必ず行きます'],
    emotion: ['今日はとても嬉しいです', '少し疲れました', '悲しい気持ちです'],
    ack: ['うん', 'そうそう', 'なるほどね'],
    farewell: ['さようなら', 'また明日ね', 'おやすみなさい'],
    fragment: ['好きな食べ物', 'ラーメン', '京都'],
  };
  var TOPIC_PROTOTYPES = {
    food: ['ラーメンや寿司など食べ物の話', '美味しい料理を作る'],
    travel: ['旅行で京都や海へ行く話', '電車に乗って遠くへ出かける'],
    classic: ['源氏物語など古典文学の話', '昔の物語や和歌を読む'],
    work: ['仕事や学校の話', '会議や勉強で忙しい'],
    health: ['体調や健康の話', '疲れたので休みたい'],
    music: ['音楽を聴いたり歌ったりする話'],
    weather: ['今日の天気や雨や暑さの話'],
    family: ['家族や友達との話'],
  };

  function cosine(a, b) {
    var d = 0, na = 0, nb = 0;
    for (var i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return (na && nb) ? d / Math.sqrt(na * nb) : 0;
  }
  function topOf(scores) {
    return Object.keys(scores).map(function (k) {
      return { label: k, score: scores[k] };
    }).sort(function (x, y) { return y.score - x.score; });
  }

  /* ---------- 規則判定機群 ---------- */
  function skeletonsOf(text) { return Skeleton.analyze(text); }

  var RuleActJudge = { name: 'RuleActJudge', weight: 1.0,
    judge: function (text, ctx) {
      /* 義務優先: 義務への答えとして読めるなら、その act が正解。
         「咲琴と申します」は名前義務の下では名前の答え。 */
      if (ctx && ctx.pending) {
        var interp = Foundation.interpretObligationAnswer(ctx.pending, text, null, ctx.context);
        if (interp)
          return { judge: this.name, label: interp.skeleton.act,
            confidence: interp.confidence, alternatives: [],
            detail: '義務優先の解釈: ' + interp.how +
              ' value=' + JSON.stringify(interp.value) };
      }
      var s = skeletonsOf(text)[0] || {};
      return { judge: this.name, label: s.act || 'unknown',
        confidence: s.confidence || 0.2,
        alternatives: (s.alternatives || []).map(function (a) {
          return { label: a.act, score: a.confidence }; }),
        detail: '骨格 act（述語 ' + (s.predicate ? s.predicate.lemma : '?') + '）' };
    } };
  var PredicateJudge = { name: 'PredicateJudge', weight: 0.6,
    judge: function (text) {
      var s = skeletonsOf(text)[0] || {};
      var known = s.predicate && s.predicate.frame !== 'unknown';
      return { judge: this.name, label: known ? s.predicate.frame : 'unknown',
        confidence: known ? (s.confidence || 0.5) : 0.2,
        alternatives: [], detail: known ? '述語 ' + s.predicate.lemma : '未知述語' };
    } };
  var SlotJudge = { name: 'SlotJudge', weight: 0.5,
    judge: function (text) {
      var s = skeletonsOf(text)[0] || {};
      var filled = Object.keys(s.roles || {}).filter(function (r) {
        return s.roles[r] && s.roles[r].text && !s.roles[r].zero; });
      var ambiguous = (s.alternatives || []).length > 0 &&
        s.alternatives[0].confidence >= (s.confidence || 0) - 0.25;
      return { judge: this.name,
        label: ambiguous ? 'ambiguous' : (filled.length ? 'filled' : 'sparse'),
        confidence: ambiguous ? 0.45 : 0.8, alternatives: [],
        detail: '実スロット ' + (filled.join('/') || 'なし') +
          (ambiguous ? '・次点解釈あり' : '') };
    } };
  var AnswerJudge = { name: 'AnswerJudge', weight: 0.9,
    judge: function (text, ctx) {
      var pending = ctx && ctx.pending;
      if (!pending) return { judge: this.name, label: 'no-obligation',
        confidence: 0.5, alternatives: [], detail: '未完の義務なし' };
      var v = Foundation.validateAnswer(pending, skeletonsOf(text), text, ctx && ctx.context);
      return { judge: this.name, label: v ? v.verdict : 'unaddressed',
        confidence: v && v.confidence ? v.confidence
          : v && v.verdict === 'match' ? 0.9 : 0.6,
        alternatives: [], detail: '義務 expects=' + pending.expects +
          (pending.question ? '「' + pending.question + '」' : '') +
          (v && v.obligationFirst
            ? ' 義務優先=' + v.how + ' value=' + JSON.stringify(v.value)
            : '') };
    } };
  var RuleTopicJudge = { name: 'RuleTopicJudge', weight: 0.5,
    judge: function (text) {
      var s = skeletonsOf(text)[0] || {};
      var ents = [];
      Object.keys(s.roles || {}).forEach(function (r) {
        if (s.roles[r] && s.roles[r].text && !s.roles[r].zero)
          ents.push(s.roles[r].text + (s.roles[r].class ? '(' + s.roles[r].class + ')' : ''));
      });
      return { judge: this.name, label: ents[0] || 'unknown',
        confidence: ents.length ? 0.7 : 0.3, alternatives: [],
        detail: '実体 ' + (ents.join('・') || 'なし') };
    } };
  var RepairJudge = { name: 'RepairJudge', weight: 0.7,
    judge: function (text, ctx) {
      /* 義務への答えとして読める発話は「読めていない」ではない */
      var interp = ctx && ctx.pending
        ? Foundation.interpretObligationAnswer(ctx.pending, text, null, ctx.context) : null;
      if (interp && interp.confidence >= 0.85)
        return { judge: this.name, label: 'ok', confidence: 0.85,
          alternatives: [], detail: '義務への答えとして解釈可能' };
      var s = skeletonsOf(text)[0] || {};
      /* 安全な平叙主張は未知述語でも修復にしない。実体があり
         疑問でなければ、受け止め側で処理できる。 */
      var safeAssert = String(text || '').length >= 4 &&
        !/[？?]$|ですか|ますか|何ですか|って何|とは何/.test(text) &&
        /(ます|です|だ|心配|残ります|残る|好き|たい|ない|あります|います|れる|られる|い|よ|ね)$/
          .test(String(text || '').replace(/[。！!]+$/, '')) &&
        Foundation.safeEntityOf(null, text, [s], []);
      if (safeAssert && (s.needsRepair || s.act === 'unknown' ||
          (s.confidence || 0) < 0.4))
        return { judge: this.name, label: 'ok', confidence: 0.7,
          alternatives: [], detail: '安全な主張として受け止め可' };
      var need = s.needsRepair || s.act === 'unknown' || (s.confidence || 0) < 0.4;
      return { judge: this.name, label: need ? 'repair' : 'ok',
        confidence: need ? 0.75 : 0.8, alternatives: [],
        detail: need ? '低確信・未知→聞き返し候補' : 'そのまま受け止め可' };
    } };

  /* ---------- 埋め込み判定機（embedFn 注入式） ---------- */
  function makeEmbeddingJudge(name, prototypes, weight, embedFn) {
    var cache = null; /* {labels:[], vecs:[]} */
    return { name: name, weight: weight, async: true,
      judge: function (text) {
        var labels = Object.keys(prototypes);
        var flat = [], owner = [];
        labels.forEach(function (l) {
          prototypes[l].forEach(function (ex) { flat.push(ex); owner.push(l); });
        });
        var prep = cache ? Promise.resolve(cache)
          : embedFn(flat).then(function (vecs) {
              cache = { owner: owner, vecs: vecs }; return cache; });
        return prep.then(function (c) {
          return embedFn([text]).then(function (qv) {
            var scores = {};
            c.vecs.forEach(function (v, i) {
              var sim = cosine(qv[0], v), l = c.owner[i];
              if (scores[l] === undefined || sim > scores[l]) scores[l] = sim;
            });
            var ranked = topOf(scores);
            /* 類似度を確信度へ写像（0.2以下は弱い） */
            var conf = Math.max(0.05, Math.min(0.95, (ranked[0].score - 0.1) / 0.7));
            return { judge: name, label: ranked[0].label, confidence: conf,
              alternatives: ranked.slice(1, 4).map(function (r) {
                return { label: r.label, score: +r.score.toFixed(3) }; }),
              detail: '最近傍プロトタイプ類似度 ' + ranked[0].score.toFixed(3) };
          });
        });
      } };
  }

  /* ---------- アンサンブル ---------- */
  function combineActVotes(votes) {
    /* act を出す判定機だけを重み付き投票。disagreement を明示する。 */
    var actVotes = votes.filter(function (v) {
      return /ActJudge$/.test(v.judge); });
    var scores = {};
    actVotes.forEach(function (v) {
      scores[v.label] = (scores[v.label] || 0) + v.weight * v.confidence;
      (v.alternatives || []).forEach(function (a) {
        scores[a.label] = (scores[a.label] || 0) + v.weight * a.score * 0.3;
      });
    });
    var ranked = topOf(scores);
    var disagree = actVotes.length > 1 &&
      actVotes.some(function (v) { return v.label !== actVotes[0].label; });
    /* 単独投票では margin は定義できない（1.000 と表示すると
       「全員一致」に見える誤解を招く）。null で正直に出す。 */
    var singleVoter = actVotes.length <= 1;
    var margin = singleVoter ? null
      : (ranked.length > 1 ? ranked[0].score - ranked[1].score : null);
    return { act: ranked[0] ? ranked[0].label : 'unknown',
      score: ranked[0] ? ranked[0].score : 0,
      runnerUp: ranked[1] || null, margin: margin,
      voters: actVotes.length, singleVoter: singleVoter,
      disagree: disagree,
      ambiguous: disagree && margin !== null && margin < 0.25 };
  }

  function createEnsemble(opts) {
    opts = opts || {};
    var judges = [RuleActJudge, PredicateJudge, SlotJudge,
                  AnswerJudge, RuleTopicJudge, RepairJudge];
    if (opts.embedFn) {
      judges.push(makeEmbeddingJudge('EmbeddingActJudge', ACT_PROTOTYPES, 0.85, opts.embedFn));
      judges.push(makeEmbeddingJudge('EmbeddingTopicJudge', TOPIC_PROTOTYPES, 0.6, opts.embedFn));
    }
    return {
      judges: judges,
      hasEmbedding: !!opts.embedFn,
      /* judge(text, ctx) -> Promise<{votes, combined, card, ambiguous}> */
      judge: function (text, ctx) {
        ctx = ctx || {};
        /* 義務優先順位は foundation が正本。controller を渡せば
           AnswerJudge は controller.pending()（最後に開いた義務）を
           使い、foundation 内部判定と必ず同じ義務を見る。 */
        if (ctx.pending === undefined && ctx.controller &&
            ctx.controller.pending)
          ctx = Object.assign({}, ctx, { pending: ctx.controller.pending() });
        /* 名前文脈（既知の名前・ペット文脈）は foundation が正本 */
        if (ctx.context === undefined && ctx.controller &&
            ctx.controller.state && Foundation.obligationContext)
          ctx = Object.assign({}, ctx,
            { context: Foundation.obligationContext(ctx.controller.state()) });
        return Promise.all(judges.map(function (j) {
          return Promise.resolve()
            .then(function () { return j.judge(text, ctx); })
            .then(function (v) { v.weight = j.weight; return v; })
            .catch(function (e) {
              return { judge: j.name, label: 'error', confidence: 0,
                weight: j.weight, alternatives: [], detail: String(e && e.message || e) };
            });
        })).then(function (votes) {
          var combined = combineActVotes(votes);
          var all = skeletonsOf(text);
          var skel = all[0] || null;
          var card = skel ? JSON.parse(JSON.stringify(skel)) : null;
          if (card && combined.act !== card.act && !combined.ambiguous) {
            card.actRule = card.act; card.act = combined.act;
            card.actCorrectedBy = 'ensemble';
          }
          /* 注入用: 投票カードを先頭に据えた全骨格列。
             foundation.userTurn(text, {injected: result}) で
             応答がこのカードで決まる（内部再解析なし）。 */
          var skeletons = card
            ? [card].concat(JSON.parse(JSON.stringify(all.slice(1)))) : [];
          var repair = votes.filter(function (v) { return v.judge === 'RepairJudge'; })[0];
          /* 義務優先の解釈が通れば、そのカードが結合結果になる。
             投票の不一致・修復信号より、義務への答えが先に立つ。 */
          var interp = ctx.pending
            ? Foundation.interpretObligationAnswer(ctx.pending, text, null, ctx.context) : null;
          if (interp) {
            card = JSON.parse(JSON.stringify(interp.skeleton));
            combined.act = card.act;
            combined.obligationFirst = { expects: interp.expects,
              value: interp.value, confidence: interp.confidence,
              how: interp.how };
            combined.ambiguous = false;
            skeletons = [card].concat(
              JSON.parse(JSON.stringify(all)));
          }
          return { votes: votes, combined: combined, card: card,
            skeletons: skeletons,
            ambiguous: combined.ambiguous || (repair && repair.label === 'repair') };
        });
      },
    };
  }

  /* 評価用サンプル（act 正解つき）。規則のみ／埋め込み併用の比較に使う。 */
  var ACT_SAMPLES = [
    ['こんにちは', 'greeting'], ['咲琴と申します', 'greeting'],
    ['はじめまして、よろしくお願いします', 'greeting'],
    ['昨日どこに行ったの', 'question'], ['覚えていますか', 'question'],
    ['好きな食べ物は何ですか', 'question'],
    ['昨日京都に行きました', 'assert'], ['ラーメンが好きです', 'assert'],
    ['写真を見せてください', 'request'], ['もう一度言って', 'request'],
    ['一緒に映画に行きましょう', 'invitation'],
    ['今度お茶でもどうですか', 'invitation'],
    ['手伝いましょうか', 'offer'], ['源氏物語の話をいたしましょうか', 'offer'],
    ['すごいね', 'praise'], ['よくできました', 'praise'],
    ['だめだよ', 'scold'], ['ありがとうございます', 'thanks'],
    ['ごめんなさい', 'apology'],
    ['夕顔とは源氏物語の登場人物です', 'teach'],
    ['明日写真を見せてあげるね', 'promise'],
    ['今日はとても嬉しいです', 'emotion'],
    ['うん', 'ack'], ['さようなら', 'farewell'],
    ['好きな食べ物', 'fragment'], ['ラーメン', 'fragment'],
  ];

  function evaluateAct(ensemble, samples) {
    samples = samples || ACT_SAMPLES;
    var correct = 0, rows = [];
    var chain = Promise.resolve();
    samples.forEach(function (s) {
      chain = chain.then(function () {
        return ensemble.judge(s[0], {}).then(function (r) {
          var ok = r.combined.act === s[1];
          if (ok) correct++;
          rows.push({ text: s[0], gold: s[1], pred: r.combined.act, ok: ok });
        });
      });
    });
    return chain.then(function () {
      return { n: samples.length, correct: correct,
        accuracy: samples.length ? correct / samples.length : 0, rows: rows };
    });
  }

  return { createEnsemble: createEnsemble, combineActVotes: combineActVotes,
    ACT_PROTOTYPES: ACT_PROTOTYPES, TOPIC_PROTOTYPES: TOPIC_PROTOTYPES,
    ACT_SAMPLES: ACT_SAMPLES, evaluateAct: evaluateAct, cosine: cosine };
});
