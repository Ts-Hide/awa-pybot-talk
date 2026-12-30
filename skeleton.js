/* skeleton.js — semantic skeleton layer for Pico.
   Natural sentence <-> skeleton (predicate frame + roles + modifiers
   + polarity/tense/modality + speech-act wrapper + confidence).
   Design: AMR-style abstraction (Banarescu et al. 2013) reduced to a
   Japanese predicate-argument frame (KNP/Kyoto case frames), with
   PropBank-like ARG0..ARG2 mapped to Japanese cases, DRS-like
   referent ids, and a speech-act wrapper (AMR has none; dialogue
   needs one). One pattern table drives both analysis and generation.
   UMD, no dependencies. See SKELETON.md. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    var parser = null;
    try { parser = require('./parser.js'); } catch (e) { /* optional */ }
    module.exports = factory(parser);
  } else root.PicoSkeleton = factory(root.PicoParser || null);
})(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  /* ---------- frame / pattern table (shared by analyze & generate) ----------
     roles: ARG -> default case particle for generation.
     forms: surface endings recognised in analysis, keyed by
     tense_polarity (present, past, neg, pastNeg) x plain/polite is
     collapsed: each form entry carries its own features. */
  function V(lemma, frame, roles, forms) {
    return { lemma: lemma, frame: frame, roles: roles, forms: forms, kind: 'verb' };
  }
  function F(surface, tense, polarity, polite, extra) {
    var f = { surface: surface, tense: tense || 'present',
              polarity: polarity || 'affirmative', polite: !!polite };
    if (extra) for (var k in extra) f[k] = extra[k];
    return f;
  }

  var LEXICON = [
    V('作る', 'make', { ARG0: 'は', ARG1: 'を' },
      [F('作りました','past','affirmative',1),F('作りませんでした','past','negative',1),
       F('作りません','present','negative',1),F('作ります','present','affirmative',1),
       F('作らなかった','past','negative'),F('作らない','present','negative'),
       F('作った','past'),F('作る')]),
    V('食べる', 'eat', { ARG0: 'は', ARG1: 'を' },
      [F('食べられました','past','affirmative',1,{modality:'potential'}),
       F('食べられます','present','affirmative',1,{modality:'potential'}),
       F('食べられない','present','negative',0,{modality:'potential'}),
       F('食べられる','present','affirmative',0,{modality:'potential'}),
       F('食べました','past','affirmative',1),F('食べません','present','negative',1),
       F('食べなかった','past','negative'),F('食べない','present','negative'),
       F('食べたい','present','affirmative',0,{modality:'desire'}),
       F('食べた','past'),F('食べる')]),
    V('買う', 'buy', { ARG0: 'は', ARG1: 'を', ARG2: 'に' },
      [F('買いました','past','affirmative',1),F('買いません','present','negative',1),
       F('買わなかった','past','negative'),F('買わない','present','negative'),
       F('買った','past'),F('買う')]),
    V('行く', 'go', { ARG0: 'は', ARG2: 'に' },
      [F('行きました','past','affirmative',1),F('行きません','present','negative',1),
       F('行かなかった','past','negative'),F('行かない','present','negative'),
       F('行った','past'),F('行く')]),
    V('来る', 'come', { ARG0: 'は', ARG2: 'に' },
      [F('来ました','past','affirmative',1),F('来ません','present','negative',1),
       F('来なかった','past','negative'),F('来ない','present','negative'),
       F('来た','past'),F('来る')]),
    V('会う', 'meet', { ARG0: 'は', ARG2: 'に' },
      [F('会いました','past','affirmative',1),F('会いません','present','negative',1),
       F('会わなかった','past','negative'),F('会わない','present','negative'),
       F('会った','past'),F('会う')]),
    V('教える', 'teach', { ARG0: 'は', ARG1: 'を', ARG2: 'に' },
      [F('教えました','past','affirmative',1),F('教えません','present','negative',1),
       F('教えなかった','past','negative'),F('教えない','present','negative'),
       F('教えた','past'),F('教える')]),
    V('習う', 'learn', { ARG0: 'は', ARG1: 'を', ARG2: 'に' },
      [F('習いました','past','affirmative',1),F('習いません','present','negative',1),
       F('習わなかった','past','negative'),F('習わない','present','negative'),
       F('習った','past'),F('習う')]),
    V('学ぶ', 'learn', { ARG0: 'は', ARG1: 'を' },
      [F('学びました','past','affirmative',1),F('学びません','present','negative',1),
       F('学ばなかった','past','negative'),F('学ばない','present','negative'),
       F('学んだ','past'),F('学ぶ')]),
    V('知る', 'know', { ARG0: 'は', ARG1: 'を' },
      [F('知っています','present','affirmative',1,{aspect:'resultative'}),
       F('知っていました','past','affirmative',1,{aspect:'resultative'}),
       F('知りません','present','negative',1),
       F('知ってる','present','affirmative',0,{aspect:'resultative'}),
       F('知っている','present','affirmative',0,{aspect:'resultative'}),
       F('知ってた','past','affirmative',0,{aspect:'resultative'}),
       F('知らなかった','past','negative'),F('知らない','present','negative'),
       F('しってる','present','affirmative',0,{aspect:'resultative'}),
       F('しらない','present','negative'),F('しってた','past','affirmative',0,{aspect:'resultative'}),
       F('知った','past'),F('知る')]),
    V('働く', 'work', { ARG0: 'は' },
      [F('働きました','past','affirmative',1),F('働きません','present','negative',1),
       F('働かなかった','past','negative'),F('働かない','present','negative'),
       F('働いた','past'),F('働く')]),
    V('疲れる', 'tired', { ARG0: 'は' },
      [F('疲れました','past','affirmative',1),F('疲れています','present','affirmative',1,{aspect:'resultative'}),
       F('疲れてる','present','affirmative',0,{aspect:'resultative'}),
       F('疲れていない','present','negative',0,{aspect:'resultative'}),
       F('疲れた','past'),F('疲れる')]),
    V('ある', 'exist', { ARG1: 'が', ARG2: 'に' },
      [F('ありました','past','affirmative',1),F('ありません','present','negative',1),
       F('なかった','past','negative'),F('ない','present','negative'),
       F('あった','past'),F('ある')]),
    V('いる', 'exist', { ARG1: 'が', ARG2: 'に' },
      [F('いました','past','affirmative',1),F('いません','present','negative',1),
       F('いなかった','past','negative'),F('いない','present','negative'),
       F('いた','past'),F('いる')]),
    /* adjectival predicates: 好き/嫌い take ARG1 with が (Japanese
       double-subject / experiencer construction) */
    { lemma: '好き', frame: 'like', kind: 'adjectival', roles: { ARG0: 'は', ARG1: 'が' },
      forms: [F('好きでした','past','affirmative',1),F('好きではありません','present','negative',1),
              F('好きじゃない','present','negative'),F('好きだった','past'),
              F('好きです','present','affirmative',1),F('好きだ'),F('好き')] },
    { lemma: '嫌い', frame: 'dislike', kind: 'adjectival', roles: { ARG0: 'は', ARG1: 'が' },
      forms: [F('嫌いでした','past','affirmative',1),F('嫌いではありません','present','negative',1),
              F('嫌いじゃない','present','negative'),F('嫌いだった','past'),
              F('嫌いです','present','affirmative',1),F('嫌いだ'),F('嫌い')] },
    { lemma: '嬉しい', frame: 'emotion', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('嬉しかった','past'),F('嬉しくない','present','negative'),
              F('嬉しいです','present','affirmative',1),F('嬉しい')] },
    { lemma: '悲しい', frame: 'emotion', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('悲しかった','past'),F('悲しくない','present','negative'),
              F('悲しいです','present','affirmative',1),F('悲しい')] },
    { lemma: '楽しい', frame: 'emotion', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('楽しかった','past'),F('楽しくない','present','negative'),
              F('楽しいです','present','affirmative',1),F('楽しい')] },
    { lemma: '眠い', frame: 'state', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('眠かった','past'),F('眠くない','present','negative'),
              F('眠いです','present','affirmative',1),F('眠い')] },
    { lemma: '忙しい', frame: 'state', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('忙しかった','past'),F('忙しくない','present','negative'),
              F('忙しいです','present','affirmative',1),F('忙しい')] },
    { lemma: 'すごい', frame: 'praise', kind: 'adjective', roles: { ARG0: 'は' },
      forms: [F('すごかった','past'),F('すごいです','present','affirmative',1),F('すごい')] },
    /* copula: identity / definition / attribution. ARG1 is the
       complement; generation puts no particle before it. */
    { lemma: 'だ', frame: 'copula', kind: 'copula', roles: { ARG0: 'は', ARG1: '' },
      forms: [F('ではありませんでした','past','negative',1),F('ではありません','present','negative',1),
              F('じゃなかった','past','negative'),F('じゃない','present','negative'),
              F('でした','past','affirmative',1),F('だった','past'),
              F('です','present','affirmative',1),F('だ'),F('である')] },
  ];

  /* noun classes that disambiguate で (place vs instrument vs cause)
     and に (goal vs recipient vs time). Small built-in table;
     taught words can extend it via learnWord(). */
  var NOUN_CLASS = {
    'お店':'place','店':'place','学校':'place','家':'place','京都':'place','東京':'place',
    '公園':'place','駅':'place','会社':'place','部屋':'place','台所':'place',
    '箸':'instrument','はし':'instrument','スプーン':'instrument','ナイフ':'instrument',
    '仕事':'cause','勉強':'cause','雨':'cause','風邪':'cause',
    '友達':'person','先生':'person','母':'person','父':'person','あなた':'person',
    '私':'person','ぼく':'person','ピコ':'person','彼':'person','彼女':'person',
    '今日':'time','明日':'time','昨日':'time','今':'time','朝':'time','夜':'time',
    '来月':'time','先週':'time','週末':'time',
  };
  var TIME_WORDS = ['今日','明日','昨日','今朝','今晩','今','朝','夜','来月','先月','先週','来週','週末','さっき','あとで'];
  var WH = { '何':'thing','なに':'thing','誰':'person','だれ':'person','どこ':'place',
             'いつ':'time','なぜ':'reason','どうして':'reason','どう':'manner','いくつ':'quantity' };

  function ref(text, caseParticle, zero) {
    var r = { text: text, case: caseParticle || null, zero: !!zero };
    if (text === '私' || text === 'ぼく' || text === '僕') r.id = 'speaker';
    else if (text === 'あなた' || text === 'きみ' || text === '君') r.id = 'addressee';
    else r.id = 'x:' + text;
    if (NOUN_CLASS[text]) r.class = NOUN_CLASS[text];
    return r;
  }

  function stripFinal(s) {
    /* sentence-final particles / politeness tails that are not part
       of the predicate; returns {core, particle} */
    var particles = ['だよね','ですよね','だよな','よね','だね','だよ','ですよ','ますよ',
                     'なあ','ね','よ','な','わ','ぞ','ぜ','さ','もん','の'];
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (s.length > p.length && s.slice(-p.length) === p) {
        return { core: s.slice(0, -p.length), particle: p };
      }
    }
    return { core: s, particle: null };
  }

  /* Split prefix (everything before predicate) into case phrases.
     Particles: は が を に で から へ と も の(possessive, kept inside).
     Returns [{text, particle}] in surface order; trailing text with
     no particle is {text, particle:null}. */
  function casePhrases(prefix) {
    var out = [], buf = '', i = 0;
    var multi = ['から','まで','より'];
    while (i < prefix.length) {
      var two = prefix.slice(i, i + 2);
      if (multi.indexOf(two) >= 0 && buf) {
        out.push({ text: buf, particle: two }); buf = ''; i += 2; continue;
      }
      var ch = prefix[i];
      if ('はがをにでへとも'.indexOf(ch) >= 0 && buf) {
        /* でも = で+も : place/topic emphasis, keep as で */
        if (ch === 'で' && prefix[i + 1] === 'も') {
          out.push({ text: buf, particle: 'で', emphatic: true }); buf = ''; i += 2; continue;
        }
        out.push({ text: buf, particle: ch }); buf = ''; i++; continue;
      }
      buf += ch; i++;
    }
    if (buf) out.push({ text: buf, particle: null });
    return out;
  }

  function findPredicate(core) {
    /* longest surface match at end of core */
    var best = null;
    LEXICON.forEach(function (entry) {
      entry.forms.forEach(function (form) {
        if (core.length >= form.surface.length &&
            core.slice(-form.surface.length) === form.surface) {
          if (!best || form.surface.length > best.form.surface.length) {
            best = { entry: entry, form: form,
                     prefix: core.slice(0, core.length - form.surface.length) };
          }
        }
      });
    });
    return best;
  }

  function analyzeOne(rawText, opts) {
    opts = opts || {};
    var text = String(rawText || '').replace(/[\s　、,]+/g, '');
    var isQ = /[?？]$/.test(text) || /(か|かな|かしら)[?？]?$/.test(text);
    var body = text.replace(/[。．.!！?？…]+$/, '');
    var stripped = stripFinal(body);
    var core = stripped.core;
    /* question particle か after predicate */
    if (/か$/.test(core) && !/ですか$|ますか$/.test(core)) core = core.slice(0, -1);
    core = core.replace(/(です|ます)か$/, '$1');

    var skel = {
      act: isQ ? 'question' : 'assert',
      qtype: null, focus: null,
      predicate: null, roles: {}, modifiers: {},
      polarity: 'affirmative', tense: 'present', aspect: null,
      modality: null, finalParticle: stripped.particle,
      confidence: 0.5, alternatives: [], surface: rawText,
    };

    /* choice question: A？それともB？ / AかBか */
    var choice = body.match(/^(.+?)[?？]それとも(.+?)[?？]?$/);
    if (choice) {
      skel.act = 'question'; skel.qtype = 'choice';
      skel.predicate = { lemma: '選択', frame: 'choice' };
      skel.options = [choice[1], choice[2]];
      skel.confidence = 0.9;
      return skel;
    }

    /* request / scold surface acts before predicate analysis */
    if (/静かにして|やめて|だめ|ダメ|いけません|禁止/.test(body)) {
      skel.act = /だめ|ダメ|いけません/.test(body) ? 'scold' : 'request';
      skel.predicate = { lemma: '静かにする', frame: 'request' };
      skel.roles.ARG1 = ref('静かに', null);
      skel.confidence = 0.85;
      return skel;
    }
    if (/ありがとう|えらい|よくでき|上手|すごい/.test(body) && !/すごい(です|だ)?$/.test(core)) {
      skel.act = 'praise';
      skel.predicate = { lemma: 'ほめる', frame: 'praise' };
      skel.confidence = 0.8;
      return skel;
    }

    /* wh-question copula: Xって何？ / Xは何ですか */
    var whCop = core.match(/^(.+?)(って|は|が)(何|なに|誰|だれ|どこ|いつ)(です|だ)?$/);
    if (whCop && isQ) {
      skel.qtype = 'wh'; skel.focus = 'ARG1';
      skel.predicate = { lemma: 'だ', frame: 'copula' };
      skel.roles.ARG0 = ref(whCop[1], 'は');
      skel.roles.ARG1 = { text: whCop[3], wh: WH[whCop[3]], id: 'wh', case: null, zero: false };
      skel.polite = true;
      skel.confidence = 0.92;
      return skel;
    }

    var pred = findPredicate(core);
    if (!pred) {
      /* zero copula: XはY (だ/です omitted, common in casual speech) */
      var zc = core.match(/^(.+?)は(.+)$/);
      if (zc) {
        skel.predicate = { lemma: 'だ', frame: 'copula', surface: '' };
        skel.patternId = 'copula:だ';
        skel.roles.ARG0 = ref(zc[1], 'は');
        skel.roles.ARG1 = ref(zc[2], null);
        skel.subtype = /名前$/.test(zc[1]) ? 'name'
          : (skel.roles.ARG0.id === 'speaker' || skel.roles.ARG0.id === 'addressee')
            ? 'identity' : 'definition';
        skel.confidence = 0.75;
        if (isQ) skel.qtype = 'yesno';
        return skel;
      }
    }
    if (!pred) {
      /* unknown predicate: keep as fragment skeleton, low confidence,
         candidate for teaching/repair rather than a guess */
      skel.predicate = { lemma: core, frame: 'unknown' };
      skel.confidence = 0.2;
      skel.needsRepair = true;
      return skel;
    }
    var entry = pred.entry, form = pred.form;
    skel.predicate = { lemma: entry.lemma, frame: entry.frame, surface: form.surface };
    skel.patternId = entry.frame + ':' + entry.lemma;
    skel.tense = form.tense; skel.polarity = form.polarity;
    skel.aspect = form.aspect || null;
    skel.modality = form.modality || null;
    skel.polite = !!form.polite;
    skel.confidence = 0.85;

    var prefix = pred.prefix;
    for (var ti = 0; ti < TIME_WORDS.length; ti++) {
      var tw = TIME_WORDS[ti];
      if (tw.length >= 2 && prefix.indexOf(tw) === 0 && prefix.length > tw.length &&
          'はに'.indexOf(prefix[tw.length]) < 0) {
        skel.modifiers.time = ref(tw, null);
        prefix = prefix.slice(tw.length);
        break;
      }
    }
    var phrases;
    if (entry.kind === 'copula' && prefix.indexOf('は') > 0) {
      var hi = prefix.indexOf('は');
      phrases = [{ text: prefix.slice(0, hi), particle: 'は' },
                 { text: prefix.slice(hi + 1), particle: null }];
    } else phrases = casePhrases(prefix);
    var topic = null;
    phrases.forEach(function (ph) {
      var t = ph.text.replace(/^(ところで|それで|じゃあ|あのね)/, '');
      if (!t) return;
      if (TIME_WORDS.indexOf(t) >= 0 && (ph.particle === 'は' || ph.particle === 'に' || !ph.particle)) {
        skel.modifiers.time = ref(t, ph.particle); return;
      }
      switch (ph.particle) {
        case 'は':
          topic = ref(t, 'は');
          if (entry.frame === 'exist') skel.modifiers.place = ref(t, 'は');
          else if (!skel.roles.ARG0) skel.roles.ARG0 = topic;
          else skel.modifiers.topic = topic;
          break;
        case 'が':
          if (entry.frame === 'like' || entry.frame === 'dislike' || entry.frame === 'exist') {
            if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'が');
          } else if (!skel.roles.ARG0) skel.roles.ARG0 = ref(t, 'が');
          else if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'が');
          break;
        case 'を':
          if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'を');
          break;
        case 'に':
          if (NOUN_CLASS[t] === 'time') skel.modifiers.time = ref(t, 'に');
          else if (!skel.roles.ARG2) skel.roles.ARG2 = ref(t, 'に');
          else skel.modifiers.goal = ref(t, 'に');
          break;
        case 'へ':
          skel.modifiers.goal = ref(t, 'へ');
          if (!skel.roles.ARG2) skel.roles.ARG2 = ref(t, 'へ');
          break;
        case 'から':
          skel.modifiers.source = ref(t, 'から'); break;
        case 'と':
          skel.modifiers.comitative = ref(t, 'と'); break;
        case 'も':
          if (!skel.roles.ARG0) skel.roles.ARG0 = ref(t, 'も');
          else skel.modifiers.also = ref(t, 'も');
          break;
        case 'で': {
          var cls = NOUN_CLASS[t];
          if (t === '自分') skel.modifiers.manner = ref(t, 'で');
          else if (cls === 'instrument') skel.modifiers.instrument = ref(t, 'で');
          else if (cls === 'cause') skel.modifiers.cause = ref(t, 'で');
          else if (cls === 'place') skel.modifiers.place = ref(t, 'で');
          else {
            /* genuinely ambiguous で: place default + alternative */
            skel.modifiers.place = ref(t, 'で');
            var alt = JSON.parse(JSON.stringify(skel));
            delete alt.modifiers.place;
            alt.modifiers.instrument = ref(t, 'で');
            alt.confidence = 0.35;
            skel.alternatives.push(alt);
            skel.confidence = Math.min(skel.confidence, 0.6);
          }
          break;
        }
        default: /* no particle: copula complement / bare object / adverb */
          if (entry.kind === 'copula' && !skel.roles.ARG1) skel.roles.ARG1 = ref(t, null);
          else if (!skel.roles.ARG1 && entry.roles.ARG1) skel.roles.ARG1 = ref(t, null);
          else if (!skel.roles.ARG0) skel.roles.ARG0 = ref(t, null);
          else skel.modifiers.manner = ref(t, null);
      }
    });

    /* copula subtype: name introduction / definition / identity */
    if (entry.frame === 'copula' && skel.roles.ARG0 && skel.roles.ARG1) {
      if (/名前$/.test(skel.roles.ARG0.text)) skel.subtype = 'name';
      else if (skel.roles.ARG0.id === 'speaker' || skel.roles.ARG0.id === 'addressee')
        skel.subtype = 'identity';
      else skel.subtype = 'definition';
    }
    if (entry.frame === 'praise') skel.act = 'praise';

    /* wh focus inside roles */
    ['ARG0','ARG1','ARG2'].forEach(function (r) {
      var v = skel.roles[r];
      if (v && WH[v.text]) {
        v.wh = WH[v.text]; v.id = 'wh';
        skel.qtype = 'wh'; skel.focus = r; skel.act = 'question';
      }
    });
    if (isQ && !skel.qtype) skel.qtype = 'yesno';

    /* zero pronouns: missing core roles are referents, not absence.
       Default resolution speaker (statement) — but a bare question
       is ambiguous between speaker/addressee: keep alternative. */
    var needsArg0 = entry.roles.ARG0 && !skel.roles.ARG0 && entry.frame !== 'exist' && entry.frame !== 'praise';
    if (needsArg0) {
      var who = opts.speaker === 'pico' ? 'ぼく' : '私';
      skel.roles.ARG0 = ref(who, null, true);
      skel.confidence = Math.min(skel.confidence, 0.7);
      if (isQ) {
        var alt2 = JSON.parse(JSON.stringify(skel));
        alt2.roles.ARG0 = ref('あなた', null, true);
        alt2.confidence = 0.4;
        skel.alternatives.push(alt2);
      }
    }
    if (entry.roles.ARG1 && !skel.roles.ARG1 && entry.kind === 'verb') {
      skel.roles.ARG1 = { text: null, id: 'zero:topic', case: null, zero: true };
      skel.confidence = Math.min(skel.confidence, 0.65);
    }
    return skel;
  }

  /* analyze(text, parserResult?) -> [skeleton per sentence] */
  function analyze(text, parserResult, opts) {
    if (/それとも/.test(String(text || ''))) return [analyzeOne(text, opts)];
    if (parserResult && parserResult.sentences) {
      return parserResult.sentences.map(function (s) {
        return analyzeOne(s.text, opts);
      });
    }
    if (Parser) {
      var p = Parser.parse(text);
      if (p.sentences.length) {
        return p.sentences.map(function (s) { return analyzeOne(s.text, opts); });
      }
    }
    return [analyzeOne(text, opts)];
  }

  /* ---------- generation: skeleton -> surface ----------
     Uses the same LEXICON forms table (reverse lookup by features). */
  function formFor(entry, skel, style) {
    var polite = style && style.polite != null ? style.polite : !!skel.polite;
    var cands = entry.forms.filter(function (f) {
      return f.tense === skel.tense && f.polarity === skel.polarity &&
             (f.modality || null) === (skel.modality || null) &&
             (f.aspect || null) === (skel.aspect || null);
    });
    if (!cands.length) cands = entry.forms.filter(function (f) {
      return f.tense === skel.tense && f.polarity === skel.polarity;
    });
    if (!cands.length) cands = entry.forms;
    if (entry.kind === 'copula') {
      var pref = skel.tense === 'past'
        ? (skel.polarity === 'negative' ? 'じゃなかった' : (polite ? 'でした' : 'だった'))
        : (skel.polarity === 'negative' ? 'じゃない' : (polite ? 'です' : 'だ'));
      var hit = cands.filter(function (f) { return f.surface === pref; })[0];
      if (hit) return hit.surface;
    }
    var exact = cands.filter(function (f) { return !!f.polite === polite; });
    var chosen = (exact.length ? exact : cands)
      .sort(function (a, b) { return b.surface.length - a.surface.length; })[0];
    return chosen.surface;
  }

  function generate(skel, style) {
    style = style || {};
    if (skel.qtype === 'choice' && skel.options) {
      return skel.options[0] + '？それとも' + skel.options[1] + '？';
    }
    var entry = null;
    LEXICON.forEach(function (e) {
      if (e.lemma === skel.predicate.lemma && e.frame === skel.predicate.frame) entry = e;
    });
    if (!entry) return skel.surface || skel.predicate.lemma;

    var parts = [];
    if (skel.modifiers.time) parts.push(skel.modifiers.time.text + 'は');
    ['ARG0', 'ARG2', 'ARG1'].forEach(function (r) {
      var v = skel.roles[r];
      if (!v || v.zero) return;
      var particle = entry.roles[r];
      if (particle == null) particle = v.case || '';
      /* wh ARG1 of copula generated as 何ですか form below */
      parts.push(v.text + particle);
    });
    ['place','instrument','cause','manner','comitative','source'].forEach(function (m) {
      var v = skel.modifiers[m];
      if (v && !v.zero) parts.push(v.text + (v.case || 'で'));
    });
    /* goal already emitted as ARG2 for go/come; avoid duplication */
    var sentence = parts.join('') + formFor(entry, skel, style);
    if (skel.act === 'question') sentence += '？';
    else if (style.particle) sentence += style.particle;
    else if (skel.finalParticle && style.keepParticle) sentence += skel.finalParticle;
    return sentence;
  }

  /* canonical form for round-trip equality: meaning-bearing fields
     only (drop surface, confidence, alternatives, case allomorphs
     は/が on ARG0, polite). */
  function canonical(skel) {
    function cr(r) {
      if (!r) return null;
      return { text: r.text, zero: !!r.zero, wh: r.wh || null };
    }
    var roles = {}, mods = {};
    Object.keys(skel.roles).sort().forEach(function (k) { roles[k] = cr(skel.roles[k]); });
    Object.keys(skel.modifiers).sort().forEach(function (k) { mods[k] = cr(skel.modifiers[k]); });
    return JSON.stringify({
      act: skel.act, qtype: skel.qtype, focus: skel.focus,
      frame: skel.predicate.frame, lemma: skel.predicate.lemma,
      subtype: skel.subtype || null, roles: roles, modifiers: mods,
      options: skel.options || null,
      polarity: skel.polarity, tense: skel.tense,
      aspect: skel.aspect, modality: skel.modality,
    });
  }

  /* repair question for ambiguous / low-confidence skeletons */
  function repairQuestion(skel) {
    if (skel.needsRepair) return 'ごめんね、それ、どういう意味？教えてくれる？';
    if (skel.alternatives && skel.alternatives.length) {
      var a = skel.alternatives[0];
      if (a.modifiers.instrument && skel.modifiers.place) {
        return '「' + skel.modifiers.place.text + 'で」は、場所？それとも道具？';
      }
      if (a.roles.ARG0 && skel.roles.ARG0 &&
          a.roles.ARG0.text !== skel.roles.ARG0.text) {
        return 'それは、あなたのこと？それとも、ぼくのこと？';
      }
    }
    return null;
  }

  /* learning: a definition skeleton teaches a word; a taught verb
     frame can be registered into the shared pattern table. */
  function learnFrom(skel) {
    if (skel.predicate.frame === 'copula' && skel.subtype === 'definition' &&
        skel.roles.ARG0 && skel.roles.ARG1) {
      return { word: skel.roles.ARG0.text, definition: skel.roles.ARG1.text,
               frame: 'copula' };
    }
    return null;
  }
  function registerFrame(spec) {
    /* spec: {lemma, frame, roles, forms:[surface,...]} plain forms */
    var entry = { lemma: spec.lemma, frame: spec.frame, kind: 'verb',
      roles: spec.roles || { ARG0: 'は', ARG1: 'を' },
      forms: spec.forms.map(function (s) {
        return typeof s === 'string' ? F(s) : s;
      }) };
    LEXICON.push(entry);
    return entry;
  }
  function learnWordClass(word, cls) { NOUN_CLASS[word] = cls; }

  /* projection into state.js: proposition for common ground,
     obligation for questions, graph edges from roles */
  function toStateAct(skel, speaker) {
    var entities = [];
    ['ARG0','ARG1','ARG2'].forEach(function (r) {
      var v = skel.roles[r];
      if (v && v.text && !v.zero) entities.push(v.text);
    });
    var act = {
      speaker: speaker || 'user',
      type: skel.act === 'question' ? 'question'
          : skel.act === 'praise' ? 'praise'
          : skel.act === 'scold' ? 'scold'
          : skel.predicate.frame === 'copula' && skel.subtype === 'definition' ? 'teach'
          : 'assert',
      text: skel.surface,
      entities: entities,
      skeleton: skel,
    };
    if (skel.qtype === 'choice') { act.expects = 'choice'; act.options = skel.options; }
    else if (skel.qtype === 'wh') act.expects = 'free';
    else if (skel.qtype === 'yesno') act.expects = 'yesno';
    var learned = learnFrom(skel);
    if (learned) act.definition = learned;
    var edges = [];
    if (skel.roles.ARG0 && skel.roles.ARG1 &&
        skel.roles.ARG0.text && skel.roles.ARG1.text) {
      edges.push({ a: skel.roles.ARG0.text, b: skel.roles.ARG1.text,
                   relation: skel.predicate.frame });
    }
    act.edges = edges;
    return act;
  }

  return {
    analyze: analyze, analyzeOne: analyzeOne, generate: generate,
    canonical: canonical, repairQuestion: repairQuestion,
    learnFrom: learnFrom, registerFrame: registerFrame,
    learnWordClass: learnWordClass, toStateAct: toStateAct,
    LEXICON: LEXICON, NOUN_CLASS: NOUN_CLASS,
  };
});
