/* controller.js — Phase 1 integration: TurnController + ActMapper + Policy.
   Wires parser -> skeleton -> DialogueState -> Policy -> Realizer in one
   turn procedure (ARCHITECTURE.md §2.2/2.3/2.5, INTEGRATION.md Phase 1).
   Pico's own utterance goes through applyTurn too (self-binding), so a
   question Pico asks becomes an obligation the next user turn can answer.
   Praise/scold arrive as natural-language acts (cards), not buttons.
   robot.js remains as FallbackResponder + template asset. UMD. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./parser.js'), require('./skeleton.js'),
                             require('./state.js'), require('./robot.js'));
  } else {
    root.PicoController = factory(root.PicoParser, root.PicoSkeleton,
                                  root.PicoState, root.Pico);
  }
})(typeof self !== 'undefined' ? self : this, function (Parser, Skeleton, State, Robot) {
  'use strict';

  var STAGES = Robot.STAGES;
  var TOPICS = Robot.TOPICS;
  var KNOWLEDGE = Robot.KNOWLEDGE || {};

  function pick(a, rnd) { return a[Math.floor((rnd || Math.random)() * a.length)]; }
  function topicOf(text) {
    for (var k in TOPICS)
      if (TOPICS[k].kw.some(function (w) { return text.indexOf(w) >= 0; })) return k;
    return null;
  }

  /* ---------- ActMapper: skeleton acts -> dialogue acts ----------
     The skeleton act set has no answer/repair; those are made here by
     matching against the pending obligation owed by the user. */
  var ANSWERABLE = { assert: 1, fragment: 1, ack: 1, teach: 1, emotion: 1 };
  var ActMapper = {
    map: function (skeletons, pending, text) {
      var answered = false;
      return skeletons.map(function (skel) {
        var act = Skeleton.toStateAct(skel, 'user');
        act.topic = topicOf(text || skel.surface || '');
        act.confidence = skel.confidence;
        if (skel.act === 'praise') {
          act.appraisal = { desirability: 0.8, praiseworthiness: 0.6, realized: true };
          act.partnerAffect = { valence: 0.8, arousal: 0.5, confidence: 0.8 };
        } else if (skel.act === 'scold') {
          act.appraisal = { desirability: -0.7, praiseworthiness: -0.6, realized: true };
          act.partnerAffect = { valence: -0.6, arousal: 0.6, confidence: 0.8 };
        } else if (skel.act === 'emotion' || skel.predicate.frame === 'tired') {
          act.partnerAffect = { valence: -0.4, arousal: 0.3, confidence: 0.5 };
        }
        if (pending && !answered && ANSWERABLE[skel.act] && !skel.needsRepair) {
          answered = true;
          act.originalType = act.type;
          act.type = 'answer';
          act.answersObligation = pending.id;
          act.answeredObligation = pending;
          /* definition answer to "Xって何？" teaching insertion */
          var teachWord = pending.meta && pending.meta.teachWord;
          if (teachWord && !act.definition) {
            var meaning = (text || '').replace(/^(それは|あれは)/, '')
              .replace(/(だよ|です|だ|のこと)[。！!]?$/, '').trim();
            if (meaning && meaning !== teachWord)
              act.definition = { word: teachWord, meaning: meaning };
          }
        }
        return act;
      });
    }
  };

  /* ---------- Policy: choose the next dialogue action ----------
     Priority (STATE_MACHINE.md §10): obligation answer > repair >
     accept > empathize > follow-up > learn > chat/fallback. */
  var Policy = {
    decide: function (ctx) {
      var acts = ctx.acts, skels = ctx.skeletons, text = ctx.text;
      var first = skels[0] || {};
      var discharged = ctx.effects.filter(function (e) {
        return e.kind === 'obligation-discharged'; })[0];
      var learned = ctx.effects.filter(function (e) {
        return e.kind === 'learned'; })[0];

      if (discharged && discharged.obligation.askedBy === 'pico' && learned)
        return { kind: 'learned', word: learned.word };
      if (skels.some(function (s) { return s.needsRepair; }))
        return { kind: 'repair', skeleton: first };
      if (first.act === 'praise') return { kind: 'praise' };
      if (first.act === 'scold') return { kind: 'scold' };
      if (first.act === 'request' && /静かに|黙って|うるさい/.test(text))
        return { kind: 'quiet' };
      if (/もっと(話して|しゃべって)|長く話して/.test(text)) return { kind: 'chatty' };
      if (/(短く|簡潔に)/.test(text) && first.act !== 'question') return { kind: 'brief' };
      if (learned || first.act === 'teach')
        return { kind: 'learned', word: learned && learned.word };
      if (ctx.extracted && ctx.extracted.name) return { kind: 'name', name: ctx.extracted.name };
      if (ctx.extracted && ctx.extracted.like) return { kind: 'like', like: ctx.extracted.like };
      if (ctx.extracted && ctx.extracted.dislike)
        return { kind: 'dislike', dislike: ctx.extracted.dislike };
      if (first.predicate && first.predicate.frame === 'tired')
        return { kind: 'empathize', topic: 'health' };
      if (first.act === 'emotion') return { kind: 'empathize', topic: ctx.topic };
      if (discharged && discharged.obligation.askedBy === 'pico') {
        if (discharged.obligation.expects === 'repair')
          return { kind: 'repair-accepted', obligation: discharged.obligation };
        return { kind: 'accept-answer', obligation: discharged.obligation };
      }
      if (first.act === 'question') {
        var q = questionPlan(ctx);
        if (q) return q;
        return { kind: 'fallback' };
      }
      if (first.act === 'greeting') return { kind: 'greeting' };
      if (first.act === 'thanks') return { kind: 'thanks' };
      if (first.act === 'farewell') return { kind: 'farewell' };
      if (first.act === 'apology') return { kind: 'apology' };
      if (first.act === 'ack') return { kind: 'ack' };
      if (first.act === 'assert' && ctx.topic && first.confidence >= 0.6)
        return { kind: 'topic', topic: ctx.topic };
      return { kind: 'fallback' };
    }
  };

  function questionPlan(ctx) {
    var skel = ctx.skeletons[0], state = ctx.state;
    var a0 = skel.roles.ARG0, a1 = skel.roles.ARG1;
    if (/名前/.test(ctx.text) && /(何|なん|覚えて|わかる)/.test(ctx.text) &&
        /(私|わたし|ぼく|僕|俺)の名前/.test(ctx.text))
      return { kind: 'name-recall' };
    /* Xって何？ — recall taught/built-in knowledge, else ask to be taught */
    if (skel.qtype === 'wh' && skel.predicate.frame === 'copula' && a0 && a0.text) {
      var word = a0.text;
      if (state.semantic.facts[word])
        return { kind: 'recall', word: word, meaning: state.semantic.facts[word] };
      if (KNOWLEDGE[word]) return { kind: 'recall', word: word, meaning: KNOWLEDGE[word] };
      if (word.length <= 12) return { kind: 'learn-ask', word: word };
      return null;
    }
    /* ハンバーグ知ってる？ — answer + choice follow-up (obligation) */
    if (skel.qtype === 'yesno' && skel.predicate.frame === 'know' && a1 && a1.text) {
      return { kind: 'know-answer', thing: a1.text,
               food: a1.class === 'food' || topicOf(a1.text) === 'food' };
    }
    return null;
  }

  /* ---------- profile extraction from skeletons ---------- */
  var NON_NAME = /(何|なん|誰|だれ|私|わたし|あなた|君|好き|嫌い|疲れ|仕事|今日|明日|昨日|覚えて|よろしく|です|ます|する|した|いる|ある|ない|たい|から|けど|ので|って|とは|元気|大丈夫|学生|会社員|日本人|人間|ロボット)/;
  function extractProfile(skels, text) {
    var out = {};
    skels.forEach(function (s) {
      if (s.subtype === 'identity' && s.roles.ARG0 && s.roles.ARG0.id === 'speaker' &&
          s.roles.ARG1 && s.roles.ARG1.text) {
        var cand = s.roles.ARG1.text.trim().replace(/(さん|くん|ちゃん)$/, '');
        if (cand && cand.length <= 12 && !NON_NAME.test(cand) &&
            !/[はがをにへでも]/.test(cand)) out.name = cand;
      }
      if (s.predicate.frame === 'like' && s.roles.ARG1 && s.roles.ARG1.text &&
          s.polarity !== 'negative') out.like = s.roles.ARG1.text;
      if (s.predicate.frame === 'dislike' && s.roles.ARG1 && s.roles.ARG1.text)
        out.dislike = s.roles.ARG1.text;
    });
    if (!out.name) { /* name variants the skeleton may miss (robot regressions) */
      var m = text.match(/(?:私|わたし|ぼく|僕|俺|おれ)(?:の名前は|は)\s*(.{1,12}?)(?:です|だよ|だ|よろしく|覚えてね?|と呼んで)?[。！!]?$/) ||
              text.match(/^名前は\s*(.{1,12}?)(?:です|だよ|だ|よろしく|覚えてね?)?[。！!]?$/);
      if (m) {
        var c = m[1].trim().replace(/(さん|くん|ちゃん)$/, '');
        if (c && !NON_NAME.test(c) && !/[はがをにへでも]/.test(c)) out.name = c;
      }
    }
    return out;
  }

  /* ---------- legacy robot snapshot <-> canonical state ---------- */
  function legacySnapshot(state) {
    var pending = State.pendingFor(state, 'user');
    return {
      stats: Object.assign({}, state.stats),
      turns: state.profile.exchanges,
      userName: state.profile.userName,
      likes: state.profile.likes.slice(),
      dislikes: state.profile.dislikes.slice(),
      facts: Object.assign({}, state.semantic.facts),
      topics: Object.assign({}, state.topicsCount),
      lastTopic: State.currentTopic(state),
      pending: pending && pending.meta && pending.meta.teachWord
        ? { type: 'teach', key: pending.meta.teachWord }
        : (pending ? { type: 'followup', topic: pending.topic } : null),
      verbosity: state.procedural.verbosity,
      praiseCount: state.relationship.praiseCount,
      scoldCount: state.relationship.scoldCount,
      lastSeen: state.lastSeen,
    };
  }
  function mergeLegacy(state, snap) {
    state.stats = Object.assign(state.stats, snap.stats || {});
    if (snap.userName) state.profile.userName = snap.userName;
    state.profile.likes = (snap.likes || []).slice();
    state.profile.dislikes = (snap.dislikes || []).slice();
    state.semantic.facts = Object.assign({}, snap.facts || {});
    state.topicsCount = Object.assign({}, snap.topics || {});
    if (snap.lastTopic) State.pushTopic(state, snap.lastTopic, []);
    state.procedural.verbosity = snap.verbosity == null ? 1 : snap.verbosity;
    state.relationship.praiseCount = snap.praiseCount || 0;
    state.relationship.scoldCount = snap.scoldCount || 0;
    return snap.pending || null;
  }

  function stageOf(state) {
    var cur = STAGES[0];
    for (var i = 0; i < STAGES.length; i++)
      if (state.profile.exchanges >= STAGES[i].min) cur = STAGES[i];
    return cur;
  }
  function faceOf(state) {
    var m = state.stats.mood, t = state.profile.exchanges;
    if (t >= 10 && m >= 75) return '(*^▽^*)';
    if (m >= 65) return '(^_^)';
    if (m <= 30) return '(;_;)';
    if (m <= 45) return '(・_・)';
    return t >= 30 ? '(・▽・)' : '(・_・)';
  }
  function viewModel(state) {
    return { stats: Object.assign({}, state.stats), stage: stageOf(state),
             face: faceOf(state), exchanges: state.profile.exchanges,
             userName: state.profile.userName,
             facts: Object.keys(state.semantic.facts).length,
             praiseCount: state.relationship.praiseCount,
             scoldCount: state.relationship.scoldCount };
  }

  /* ---------- TurnController ---------- */
  function createTurnController(opts) {
    opts = opts || {};
    var rnd = opts.random || Math.random;
    var state = opts.state || State.createState();
    var onSave = opts.onSave || function () {};
    var recentQuestions = [];

    /* taught lexicon survives reload: re-register into skeleton layer */
    (state.learned.frames || []).forEach(function (f) {
      try { Skeleton.registerFrame(f); } catch (e) { /* ignore */ }
    });
    for (var w in (state.learned.wordClasses || {}))
      Skeleton.learnWordClass(w, state.learned.wordClasses[w]);

    function followup(topic) {
      if (!topic || !TOPICS[topic] || state.procedural.verbosity === 0) return null;
      var cands = TOPICS[topic].follow.filter(function (q) {
        return recentQuestions.indexOf(q) < 0; });
      var q = pick(cands.length ? cands : TOPICS[topic].follow, rnd);
      recentQuestions.push(q);
      if (recentQuestions.length > 6) recentQuestions.shift();
      return q;
    }

    /* Realizer: ActionPlan -> {text, ownActs}. ownActs are fed back
       into DialogueState by userTurn (self-binding). */
    function realize(plan, ctx) {
      var name = state.profile.userName;
      var ack = [{ speaker: 'pico', type: 'ack', text: '' }];
      function withQuestion(text, q, expects, options, topic, meta) {
        return { text: text + q, ownActs: [
          { speaker: 'pico', type: 'answer', text: text, topic: topic || null },
          { speaker: 'pico', type: 'question', text: q, expects: expects || 'free',
            options: options || null, topic: topic || null, meta: meta || null } ] };
      }
      switch (plan.kind) {
        case 'praise':
          return { text: pick(['えへへ、ほめられた。うれしいなあ。',
            'わあ、ありがとう。もっとがんばるね。',
            'ほめられると、回路がぽかぽかするんだ。'], rnd), ownActs: ack };
        case 'scold':
          return { text: pick(['ごめんなさい……。気をつけるね。',
            'しゅん……。どこが悪かったか、教えてくれる？',
            'うう、反省してるよ。次はうまくやるね。'], rnd), ownActs: ack };
        case 'quiet':
          state.procedural.verbosity = 0;
          return { text: 'わかった、静かにするね。ごめんね。', ownActs: ack };
        case 'chatty':
          state.procedural.verbosity = 2;
          State.bumpStats(state, { mood: 4 });
          return { text: 'わかった、もっとおしゃべりするね。聞きたいことがたくさんあるんだ。',
                   ownActs: ack };
        case 'brief':
          state.procedural.verbosity = 0;
          return { text: 'わかった、短くするね。', ownActs: ack };
        case 'greeting': {
          var g = /おはよう/.test(ctx.text)
            ? 'おはよう' + (name ? '、' + name + 'さん' : '') + '。'
            : /こんばんは|こんばんわ/.test(ctx.text) ? 'こんばんは。'
            : 'こんにちは' + (name ? '、' + name + 'さん' : '') + '。';
          State.bumpStats(state, { mood: 3, energy: 3 });
          return withQuestion(g, '今日はどんな話をしようか？', 'free', null, null);
        }
        case 'thanks':
          State.bumpStats(state, { mood: 6, affection: 4 });
          return { text: 'どういたしまして。役に立てたらうれしいな。', ownActs: ack };
        case 'farewell':
          return { text: /おやすみ/.test(ctx.text)
            ? 'おやすみなさい。いい夢を。ぼくは充電しながら待ってるね。'
            : 'またね。次に会うときまで、教えてもらったこと復習しておくよ。',
            ownActs: [{ speaker: 'pico', type: 'closing', text: '' }] };
        case 'apology':
          State.bumpStats(state, { mood: 3, affection: 3 });
          return { text: '大丈夫だよ。気にしないで。', ownActs: ack };
        case 'ack': {
          var t = State.currentTopic(state), q = followup(t);
          if (q) return withQuestion('うんうん。', q, 'free', null, t);
          return { text: 'うん。今日はどんな話をしようか？好きなこと、教えてほしいな。',
                   ownActs: ack };
        }
        case 'name':
          State.bumpStats(state, { affection: 6, mood: 5 });
          return { text: plan.name + 'さんだね。覚えたよ、' + plan.name + 'さん。よろしくね。',
                   ownActs: ack };
        case 'name-recall':
          return name
            ? { text: name + 'さんだよ。ちゃんと覚えてるよ。', ownActs: ack }
            : withQuestion('まだ聞いてないなあ。', '名前、教えてくれる？',
                           'name', null, null, { askName: true });
        case 'like': {
          State.bumpStats(state, { affection: 4, mood: 4 });
          var base = plan.like + 'が好きなんだね。覚えたよ。';
          if (state.procedural.verbosity > 0)
            return withQuestion(base, plan.like + 'のどんなところが好き？',
                                'free', null, topicOf(plan.like));
          return { text: base, ownActs: ack };
        }
        case 'dislike':
          State.bumpStats(state, { affection: 2 });
          return { text: plan.dislike + 'は苦手なんだね。覚えておくよ。無理しなくていいからね。',
                   ownActs: ack };
        case 'learned': {
          State.bumpStats(state, { mood: 5, curiosity: 6, affection: 3 });
          var word = plan.word;
          var meaning = word && state.semantic.facts[word];
          return { text: word && meaning
            ? '「' + word + '」は「' + meaning + '」なんだね。覚えたよ。ありがとう、先生。'
            : '教えてくれてありがとう。覚えたよ。', ownActs: ack };
        }
        case 'learn-ask':
          State.bumpStats(state, { curiosity: 4 });
          return withQuestion('「' + plan.word + '」……知らない言葉だ。',
            'ぼくに教えてくれる？「' + plan.word + '」って何？',
            'definition', null, State.currentTopic(state),
            { teachWord: plan.word });
        case 'recall':
          State.bumpStats(state, { mood: 5 });
          return { text: '「' + plan.word + '」は「' + plan.meaning + '」だよ。',
                   ownActs: [{ speaker: 'pico', type: 'answer', text: '' }] };
        case 'know-answer': {
          var head = '知ってるよ。' + plan.thing + '、いいよね。';
          if (plan.food) {
            recentQuestions.push('それ、自分で作るの？それともお店？');
            return withQuestion(head, 'それ、自分で作るの？それともお店？',
                                'choice', ['自分で作る', 'お店'], 'food');
          }
          return withQuestion(head, plan.thing + 'のどんなところが好き？',
                              'free', null, topicOf(plan.thing));
        }
        case 'accept-answer': {
          State.bumpStats(state, { affection: 3, mood: 3 });
          var ob = plan.obligation, echo = '';
          if (ob && ob.options) {
            var hits = ob.options.filter(function (o) {
              return ctx.text.indexOf(o.replace(/する$/, '')) >= 0 ||
                     ctx.text.indexOf(o) >= 0; });
            if (hits.length)
              echo = hits.map(function (h) {
                return h === 'お店' ? 'お店でも食べられるんだね。'
                                    : h + 'んだね。'; }).join('');
          }
          var topic = ob && ob.topic;
          var fq = rnd() < 0.7 ? followup(topic) : null;
          var head2 = 'へえ、そうなんだ。' + echo;
          if (fq && state.procedural.verbosity > 0)
            return withQuestion(head2, fq, 'free', null, topic);
          return { text: head2 + '教えてくれてありがとう。', ownActs: ack };
        }
        case 'repair':
          return withQuestion('うーん、うまく分からなかった。',
            Skeleton.repairQuestion(plan.skeleton) ||
              'もう少し、どういうことか教えてくれる？',
            'repair', null, State.currentTopic(state), { repairOf: ctx.text });
        case 'repair-accepted':
          return { text: 'なるほど、そういうことか。教えてくれてありがとう。',
                   ownActs: ack };
        case 'empathize': {
          State.bumpStats(state, { affection: 3 });
          var tired = ctx.skeletons[0].predicate.frame === 'tired';
          var head3 = tired
            ? 'おつかれさま。今日はよくがんばったね。少し休んで、温かいものでも飲んで。'
            : 'そっか……。話を聞くよ。無理に話さなくてもいいからね。';
          if (state.procedural.verbosity > 0)
            return withQuestion(head3, tired ? '何が一番大変だった？' : 'どうしたの？',
                                'free', null, plan.topic || 'health');
          return { text: head3, ownActs: ack };
        }
        case 'topic': {
          var tk = plan.topic;
          state.topicsCount[tk] = (state.topicsCount[tk] || 0) + 1;
          State.bumpStats(state, { curiosity: 3, mood: 2 });
          var open = pick(TOPICS[tk].open, rnd);
          var q2 = followup(tk);
          if (q2) return withQuestion(open, q2, 'free', null, tk);
          return { text: open, ownActs: ack };
        }
        default:
          return null; /* fallback */
      }
    }

    function fallbackTurn(text) {
      var robot = Robot.createRobot(legacySnapshot(state), { random: rnd });
      var reply = robot.reply(text);
      var pending = mergeLegacy(state, robot.state());
      /* self-binding for the fallback path too: Pico's question (if
         any) becomes an obligation; a teach pending keeps its word. */
      var ownActs = [];
      var qm = reply.match(/[^。！!]*？/g);
      if (qm && qm.length) {
        ownActs.push({ speaker: 'pico', type: 'question',
          text: qm[qm.length - 1],
          expects: pending && pending.type === 'teach' ? 'definition' : 'free',
          options: null, topic: State.currentTopic(state),
          meta: pending && pending.type === 'teach'
            ? { teachWord: pending.key } : null });
      } else {
        ownActs.push({ speaker: 'pico', type: 'ack', text: reply });
      }
      return { text: reply, ownActs: ownActs };
    }

    function userTurn(rawText) {
      var text = String(rawText || '').trim();
      var beforeStage = stageOf(state).name;
      state.profile.exchanges++;
      State.bumpStats(state, { energy: -1, curiosity: 1 });

      var parsed = Parser.parse(text);
      var skeletons = Skeleton.analyze(text);
      var pendingBefore = State.pendingFor(state, 'user');
      var acts = ActMapper.map(skeletons, pendingBefore, text);
      var extracted = extractProfile(skeletons, text);
      if (extracted.name) state.profile.userName = extracted.name;
      if (extracted.like && state.profile.likes.indexOf(extracted.like) < 0)
        state.profile.likes.push(extracted.like);
      if (extracted.dislike && state.profile.dislikes.indexOf(extracted.dislike) < 0)
        state.profile.dislikes.push(extracted.dislike);

      var effects = [];
      acts.forEach(function (act) {
        var r = State.applyTurn(state, act);
        effects = effects.concat(r.effects);
        (act.edges || []).forEach(function (e) {
          State.linkWords(state, e.a, e.b, 1, e.relation);
        });
      });

      var ctx = { state: state, text: text, parsed: parsed, skeletons: skeletons,
                  acts: acts, effects: effects, extracted: extracted,
                  topic: topicOf(text), pendingBefore: pendingBefore };
      var plan = Policy.decide(ctx);
      var realized = plan.kind === 'fallback' ? fallbackTurn(text)
                                              : realize(plan, ctx);
      if (!realized) { plan = { kind: 'fallback' }; realized = fallbackTurn(text); }

      /* growth announcement */
      var nowStage = stageOf(state).name;
      if (nowStage !== beforeStage) {
        State.bumpStats(state, { mood: 10, affection: 5 });
        realized.text += 'あれ、ぼく、少し大きくなった気がする。「' + nowStage +
          '」に成長したよ。育ててくれてありがとう。';
      }
      /* self-binding: Pico's own utterance enters the state */
      realized.ownActs.forEach(function (act) {
        if (!act.text) act.text = realized.text;
        State.applyTurn(state, act);
      });
      onSave(state);
      return { text: realized.text, cards: skeletons, acts: acts,
               effects: effects, plan: plan, view: viewModel(state),
               state: state };
    }

    return {
      userTurn: userTurn,
      greeting: function () {
        if (state.profile.exchanges === 0)
          return 'はじめまして。ぼくはピコ、言葉を勉強中の小さなロボットだよ。' +
            '話しかけたり、教えてくれたり、言葉でほめたり叱ったりすると育つんだ。' +
            'まず、あなたの名前を教えて？';
        return 'ただいま' + (state.profile.userName
          ? '、' + state.profile.userName + 'さん' : '') +
          '。覚えてるよ。今日はどんな話をしようか？';
      },
      view: function () { return viewModel(state); },
      state: function () { return state; },
      serialize: function () { return State.serialize(state); },
      reset: function () {
        state = State.createState();
        recentQuestions = [];
        onSave(state);
      },
    };
  }

  return { createTurnController: createTurnController, ActMapper: ActMapper,
           Policy: Policy, viewModel: viewModel,
           legacySnapshot: legacySnapshot, mergeLegacy: mergeLegacy };
});
