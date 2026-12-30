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
    var parser = null, lexicon = null;
    try { parser = require('./parser.js'); } catch (e) { /* optional */ }
    try { lexicon = require('./lexicon.js'); } catch (e) { /* optional */ }
    module.exports = factory(parser, lexicon);
  } else root.PicoSkeleton = factory(root.PicoParser || null, root.PicoLexicon || null);
})(typeof self !== 'undefined' ? self : this, function (Parser, Lexicon) {
  'use strict';

  /* ---------- frame / pattern table (shared by analyze & generate) ----------
     Data lives in lexicon.js: acts (closed set) > conjugation
     rules (forms generated per verb class) > ~200 predicate
     frames > noun classes + seed nouns. See SKELETON.md §10. */
  function F(surface, tense, polarity, polite, extra) {
    var f = { surface: surface, tense: tense || 'present',
              polarity: polarity || 'affirmative', polite: !!polite };
    if (extra) for (var k in extra) f[k] = extra[k];
    return f;
  }
  var LEXICON = Lexicon ? Lexicon.buildLexicon() : [];
  var NOUN_CLASS = Lexicon ? Lexicon.NOUN_CLASS : {};
  var ACTS = Lexicon ? Lexicon.ACTS : {};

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
  var NOUN_WORDS = Object.keys(NOUN_CLASS).sort(function (a, b) { return b.length - a.length; });
  var MASU_STEMS = {};
  LEXICON.forEach(function (e) {
    e.forms.forEach(function (f) {
      if (/ます$/.test(f.surface)) MASU_STEMS[f.surface.slice(0, -2)] = e.lemma;
    });
  });
  function casePhrases(prefix) {
    var out = [], buf = '', i = 0;
    var multi = ['から','まで','より'];
    while (i < prefix.length) {
      /* protect seed nouns containing particle-shaped kana
         (朝ごはん, 隣の人) from being split at は/の */
      var matchedNoun = null;
      for (var ni = 0; ni < NOUN_WORDS.length; ni++) {
        var w = NOUN_WORDS[ni];
        if (w.length >= 2 && prefix.slice(i, i + w.length) === w) { matchedNoun = w; break; }
      }
      if (matchedNoun) { buf += matchedNoun; i += matchedNoun.length; continue; }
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
          var candPrefix = core.slice(0, core.length - form.surface.length);
          var boundary = function (p) {
            return p === '' || 'はがをにでへとも'.indexOf(p.slice(-1)) >= 0;
          };
          if (!best || form.surface.length > best.form.surface.length ||
              (form.surface.length === best.form.surface.length &&
               boundary(candPrefix) && !boundary(best.prefix))) {
            best = { entry: entry, form: form, prefix: candPrefix };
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
    if (/か$/.test(core) && !/ですか$|ますか$|ませんか$|ましょうか$/.test(core)) core = core.slice(0, -1);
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

    /* closed-set speech acts recognised on the surface before
       predicate analysis (greeting/thanks/apology/ack/farewell/
       promise/scold/request/praise). Content-bearing acts
       (emotion/teach/invitation/offer) are set from the frame. */
    var ACT_PATTERNS = [
      ['farewell', /^(さようなら|またね|じゃあね|おやすみ(なさい)?|バイバイ|行ってきます|行ってらっしゃい|ただいま|おかえり)/],
      ['greeting', /^(こんにちは|こんばんは|おはよう(ございます)?|はじめまして|よろしく(お願いします)?|やあ|もしもし|久しぶり|いらっしゃいませ|いただきます|ごちそうさま|お大事に)/],
      ['thanks', /ありがとう|感謝(し|です)|どういたしまして|助かります/],
      ['apology', /ごめん|すみません|申し訳|悪かった/],
      /* ack/backchannel: NUCC evaluation showed repetition and
         prolongation variants dominate failures (うんうん, そうそう,
         へえー, あそう, ほんと...), so match them generatively */
      ['ack', /^((うん|そう|はい|ええ|ああ|へえ|ふーん|ふうん|うーん|あー|えー|おー|はー|ねー|そっか|そうか|なるほど|わかった|分かった|ほんと|ほんとに|本当|本当に|確かに|まじで|マジで|うそ|うっそ|あそう|あほんと|あっそう|あーそう|うんそう|そうだ|そうな|あそうな|ねえ|ね|え|あ|ん|まあ|はーい|そうだね|そうですね|そうだよね|そうだねー|そうだよねー|そっかー|でしょう|いいえ|いえ|もちろん|そうでしょう|そうかもしれません)+ー*)$/],
      ['promise', /約束(する|した|だ|です)?(よ|ね)?$|必ず.+する(よ|ね)?$/],
      ['scold', /だめ|ダメ|いけません|こら|やめなさい|静かにしなさい/],
      ['request', /お願い(します)?$|ちょうだい$|静かにして/],
      ['praise', /えらい|よくでき|さすが|がんばったね|上手だね|すごいね|すごい！|すごい!|頑張ってください|がんばってください/]
    ];
    for (var ai = 0; ai < ACT_PATTERNS.length; ai++) {
      if (ACT_PATTERNS[ai][1].test(body)) {
        skel.act = ACT_PATTERNS[ai][0];
        skel.predicate = { lemma: body, frame: ACT_PATTERNS[ai][0] };
        skel.confidence = 0.9;
        return skel;
      }
    }

    /* subordinate clause: Xので/から/けど Y -> main clause Y,
       X kept as reason/contrast modifier */
    var sub = core.match(/^(.+?)(ので|から|けど|けれど|けれども)(.+)$/);
    if (sub && findPredicate(sub[3])) {
      var main = analyzeOne(sub[3] + (isQ ? '？' : ''), opts);
      main.modifiers[sub[2] === 'けど' || sub[2].indexOf('けれど') === 0 ? 'contrast' : 'reason'] =
        ref(sub[1], null);
      main.surface = rawText;
      return main;
    }

    /* epistemic / opinion suffixes wrap the inner proposition:
       〜かもしれない possibility, 〜だろう probability,
       〜と思う opinion. Strip only if the inside still parses. */
    var SUFFIX_MOD = [
      [/(かもしれない|かも)$/, 'possibility'],
      [/(だろう|でしょう)$/, 'probability'],
      [/(と思う|と思います|と思っている|と思ってる)$/, 'opinion']
    ];
    for (var si = 0; si < SUFFIX_MOD.length; si++) {
      var sm = core.match(SUFFIX_MOD[si][0]);
      if (sm) {
        var inner = core.slice(0, core.length - sm[1].length);
        if (findPredicate(inner)) {
          var wrapped = analyzeOne(inner + (isQ ? '？' : ''), opts);
          wrapped.modality = SUFFIX_MOD[si][1];
          wrapped.surface = rawText;
          return wrapped;
        }
      }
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
        if (skel.subtype === 'definition' && !isQ) skel.act = 'teach';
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
    var ADVERBS = ['もう','まだ','すぐ','ちょっと','とても','すごく','たくさん','少し',
                   'いつも','よく','たまに','絶対','必ず','一緒に','早く','ゆっくり'];
    phrases.forEach(function (ph) {
      var t = ph.text.replace(/^(ところで|それで|じゃあ|あのね)/, '');
      if (!t) return;
      if (ADVERBS.indexOf(t) >= 0 && !ph.particle) { skel.modifiers.manner = ref(t, null); return; }
      if (t === '一緒' && ph.particle === 'に') { skel.modifiers.comitative = ref(t, 'に'); return; }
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
          if (entry.roles.ARG1 === 'が') {
            if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'が');
          } else if (!skel.roles.ARG0) skel.roles.ARG0 = ref(t, 'が');
          else if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'が');
          break;
        case 'を':
          if (!skel.roles.ARG1) skel.roles.ARG1 = ref(t, 'を');
          break;
        case 'に':
          if (MASU_STEMS[t]) skel.modifiers.purpose = ref(t, 'に');
          else if (NOUN_CLASS[t] === 'time') skel.modifiers.time = ref(t, 'に');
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
          else if (cls === 'instrument' || cls === 'thing' || cls === 'body' || cls === 'food')
            skel.modifiers.instrument = ref(t, 'で');
          else if (cls === 'cause' || cls === 'weather' || cls === 'emotion')
            skel.modifiers.cause = ref(t, 'で');
          else if (cls === 'place' || cls === 'event' || cls === 'school')
            skel.modifiers.place = ref(t, 'で');
          else if (cls === 'person' || cls === 'family')
            skel.modifiers.comitative = ref(t, 'で');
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
    if (entry.frame === 'praise' && !isQ) skel.act = 'praise';
    if (entry.frame === 'emotion' && !isQ) skel.act = 'emotion';
    if (entry.frame === 'copula' && skel.subtype === 'definition' && !isQ) skel.act = 'teach';
    if (skel.modality === 'volitional' && skel.act === 'assert' &&
        (skel.polite || body.indexOf('一緒に') >= 0 || isQ)) skel.act = 'invitation';
    if (form.act) skel.act = form.act;
    if (/約束を守る/.test(body)) skel.act = 'promise';
    if (skel.modality === 'potentialOrPassive') {
      /* ichidan potential/passive share a surface: agent-に with
         a topic and no を reads passive, otherwise potential */
      skel.modality = (prefix.indexOf('に') >= 0 && prefix.indexOf('を') < 0 &&
                       (prefix.indexOf('は') >= 0 || prefix.indexOf('が') >= 0))
        ? 'passive' : 'potential';
    }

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
      return (!f.act || f.act === skel.act) &&
             f.tense === skel.tense && f.polarity === skel.polarity &&
             ((f.modality || null) === (skel.modality || null) ||
              (f.modality === 'potentialOrPassive' &&
               (skel.modality === 'potential' || skel.modality === 'passive'))) &&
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
    if (skel.modifiers.reason) parts.push(skel.modifiers.reason.text + 'ので');
    if (skel.modifiers.contrast) parts.push(skel.modifiers.contrast.text + 'けど');
    if (skel.modifiers.time) parts.push(skel.modifiers.time.text + 'は');
    ['ARG0', 'ARG2', 'ARG1'].forEach(function (r) {
      var v = skel.roles[r];
      if (!v || v.zero) return;
      var particle = v.case || entry.roles[r];
      if (particle == null) particle = '';
      /* wh ARG1 of copula generated as 何ですか form below */
      parts.push(v.text + particle);
    });
    ['place','instrument','cause','comitative','source','purpose','manner'].forEach(function (m) {
      var v = skel.modifiers[m];
      if (v && !v.zero) parts.push(v.text + (v.case || (m === 'manner' ? '' : 'で')));
    });
    if (skel.modifiers.goal && !(skel.roles.ARG2 &&
        skel.roles.ARG2.text === skel.modifiers.goal.text))
      parts.push(skel.modifiers.goal.text + (skel.modifiers.goal.case || 'へ'));
    /* goal already emitted as ARG2 for go/come; avoid duplication */
    var suffix = { possibility: 'かもしれない', probability: 'だろう', opinion: 'と思う' }[skel.modality];
    var formSkel = suffix ? Object.assign({}, skel, { modality: null }) : skel;
    var sentence = parts.join('') + formFor(entry, formSkel, style) + (suffix || '');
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
      type: skel.act === 'assert' &&
            skel.predicate.frame === 'copula' && skel.subtype === 'definition'
          ? 'teach' : skel.act,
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
    LEXICON: LEXICON, NOUN_CLASS: NOUN_CLASS, ACTS: ACTS,
  };
});
