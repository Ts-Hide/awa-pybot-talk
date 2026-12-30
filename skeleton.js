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

  var TIME_WORDS = ['今日','明日','昨日','今朝','今晩','今','朝','夜','来月','先月','先週','来週','週末','さっき','あとで','毎朝','毎晩','毎日','毎週'];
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
                     'なあ','よねえ','ねえ','ね','よ','な','わ','ぞ','ぜ','さ','もん','の'];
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

  /* suffix index over all generated forms: same longest-match /
     boundary tie-breaking as a linear scan, but O(len) lookups */
  var FORM_INDEX = {}, MAX_FORM_LEN = 0;
  LEXICON.forEach(function (entry) {
    entry.forms.forEach(function (form) {
      (FORM_INDEX[form.surface] = FORM_INDEX[form.surface] || [])
        .push({ entry: entry, form: form });
      if (form.surface.length > MAX_FORM_LEN) MAX_FORM_LEN = form.surface.length;
    });
  });
  function findPredicate(core) {
    var boundary = function (p) {
      return p === '' || 'はがをにでへとも'.indexOf(p.slice(-1)) >= 0;
    };
    for (var len = Math.min(core.length, MAX_FORM_LEN); len >= 1; len--) {
      var cands = FORM_INDEX[core.slice(-len)];
      if (!cands) continue;
      var prefix = core.slice(0, core.length - len);
      /* masu-stem must not eat the tail of an unknown word:
         ひでき is a name, not ひ + でき (stem of できる).
         A stem match whose preceding segment (after the last
         particle) is a single kana is a word-internal split. */
      if (cands[0].form.aspect === 'stem' && prefix) {
        var seg = prefix.split(/[はがをにでへとも]/).pop();
        if (seg.length === 1 && /[ぁ-んァ-ヶ]/.test(seg) && !NOUN_CLASS[seg])
          continue;
      }
      var chosen = cands.filter(function (c) {
        return c.entry.lemma === core.slice(-len);
      })[0] || cands[0];
      if (!boundary(prefix)) {
        for (var i = 0; i < cands.length; i++) {
          /* same surface => same prefix; boundary is prefix-only,
             so first candidate stands (lexicon order) */
          chosen = cands[i]; break;
        }
      }
      return { entry: chosen.entry, form: chosen.form, prefix: prefix };
    }
    return null;
  }

  /* Teach vs assert (CORPUS_EVAL priority 1): a copula sentence is
     a definition-teaching only when the topic is an unknown word
     being defined. Known-class topics, demonstratives, pronouns,
     time words and possessive/specific topics are assertions
     （ここは駅です, 今日は月曜日です, 猫は動物だ). Explicit
     definition markers （って/とは/というのは) are handled apart. */
  var DEMONSTRATIVES = ['これ','それ','あれ','ここ','そこ','あそこ','こちら','そちら',
    'あちら','この','その','あの','私','ぼく','僕','あなた','きみ','君','彼','彼女',
    'みんな','自分','今日','明日','昨日','今','朝','夜','昼'];
  /* 疑問詞が補部にある文は定義教示ではなく質問
     （「モチって何」「Xとは何ですか」を facts に学習しない）。
     か／？が無くても疑問詞補部だけで質問として扱う。 */
  var WH_WORDS = ['何', 'なに', '誰', 'だれ', 'どこ', 'いつ', 'なぜ',
                  'どうして', 'どう', 'いくつ'];
  function isWhComplement(complement) {
    if (!complement) return false;
    var c = String(complement)
      .replace(/(です|だ|である|ですか|だか|だっけ|でしたか)[？?]?$/, '');
    return WH_WORDS.indexOf(c) >= 0;
  }
  /* 教示誤学習の境界: 定義として facts に入れてよいのは、
     短い名詞句の語と、名詞句らしい補部だけ。節全体を語として
     飲み込んだ形（実コーパスで語長が数十文字になる）や、
     比喩・評価だけの補部（人生って旅みたいなもの／仕事って大変）は
     主張として受け止め、定義としては学習しない。 */
  function plausibleDefinition(word, complement) {
    var w = String(word || '').trim()
      .replace(/^(あの|えっと|あ|ねえ)[、\s]*/, '');
    var c = String(complement || '').trim()
      .replace(/^[…\s]+/, '').replace(/[。…]+$/, '');
    if (!w || !c || w.length > 16 || c.length > 80) return false;
    if (/[、。！？!?…\s]/.test(w)) return false;
    if (DEMONSTRATIVES.indexOf(w) >= 0) return false;
    if (/^(私|ぼく|僕|あなた|彼|彼女|今日|明日|昨日|今朝|今夜|これ|それ|あれ|ここ|そこ|あそこ)$/.test(w))
      return false;
    /* 語の中に格助詞＋述語らしい続きがある形は節の飲み込み */
    if (w.length >= 5 && /[はがをにへでと][一-龠ァ-ヶぁ-ん]{2,}/.test(w) &&
        !/^[ぁ-ん]+$/.test(w)) return false;
    if (/(した|している|していた|ます|ました|ません|です|だった|でしょう|かな|かも|けど|けれど|ので|から|のに|ながら)$/.test(w))
      return false;
    if (isWhComplement(c)) return false;
    if (/(みたい|よう|そう)(なもの|なこと|だ|です)?$/.test(c)) return false;
    if (/^(大事|大変|暑い|寒い|高い|低い|面白い|楽しい|うれしい|悲しい|好き|嫌い|忙しい|難しい|簡単)$/.test(c))
      return false;
    if (!/(こと|もの|やつ)$/.test(c) &&
        /(ます|ました|ません|している|していた|した|する|できる|ある|いる|たい|ない)$/.test(c))
      return false;
    return true;
  }
  function isDefinitionTopic(topic, complement) {
    if (!topic || !complement) return false;
    if (!plausibleDefinition(topic, complement)) return false;
    if (isWhComplement(complement)) return false;
    if (NOUN_CLASS[topic]) return false;
    if (DEMONSTRATIVES.indexOf(topic) >= 0) return false;
    if (topic.indexOf('の') >= 0) return false; /* specific/possessive */
    if (/(こと|もの|ため|時|場合|分|方)$/.test(topic)) return false;
    if (/(そう|よう|みたい)$/.test(complement)) return false; /* appearance */
    if (/^(私|ぼく|僕|あなた|彼|彼女)/.test(topic)) return false;
    /* still too broad on corpora (teach 6-9%): require a katakana
       (loanword/unknown-name) topic or a generic/descriptive
       complement; plain XはYだ with kanji topic is an assertion */
    if (/^[ァ-ヶー]+$/.test(topic)) return true;
    if (/(こと|もの|仲間|一種|種類)$/.test(complement)) return true;
    if (complement.length >= 6 && /[をにが]/.test(complement)) return true;
    return false;
  }

  /* Colloquial / dialect normalization (CORPUS_EVAL NUCC priority 3):
    寄せるのは文末・活用の口語形だけ。意味を変える置換はしない。
     Applied to the analysis core only; surface is preserved. */
  function normalizeColloquial(s) {
    var out = s;
    out = out.replace(/気をつけ/g, '気を付け');
    out = out.replace(/まーす$/, 'ます').replace(/でーす$/, 'です')
             .replace(/だいじょぶ/g, '大丈夫')
             .replace(/なんや$/, 'なんだ');
    out = out.replace(/ほんま/g, '本当').replace(/めっちゃ/g, 'とても');
    out = out.replace(/しとる$|しよる$/, 'している')
             .replace(/知っとる$/, '知っている')
             .replace(/わかっとる$|分かっとる$/, '分かっている');
    if (!/^(ちゃう)+$/.test(out)) {
      out = out.replace(/ちゃった$/, 'てしまった').replace(/ちゃう$/, 'てしまう')
               .replace(/じゃった$/, 'でしまった').replace(/じゃう$/, 'でしまう');
    }
    out = out.replace(/([ぁ-んァ-ヶ])ー+い$/, '$1い'); /* すごーい */
    out = out.replace(/やろ$/, 'だろう').replace(/じゃろ$/, 'だろう');
    out = out.replace(/だべ$|だっぺ$/, 'だ');
    out = out.replace(/せやな$/, 'そうだね').replace(/せや$/, 'そうだ');
    out = out.replace(/あかん$/, 'だめ');
    /* sentence-final dialect particles: strip if the remainder
       still parses, else fall back to copula だ */
    var finals = ['やねん','じゃんか','じゃん','やんか','やん','ねん','っす','ばい'];
    for (var i = 0; i < finals.length; i++) {
      var f = finals[i];
      if (out.length > f.length && out.slice(-f.length) === f) {
        var rest = out.slice(0, -f.length);
        out = findPredicate(rest) ? rest : rest + 'だ';
        break;
      }
    }
    /* Kansai copula や: そうや / XはYや -> だ (guarded: 部屋 etc.) */
    if (/^(そう|これ|それ|あれ)や$/.test(out)) out = out.slice(0, -1) + 'だ';
    else if (/は.+や$/.test(out) && !findPredicate(out)) out = out.slice(0, -1) + 'だ';
    /* explanatory のです/んだ: strip if inside parses （ないのです) */
    var expl = out.match(/^(.+?)(のです|んです|のだ|んだ)$/);
    if (expl && !/^(何|なに|誰|どこ|いつ)/.test(expl[1]) && findPredicate(expl[1])) {
      out = expl[1];
    }
    /* appearance/inference そうです/ようです/みたいです/らしい:
       strip to inner proposition, modality set by caller via marker */
    return out;
  }

  function analyzeOne(rawText, opts) {
    opts = opts || {};
    var text = String(rawText || '').replace(/[\s　、,]+/g, '');
    var isQ = /[?？]$/.test(text) || /(か|かな|かしら)[?？]?$/.test(text);
    /* confirmative endings are assertions, not questions, even
       with ？ (JDD assert->question errors): 〜でしょうね,
       〜じゃないですか, 〜ですよね. Wh-words keep it a question. */
    if (/(でしょう|だろう)(ね|よ)?[?？]?$/.test(text) ||
        /(じゃないですか|ではないですか|ですよね|だよね)[?？]?$/.test(text)) {
      if (!/(何|なに|誰|だれ|どこ|いつ|なぜ|どうして|どう|いくつ)/.test(text)) isQ = false;
    }
    var body = text.replace(/[。．.!！?？…]+$/, '');
    var stripped = /どうぞ$/.test(body) ? { core: body, particle: null } : stripFinal(body);
    var core = normalizeColloquial(stripped.core);
    body = core + (stripped.particle || '');
    /* appearance/inference suffix: 〜そうです/ようです/みたいです/
       らしい wraps the inner proposition (not a copula definition) */
    var appearance = null;
    var appM = core.match(/^(.+?)(そうです|そうだ|ようです|ようだ|みたいです|みたいだ|らしいです|らしい|そう)$/);
    if (appM && appM[1].length >= 2) {
      var innerApp = appM[1];
      if (MASU_STEMS[innerApp]) innerApp = MASU_STEMS[innerApp];
      else {
        /* masu-stem at end of a longer clause: たくさんでき+そう */
        for (var ml = Math.min(6, innerApp.length); ml >= 2; ml--) {
          var suf = innerApp.slice(-ml);
          if (MASU_STEMS[suf]) {
            innerApp = innerApp.slice(0, -ml) + MASU_STEMS[suf];
            break;
          }
        }
        if (!findPredicate(innerApp) && findPredicate(innerApp + 'い')) innerApp = innerApp + 'い';
      }
      if (findPredicate(innerApp)) { core = innerApp; appearance = 'appearance'; }
    }
    /* leading ack prefix: はい、頑張ります / そうですね、〜 */
    var ackPrefix = core.match(/^(はい|ええ|うん|そうですね|そうだね)(.+)$/);
    if (ackPrefix && ackPrefix[2].length >= 2 && findPredicate(ackPrefix[2])) {
      core = ackPrefix[2]; body = core + (stripped.particle || '');
    }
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

    /* invitation vs question (JDD invitation->question errors):
       いかがですか/どうでしょう propose; どうですか asks state */
    if (/^(いかがですか|いかがでしょう|いかがでしょうか|どうでしょう|どうでしょうか)$/.test(body) || /どうでしょう$/.test(body) && body.length <= 8) {
      skel.act = 'invitation';
      skel.predicate = { lemma: body, frame: 'invitation' };
      skel.confidence = 0.85;
      return skel;
    }
    if (/どうぞ$/.test(body)) {
      skel.act = 'offer';
      skel.predicate = { lemma: body, frame: 'offer' };
      skel.confidence = 0.85;
      return skel;
    }
    if (/^(ちょっと|少し|少々)?待って$/.test(body)) {
      skel.act = 'request';
      skel.predicate = { lemma: '待つ', frame: 'wait' };
      skel.confidence = 0.85;
      return skel;
    }

    if (/^(ちゃう)+$/.test(body)) {
      skel.act = 'assert';
      skel.predicate = { lemma: '違う', frame: 'differ' };
      skel.confidence = 0.8;
      return skel;
    }
    if (/^(大丈夫)+$/.test(body)) {
      skel.act = 'assert';
      skel.predicate = { lemma: '大丈夫', frame: 'state' };
      skel.confidence = 0.85;
      return skel;
    }
    if (/^そうだ(った)?っけ$/.test(body)) {
      skel.act = 'ack';
      skel.predicate = { lemma: body, frame: 'ack' };
      skel.confidence = 0.85;
      return skel;
    }

    /* closed-set speech acts recognised on the surface before
       predicate analysis (greeting/thanks/apology/ack/farewell/
       promise/scold/request/praise). Content-bearing acts
       (emotion/teach/invitation/offer) are set from the frame. */
    var ACT_PATTERNS = [
      ['farewell', /^(さようなら|またね|じゃあね|おやすみ(なさい)?|バイバイ|行ってきます|行ってらっしゃい|ただいま|おかえり)/],
      /* 別れの言い回し拡充（PERSONA 課題7）: では、また明日 /
         また明日ね、続き話そう / また明日、続きをお話ししましょう。
         「また今度誘って」等の依頼は含めない（続き・話そう系のみ）。 */
      ['farewell', /^(では|じゃあ|それでは)(また(明日|あとで|今度|来週)?(ね|な|よ)?|失礼します|おやすみ(なさい)?|さようなら)/],
      ['farewell', /^また(明日|あとで|今度|来週)(ね|な|よ)?(続き.*|話そう.*|お話し.*)?$/],
      ['farewell', /^(今日は)?(このへんで|ここまでで|そろそろ)(失礼します|おしまい(にします)?|終わりにします|帰ります|寝ます)/],
      ['farewell', /^お疲れ(様|さま)でした$/],
      ['greeting', /^(こんにちは|こんばんは|おはよう(ございます)?|はじめまして|よろしく(お願いします)?|やあ|もしもし|久しぶり|いらっしゃいませ|いっただきます|いただきます|ごちそうさま|お大事に|お気になさらず)/],
      ['thanks', /ありがとう|感謝(し|です)|どういたしまして|助かります/],
      ['apology', /ごめん|すみません|申し訳|悪かった/],
      /* ack/backchannel: NUCC evaluation showed repetition and
         prolongation variants dominate failures (うんうん, そうそう,
         へえー, あそう, ほんと...), so match them generatively */
      ['ack', /^((うん|ううん|そう|はい|ええ|ああ|へえ|ふーん|ふうん|ふん|うーん|あー|えー|おー|はー|はあ|ねー|そっか|そうか|なるほど|わかった|分かった|ほんと|ほんとに|本当|本当に|確かに|まじで|マジで|うそ|うっそ|あそう|あほんと|あっそう|あーそう|うんそう|ねえ|ね|え|えっ|あっ|おっ|わあ|あ|ん|まあ|いや|はーい|でしょう|いいえ|いえ|もちろん|そうかもしれません)+ー*)(な|なん|なの|なんだ|です|だ)?(よねえ|よね|よ|ね|なあ|え)?ー*$/],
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

    /* conditional clause: 晴れたら/雨なら/時間があれば Y ->
       main clause Y, condition kept as modifier (not swallowed
       into ARG1: 晴れたら洗濯物を外に干したい). */
    var cond = core.match(/^(.{1,16}?(?:たら|れば|なら))(.+)$/);
    if (cond && !/^(何|なに|誰|どこ|いつ)/.test(cond[1]) &&
        !/^(いけない|ならない|だめ|ダメ)/.test(cond[2]) &&
        findPredicate(cond[2])) {
      var cmain = analyzeOne(cond[2] + (isQ ? '？' : ''), opts);
      if (cmain.predicate && cmain.predicate.frame !== 'unknown') {
        cmain.modifiers.condition = ref(cond[1], null);
        cmain.surface = rawText;
        return cmain;
      }
    }

    /* subordinate clause: Xので/から/けど Y -> main clause Y,
       X kept as reason/contrast modifier */
    var sub = core.match(/^(.+?)(ので|から|けど|けれど|けれども)(.+)$/);
    if (sub && findPredicate(sub[3]) &&
        (sub[2] !== 'から' || findPredicate(sub[1]))) {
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

    /* wh-question copula: Xって何？ / Xは何ですか。
       か／？が無くても（モチって何）疑問詞補部は質問であり、
       定義教示ではない。 */
    var whCop = core.match(/^(.+?)(って|とは|は|が)(何|なに|誰|だれ|どこ|いつ)(です|だ|だっけ|でしたか|ですか)?$/);
    if (whCop) {
      skel.act = 'question';
      skel.qtype = 'wh'; skel.focus = 'ARG1';
      skel.predicate = { lemma: 'だ', frame: 'copula' };
      skel.roles.ARG0 = ref(whCop[1], 'は');
      skel.roles.ARG1 = { text: whCop[3], wh: WH[whCop[3]], id: 'wh', case: null, zero: false };
      skel.polite = true;
      skel.confidence = 0.92;
      return skel;
    }

    /* explicit definition: XってYだ / XとはYだ / XというのはYだ.
       とは・というのは are definition markers regardless of topic;
       casual って teaches only for unknown topics. */
    var defM = core.match(/^(.+?)(というのは|とは|って)(.+)$/);
    var wholePred = defM ? findPredicate(core) : null;
    if (defM && !isQ && !isWhComplement(defM[3]) &&
        (!wholePred || wholePred.entry.frame === 'copula')) {
      var comp = defM[3].replace(/(だ|です|である)$/, '');
      var compPred = findPredicate(defM[3]);
      var defWord = defM[1].replace(/^(あの|えっと|あ|ねえ)/, '');
      var explicit = defM[2] !== 'って';
      /* 節全体を語として飲み込んだ形は定義にしない。明示マーカーで
         語の直前だけが名詞句として切り出せる場合のみ救済する。 */
      if (explicit && !plausibleDefinition(defWord, comp)) {
        var tail = defWord.split(/[、。]/).pop()
          .split(/[はがをにへでと]/).pop();
        if (tail && tail !== defWord && plausibleDefinition(tail, comp))
          defWord = tail;
      }
      if (comp && plausibleDefinition(defWord, comp) &&
          (!compPred || compPred.entry.frame === 'copula')) {
        skel.predicate = { lemma: 'だ', frame: 'copula', surface: 'だ' };
        skel.patternId = 'copula:だ';
        skel.roles.ARG0 = ref(defWord, 'は');
        skel.roles.ARG1 = ref(comp, null);
        skel.subtype = /名前$/.test(defWord) ? 'name'
          : (skel.roles.ARG0.id === 'speaker' || skel.roles.ARG0.id === 'addressee')
            ? 'identity'
            : (explicit || isDefinitionTopic(defWord, comp)) ? 'definition' : 'classification';
        skel.confidence = 0.85;
        if (skel.subtype === 'definition') skel.act = 'teach';
        return skel;
      }
    }

    /* name introduction tail: 私はひでき、よろしく（お願いします）
       — the greeting tail is not part of the name */
    if (/^(私|ぼく|僕|わたし)(の名前)?は/.test(core))
      core = core.replace(/(よろしく(お願いします)?|覚えてね?)$/, '');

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
            ? 'identity'
            : isDefinitionTopic(zc[1], zc[2]) ? 'definition' : 'classification';
        skel.confidence = 0.75;
        if (isWhComplement(zc[2])) {
          skel.act = 'question'; skel.qtype = 'wh'; skel.focus = 'ARG1';
          skel.roles.ARG1.wh = WH[zc[2].replace(/(だっけ|ですか|でしたか|だ)$/, '')];
          skel.roles.ARG1.id = 'wh';
        } else if (skel.subtype === 'definition' && !isQ) skel.act = 'teach';
        else if (isQ) skel.qtype = 'yesno';
        return skel;
      }
    }
    if (!pred) {
      /* Fragment cards (NUCC priority 1): connective endings,
         noun phrases, fillers, demonstratives, wh-fragments and
         short utterances are normal conversational units.
         Only longer unparseable material stays needsRepair. */
      if (/^(何|なに|なんで|なぜ|どうして|どう|誰|だれ|どこ|いつ)/.test(core) &&
          /(だろう|でしょう|なんだろう|なんでしょう)(ねえ|ね|よ)?$/.test(core)) {
        skel.act = 'question'; skel.qtype = 'wh';
        skel.predicate = { lemma: core, frame: 'fragment' };
        skel.fragmentKind = 'wh';
        skel.confidence = 0.65;
        return skel;
      }
      if (/(かもしれません|かもしれない|かも)$/.test(core) && core.length > 4) {
        skel.act = 'assert'; skel.modality = 'possibility';
        skel.predicate = { lemma: core, frame: 'fragment' };
        skel.fragmentKind = 'possibility';
        skel.confidence = 0.5;
        return skel;
      }
      if (/(だろう|でしょう)$/.test(core) && core.length > 4) {
        /* 明日も雨でしょうか: 推量の疑問は主張として復唱しない */
        skel.act = isQ ? 'question' : 'assert';
        if (isQ) skel.qtype = 'yesno';
        skel.modality = 'probability';
        skel.predicate = { lemma: core, frame: 'fragment' };
        skel.fragmentKind = 'probability';
        skel.confidence = 0.5;
        return skel;
      }
      var fragKind = null;
      if (!core || /^[、。．.!！?？…]+$/.test(core)) fragKind = 'empty';
      else if (/^(何|なに|なんで|なぜ|どうして|どう|誰|だれ|どこ|いつ|いくつ)(が|を|に|で|は|も)?$/.test(core)) {
        skel.act = 'question'; skel.qtype = 'wh';
        skel.predicate = { lemma: core, frame: 'fragment' };
        skel.fragmentKind = 'wh';
        skel.confidence = 0.7;
        return skel;
      }
      else if (/^(あの|えっと|えーと|なんか|でも|だから|じゃあ|それで|やっぱり|たぶん|もう|全然|ちょっと|少し|たくさん|すごく|とても|これ|それ|あれ|ここ|そこ|あそこ|この|その|あの|先生|みんな)$/.test(body)) fragKind = 'filler';
      else if (/(て|で|から|けど|けれど|けれども|のに|たら|れば|なら|し|ながら|たり|ので|ても|でも|くて|のですが|ですが|ものの)$/.test(core)) fragKind = 'connective';
      else if (/(は|が|を|に|へ|と|も|の|まで|より)$/.test(core) && core.length <= 12 &&
               !/[はがをにでへとも]/.test(core.slice(0, -1))) fragKind = 'nounPhrase';
      else if (/ー$|…$/.test(core)) fragKind = 'trailing';
      else if (core.length <= 6) fragKind = 'short';
      if (fragKind) {
        skel.act = 'fragment';
        skel.predicate = { lemma: core, frame: 'fragment' };
        skel.fragmentKind = fragKind;
        skel.confidence = 0.45;
        return skel;
      }
      /* unknown predicate: low confidence, candidate for
         teaching/repair rather than a guess */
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
    } else if (entry.kind === 'copula') {
      /* bare complement is one word: do not split particle-shaped
         kana inside it （ひできです / かえでです, not ひ+で+き) */
      phrases = prefix ? [{ text: prefix, particle: null }] : [];
    } else phrases = casePhrases(prefix);
    var topic = null;
    var ADVERBS = ['もう','まだ','すぐ','ちょっと','とても','すごく','たくさん','少し',
                   'いつも','よく','たまに','絶対','必ず','一緒に','早く','ゆっくり'];
    phrases.forEach(function (ph) {
      var t = ph.text.replace(/^(ところで|それで|じゃあ|あのね|えっと|あの)/, '');
      if (!t) return;
      /* 部屋には本がある: には の は が次の句頭に残る形を落とす */
      if (ph.particle === 'が' && t.charAt(0) === 'は' && t.length > 1)
        t = t.slice(1);
      /* 句頭に飲み込まれた時間語・副詞を分離する:
         昨日京都で / 明日友達と / ゆっくりドアを / 毎朝公園を。
         生成語順は時間→主語→場所…、様態は述語直前へ戻る。 */
      for (var twi = 0; TIME_WORDS.indexOf(t) < 0 && twi < TIME_WORDS.length; twi++) {
        var tw2 = TIME_WORDS[twi];
        if (tw2.length >= 2 && t.indexOf(tw2) === 0 && t.length > tw2.length &&
            !skel.modifiers.time) {
          skel.modifiers.time = ref(tw2, null);
          t = t.slice(tw2.length);
          break;
        }
      }
      var advHead = t.match(/^(ゆっくり|早く|速く|静かに|丁寧に|上手に)(.+)$/);
      if (advHead && ph.particle && !skel.modifiers.manner) {
        skel.modifiers.manner = ref(advHead[1].replace(/に$/, ''), null);
        t = advHead[2];
      }
      if (ADVERBS.indexOf(t) >= 0 && !ph.particle) { skel.modifiers.manner = ref(t, null); return; }
      /* 副詞が目的語句の末尾に飲み込まれた形を分離する:
         資料まだ作ってない -> 資料 + まだ + 作っていない。
         生成語順も「資料をまだ作っていない」に戻る。 */
      var advTail = t.match(/^(.{2,}?)(まだ|もう)$/);
      if (advTail && !ph.particle && entry.kind !== 'copula') {
        skel.modifiers.manner = ref(advTail[2], null);
        t = advTail[1];
      }
      if (t === '一緒' && ph.particle === 'に') {
        /* 友達と一緒に: 共格は友達、一緒には様態。単独の
           一緒に は従来どおり comitative として保持する。 */
        if (skel.modifiers.comitative)
          skel.modifiers.manner = ref('一緒に', null);
        else skel.modifiers.comitative = ref(t, 'に');
        return;
      }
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
          if (['上手','下手','得意','苦手','静か','丁寧'].indexOf(t) >= 0)
            skel.modifiers.manner = ref(t, 'に');
          else if (MASU_STEMS[t]) skel.modifiers.purpose = ref(t, 'に');
          else if (NOUN_CLASS[t] === 'time' ||
                   /(誕生日|記念日|休日|祝日|の前|の後)$/.test(t))
            skel.modifiers.time = ref(t, 'に');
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
          /* 仕事のあと: あと の と は格助詞ではない */
          if (/のあ$/.test(t)) skel.modifiers.time = ref(t + 'と', null);
          else skel.modifiers.comitative = ref(t, 'と');
          break;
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
        case 'まで':
          skel.modifiers.goal = ref(t, 'まで'); break;
        case 'から':
          skel.modifiers.source = ref(t, 'から'); break;
        default: /* no particle: copula complement / bare object / adverb */
          if (entry.kind === 'copula' && !skel.roles.ARG1) skel.roles.ARG1 = ref(t, null);
          else if (!skel.roles.ARG1 && entry.roles.ARG1) skel.roles.ARG1 = ref(t, null);
          else if (!skel.roles.ARG0) skel.roles.ARG0 = ref(t, null);
          else skel.modifiers.manner = ref(t, null);
      }
    });

    /* 存在文の主題は場所ではなく存在物:
       本は机の上にある / 猫は庭にいる -> ARG1=本/猫, ARG2=場所。
       部屋には本がある の場所主題（ARG2既出・ARG1あり）は触らない。 */
    if (entry.frame === 'exist' && topic && skel.roles.ARG2 &&
        (!skel.roles.ARG1 || skel.roles.ARG1.zero) &&
        topic.text !== skel.roles.ARG2.text) {
      skel.roles.ARG1 = topic;
      if (skel.modifiers.place && skel.modifiers.place.text === topic.text)
        delete skel.modifiers.place;
    }

    /* 連体修飾の安全な部分集合: 「母が作った料理を食べました」
       「私が昨日買った本を読みました」。修飾節の主語を本節の
       ARG0 にせず、修飾節ごと ARG1 として保持して生成で戻す。
       節内の時間語も本節の time にしない。 */
    /* 入れ子・本節主語後置・主題後の連体修飾:
       「母が作った料理を妹が食べました」(本節ARG0=妹)
       「彼は友達が作ったケーキを食べた」(ARG1=友達が作ったケーキ)
       「母が作った料理が美味しい」(連体修飾つき主語) */
    /* 二重入れ子連体つき主語:
       「祖母が編んだ帽子をかぶった子供が公園で遊んだ」
       「母が作った料理を食べた弟が笑った」
       内側の目的語を本節ARG1にせず、修飾節ごとARG0として保持。 */
    var relDouble = prefix.match(
      /^(.+?が.+?を.+?(?:た|だ))([^はがをにでへとも]{1,10})(が|は)(.*)$/);
    var relDoubleDone = false;
    if (relDouble && entry.roles.ARG0 &&
        !/(昨日|今日|明日|先週|来週)$/.test(relDouble[2])) {
      var relDoubleHead = relDouble[1] + relDouble[2];
      skel.roles.ARG0 = ref(relDoubleHead, relDouble[3]);
      skel.roles.ARG0.relative = relDouble[1];
      if (skel.roles.ARG1 && relDoubleHead.indexOf(skel.roles.ARG1.text) >= 0)
        delete skel.roles.ARG1;
      if (skel.roles.ARG2 && relDoubleHead.indexOf(skel.roles.ARG2.text) >= 0)
        delete skel.roles.ARG2;
      relDoubleDone = true;
    }
    var relObj = relDoubleDone ? null : prefix.match(
      /^(?:([^はがをにでへとも]{1,8})は)?(.{1,8}?が(?:昨日|今日|先週|先月)?[^はがをにでへとも]{1,8}?(?:た|だ))([^はがをにでへとも]{1,10})を(?:([^はがをにでへとも]{1,8})(が|は))?$/);
    if (relObj) {
      skel.roles.ARG1 = ref(relObj[2] + relObj[3], 'を');
      skel.roles.ARG1.relative = relObj[2];
      if (relObj[4]) skel.roles.ARG0 = ref(relObj[4], relObj[5]);
      else if (relObj[1]) skel.roles.ARG0 = ref(relObj[1], 'は');
      else if (skel.roles.ARG0 &&
               relObj[2].indexOf(skel.roles.ARG0.text + 'が') === 0)
        delete skel.roles.ARG0;
      if (skel.modifiers.time &&
          relObj[2].indexOf(skel.modifiers.time.text) >= 0)
        delete skel.modifiers.time;
    } else {
      var relM = prefix.match(/^(.{1,8}?が(?:昨日|今日|先週|先月)?[^はがをにでへとも]{1,8}?た)([^はがをにでへとも]{1,10})を$/);
      if (relM && skel.roles.ARG1 && skel.roles.ARG1.text &&
          (skel.roles.ARG1.text === relM[2] ||
           skel.roles.ARG1.text.slice(-relM[2].length) === relM[2])) {
        skel.roles.ARG1 = ref(relM[1] + relM[2], 'を');
        skel.roles.ARG1.relative = relM[1];
        if (skel.roles.ARG0 && relM[1].indexOf(skel.roles.ARG0.text + 'が') === 0)
          delete skel.roles.ARG0;
        if (skel.modifiers.time &&
            relM[1].indexOf(skel.modifiers.time.text) >= 0)
          delete skel.modifiers.time;
      }
      /* 連体修飾つき主語: 修飾節主語を本節ARG0にしない */
      var relSubj = prefix.match(
        /^(.{1,8}?が[^はがをにでへとも]{1,8}?(?:た|だ))([^はがをにでへとも]{1,10})(が|は)$/);
      if (relSubj && entry.roles.ARG0) {
        var relHead = relSubj[1] + relSubj[2];
        if (!skel.roles.ARG0 || skel.roles.ARG0.text !== relHead) {
          skel.roles.ARG0 = ref(relHead, relSubj[3]);
          skel.roles.ARG0.relative = relSubj[1];
          if (skel.roles.ARG1 && skel.roles.ARG1.text &&
              relHead.slice(-skel.roles.ARG1.text.length) ===
                skel.roles.ARG1.text)
            delete skel.roles.ARG1;
        }
      }
    }
    /* 並列主語: 「彼と彼女が公園で遊んだ」「母と妹が料理を作った」
       人・動物同士の XとYが/は は共格+単独主語ではなく並列ARG0。
       「友達と映画を見た」(Yが目的語) は共格のまま。 */
    var parSubj = prefix.match(
      /^([^はがをにでへとも]{1,6})と([^はがをにでへとも]{1,6})(が|は)/);
    if (parSubj && skel.modifiers.comitative &&
        skel.modifiers.comitative.text === parSubj[1]) {
      var personLike = function (t) {
        return ['person', 'family', 'animal'].indexOf(NOUN_CLASS[t]) >= 0 ||
          /^(私|僕|ぼく|あなた|彼|彼女|先生|友達|母|父|兄|姉|弟|妹|子供|みんな|犬|猫)$/.test(t);
      };
      if (personLike(parSubj[1]) && personLike(parSubj[2])) {
        skel.roles.ARG0 = ref(parSubj[1] + 'と' + parSubj[2], parSubj[3]);
        skel.roles.ARG0.coordinated = [parSubj[1], parSubj[2]];
        delete skel.modifiers.comitative;
      }
    }
    /* 並列の安全な部分集合: 「本とノートを買いました」は共格
       ではなく並列目的語。人・動物の「友達と映画を」は共格のまま。 */
    if (skel.modifiers.comitative && skel.roles.ARG1 &&
        skel.roles.ARG1.case === 'を') {
      var coord = skel.modifiers.comitative.text;
      var coordCls = NOUN_CLASS[coord];
      if (coordCls !== 'person' && coordCls !== 'family' &&
          coordCls !== 'animal' &&
          !/^(私|僕|ぼく|あなた|先生|友達|母|父|子供|みんな)$/.test(coord)) {
        skel.roles.ARG1 = ref(coord + 'と' + skel.roles.ARG1.text, 'を');
        skel.roles.ARG1.coordinated = [coord,
          skel.roles.ARG1.text.split('と').pop()];
        delete skel.modifiers.comitative;
      }
    }
    /* copula subtype: name / identity / definition (teach only
       for unknown topics) / classification (assertion) */
    if (entry.frame === 'copula' && skel.roles.ARG0 && skel.roles.ARG1) {
      if (/名前$/.test(skel.roles.ARG0.text)) skel.subtype = 'name';
      else if (skel.roles.ARG0.id === 'speaker' || skel.roles.ARG0.id === 'addressee')
        skel.subtype = 'identity';
      else if (isDefinitionTopic(skel.roles.ARG0.text, skel.roles.ARG1.text))
        skel.subtype = 'definition';
      else skel.subtype = 'classification';
    }
    if (appearance) skel.modality = appearance;
    /* connective te-form / masu-stem alone is a fragment card */
    if ((skel.aspect === 'connective' || skel.aspect === 'stem') && !isQ) {
      skel.act = 'fragment';
      skel.fragmentKind = skel.aspect;
      skel.confidence = Math.min(skel.confidence, 0.6);
    }
    if (entry.frame === 'praise' && !isQ &&
        skel.modality !== 'passive' && skel.modality !== 'causative' &&
        skel.modality !== 'potentialOrPassive')
      skel.act = 'praise';
    if (entry.frame === 'emotion' && !isQ) skel.act = 'emotion';
    if (entry.frame === 'copula' && skel.subtype === 'definition' && !isQ) skel.act = 'teach';
    if (skel.modality === 'volitional' && skel.act === 'assert' &&
        (skel.polite || body.indexOf('一緒に') >= 0 || isQ)) skel.act = 'invitation';
    if (form.act) skel.act = form.act;
    if (/約束を守る/.test(body)) skel.act = 'promise';
    /* 誘い・約束の表層形（ISSUES 課題10）:
       「今度お茶でもどうですか」は状態質問ではなく誘い、
       「明日写真を見せてあげるね」は主張ではなく約束。 */
    if (/(でも|一緒に|今度.*)どうですか$/.test(body) ||
        /いかがでしょうか$/.test(body))
      skel.act = 'invitation';
    if (/てあげる(ね|よ)$/.test(body) && !isQ) skel.act = 'promise';
    if (skel.modality === 'potentialOrPassive') {
      /* ichidan potential/passive share a surface: agent-に with
         a topic and no を reads passive, otherwise potential */
      skel.modality = (prefix.indexOf('に') >= 0 && prefix.indexOf('を') < 0 &&
                       (prefix.indexOf('は') >= 0 || prefix.indexOf('が') >= 0 ||
                        /* 先生に褒められました: 他動詞で目的語が無く
                           に相手だけある形は受身（可能ではない） */
                        (entry.roles.ARG1 === 'を' && skel.roles.ARG2 &&
                         (!skel.roles.ARG1 || !skel.roles.ARG1.text))))
        ? 'passive' : 'potential';
    }

    /* wh focus inside roles */
    ['ARG0','ARG1','ARG2'].forEach(function (r) {
      var v = skel.roles[r];
      if (!v || !v.text) return;
      /* 何だっけ / 何ですか のように疑問詞＋文末が補部に残る形も
         質問として読む（主張として復唱しない）。 */
      var whText = v.text.replace(/(だっけ|ですか|でしたか|だか|か)[？?]?$/, '');
      if (WH[whText]) {
        v.wh = WH[whText]; v.id = 'wh';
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

  /* Multi-clause segmentation (NUCC priority 2): split a sentence
     at 、 when the accumulated segment is a complete clause
     (connective ending or own predicate) and more follows.
     Topic/adverb segments （私は、明日、) merge into the next
     clause instead of becoming fragments. Quoted text is not
     split (bracket depth is parser.js territory). */
  function splitClauses(sentence) {
    var s = String(sentence || '');
    if (s.indexOf('、') < 0 || /[「『（(]/.test(s)) return [s];
    var segs = s.split('、').filter(function (x) { return x.trim(); });
    if (segs.length < 2) return [s];
    var clauses = [], buf = '';
    segs.forEach(function (seg, i) {
      buf = buf ? buf + seg : seg;
      var last = i === segs.length - 1;
      if (last) { clauses.push(buf); return; }
      var clean = buf.replace(/[。．.!！?？…]+$/, '');
      var connective = /(て|で|し|たり|ながら|けど|けれど|けれども|から|ので|のに|たら|なら|ば|ても|くて)$/.test(clean);
      var ackSeg = /^(はい|ええ|うん|そうですね|そうだね|ありがとうございます|すみません)$/.test(clean);
      var ownPred = false;
      if (!connective && !ackSeg && clean.length >= 4 &&
          !/(は|が|を|に|へ|と|も|の)$/.test(clean)) {
        var p = findPredicate(normalizeColloquial(clean.replace(/(ね|よ|よね)$/, '')));
        ownPred = !!(p && p.form.aspect !== 'stem');
      }
      if (connective || ackSeg || ownPred) { clauses.push(buf); buf = ''; }
    });
    return clauses.length ? clauses : [s];
  }

  /* 骨格の取り違え兆候（PERSONA 課題5）。確信度が高くても
     スロットが壊れている形は、復唱（echo）すると表面が崩れる。
     兆候があれば確信度を下げ echoUnsafe を立て、受け止めに落とす
     判断材料にする。意味の推測はしない。 */
  function parseWarnings(skel) {
    var w = [];
    if (!skel || !skel.predicate) return w;
    var surface = String(skel.surface || '').replace(/[\s　、,]/g, '');
    var roles = skel.roles || {};
    Object.keys(roles).forEach(function (k) {
      var r = roles[k];
      if (!r || !r.text || r.zero) return;
      var t = r.text;
      if (/^(ん|っ|ー|…)/.test(t)) w.push('role-leading-fragment');
      if (/(言われま|されま|いわれま)$/.test(t)) w.push('passive-stem-role');
      if (/…/.test(t)) w.push('ellipsis-role');
      if (k === 'ARG1' && /^[ぁ-んァ-ヶ]$/.test(t))
        w.push('single-kana-arg1');
      /* 複合動詞の分割: 読み+返していた / 飼い+始めた が ARG0 に残る */
      if (k === 'ARG0' && skel.predicate.surface && t.length >= 2 &&
          surface.indexOf(t + skel.predicate.surface) >= 0 &&
          !/^(私|僕|ぼく|あなた|先生|みんな)/.test(t))
        w.push('compound-verb-split');
      /* ARG0 の格助詞が表面に無い: 肩もこ+は+てだ / ハマ+は+るだ 型 */
      if (k === 'ARG0' && r.case && surface &&
          surface.indexOf(t + r.case) < 0)
        w.push('arg0-case-not-in-surface');
    });
    if (skel.predicate.frame === 'like' && roles.ARG1 &&
        roles.ARG1.case === 'を')
      w.push('like-object-case');
    if (/と言われ|よう言われ/.test(surface)) w.push('reported-passive');
    /* 並列「星空と温泉が好き」の と が comitative に化けた形:
       生成すると「温泉が星空と好き」と語順が崩れるので復唱しない */
    if (skel.predicate.frame === 'like' && skel.modifiers &&
        skel.modifiers.comitative)
      w.push('coordination-as-comitative');
    /* ます語幹の断片が役割に残る形: 帰ってきま をした /
       無事に焼けました -> ARG1「焼けま」+した /
       窯を温めました -> ARG0「温めま」+した。
       未知動詞の丁寧過去が「語幹+ま+した」に割れた形で、
       復唱・実体・話題のどれにも使えない。 */
    Object.keys(roles).forEach(function (k) {
      var r = roles[k];
      if (!r || !r.text || r.zero) return;
      if (/(きま|しま|みま|りま|ちま|けま|めま|べま|てま|でま|ねま|れま|せま|げま|ぎま|にま|びま|いま)$/.test(r.text) &&
          (surface.indexOf(r.text + 'した') >= 0 ||
           surface.indexOf(r.text + 'します') >= 0 ||
           surface.indexOf(r.text + 'ました') >= 0 ||
           skel.predicate.frame === 'do'))
        w.push('masu-stem-role');
    });
    /* 丁寧な動詞節がコピュラ補部に飲まれる形:
       雨の日は家で地図を眺めます だ */
    if (skel.predicate.frame === 'copula' && roles.ARG1 &&
        /(ます|ました|ません)$/.test(roles.ARG1.text || ''))
      w.push('polite-clause-copula');
    /* 〜ながら読むつもりです: 連用節がコピュラ補部に飲まれる */
    if (skel.predicate.frame === 'copula' && roles.ARG1 &&
        /ながら$/.test(roles.ARG1.text || ''))
      w.push('nagara-copula');
    if (/(でしょうか|だろうか|ですか|ますか|ませんか)$/.test(surface) &&
        skel.act === 'assert')
      w.push('question-as-assert');
    /* 接続節そのものがコピュラ補部になった形:
       話は変わるけど -> ARG1「変わるけど」を復唱しない。 */
    if (skel.predicate.frame === 'copula' && roles.ARG1 &&
        /(けど|けれど|けれども|ので|から|のに)$/.test(roles.ARG1.text || ''))
      w.push('connective-copula');
    /* 謙譲の名詞化が目的語になった形:
       竿はお貸しします -> 「お貸しをする」と生成しない。 */
    if (skel.predicate.frame === 'do' && roles.ARG1 &&
        /^お[ぁ-ん一-龠]{1,}$/.test(roles.ARG1.text || ''))
      w.push('honorific-nominal-object');
    /* 言い淀み・時間語がスロットへ混入した形:
       あ仕事の会議明日 / 資料まだ（副詞分離前の旧骨格含む）。 */
    Object.keys(roles).forEach(function (k) {
      var r = roles[k];
      if (!r || !r.text || r.zero) return;
      if (/^あ[一-龠ァ-ヶ]/.test(r.text) && surface.indexOf('あ、') >= 0)
        w.push('filler-in-role');
      if (/(まだ|もう)$/.test(r.text) && r.text.length > 2)
        w.push('adverb-in-role');
      if (/(明日|昨日|今日|今朝|今夜)$/.test(r.text) &&
          r.text.length > 4)
        w.push('time-suffix-in-role');
      if (/^(何|なに|誰|だれ|どこ|いつ)(だっけ|ですか)?$/.test(r.text) &&
          skel.act === 'assert')
        w.push('wh-as-assert');
    });
    /* 安全主張の境界: 副詞形が目的語になった形（青くを歌う）や、
       節全体がコピュラ補部になった形（あれがそれです）は
       意味が取れたことにならない。復唱せず受け止め／修復へ。 */
    if (roles.ARG1 && roles.ARG1.text &&
        /(く|しく|早く|遅く|大きく|小さく)$/.test(roles.ARG1.text) &&
        skel.predicate.frame !== 'copula')
      w.push('adverbial-object');
    if (skel.predicate.frame === 'copula' && skel.subtype !== 'definition' &&
        roles.ARG1 && roles.ARG1.text && roles.ARG1.text.length >= 4 &&
        /[はが]/.test(roles.ARG1.text) &&
        (/(それ|これ|あれ)$/.test(roles.ARG1.text) ||
         /^[ぁ-ん]+$/.test(roles.ARG1.text)))
      w.push('copula-clause-complement');
    /* 選択制限の明らかな不一致（机が夢を食べる／夢が机を食べる）は
       比喩かもしれないが、骨格として復唱する確信はない。 */
    var animateFrames = ['eat', 'drink', 'sing', 'see', 'hear', 'read',
                         'write', 'speak', 'think', 'sleep', 'walk', 'run'];
    if (animateFrames.indexOf(skel.predicate.frame) >= 0 &&
        roles.ARG0 && !roles.ARG0.zero &&
        ['thing', 'emotion', 'time', 'place', 'food', 'instrument']
          .indexOf(roles.ARG0.class) >= 0)
      w.push('selectional-mismatch');
    return w.filter(function (x, i) { return w.indexOf(x) === i; });
  }
  function markParseWarnings(skel) {
    /* 通っている同形: 学校へ通っている（通う・ARG2へ）と
       道を通っている（通る・ARG1を）は格で切り分ける。 */
    if (skel && skel.predicate && skel.predicate.frame === 'pass' &&
        skel.roles && skel.roles.ARG2 && skel.roles.ARG2.text &&
        !(skel.roles.ARG1 && skel.roles.ARG1.text && !skel.roles.ARG1.zero)) {
      skel.predicate = { lemma: '通う', frame: 'commute',
                         surface: skel.predicate.surface };
      if (skel.roles.ARG1 && skel.roles.ARG1.zero) delete skel.roles.ARG1;
    }
    var w = parseWarnings(skel);
    if (w.length) {
      skel.parseWarnings = w;
      skel.echoUnsafe = true;
      skel.confidence = Math.min(skel.confidence, 0.55);
    }
    return skel;
  }

  /* 談話接頭句（話を戻すと、等）は命題の一部ではない。
     骨格・実体・復唱へ混入させないため解析前に落とす。
     純粋な戻り発話（内容なし）はそのまま残す。 */
  function stripDiscoursePrefix(text) {
    return String(text || '').replace(
      /^(?:話を戻すと|話に戻ると|さっきの話だけど|前の話だけど|元の話に戻ると|もとの話に戻ると)[、,]\s*(?=.+)/, '');
  }

  /* analyze(text, parserResult?) -> [skeleton per clause] */
  function analyze(text, parserResult, opts) {
    text = stripDiscoursePrefix(text);
    if (/それとも/.test(String(text || ''))) return [analyzeOne(text, opts)];
    var sentences = null;
    if (parserResult && parserResult.sentences) {
      sentences = parserResult.sentences.map(function (s) { return s.text; });
    } else if (Parser) {
      var p = Parser.parse(text);
      if (p.sentences.length) sentences = p.sentences.map(function (s) { return s.text; });
    }
    if (!sentences) sentences = [text];
    var out = [];
    sentences.forEach(function (sent) {
      var clauses = splitClauses(sent);
      clauses.forEach(function (cl, i) {
        var sk = analyzeOne(cl, opts);
        /* 未知節の救済（構造修正）: 節全体が未知でも、接続表現で
           割った部分節に既知述語があればそちらを骨格として残す。
           コーパス違反「未知述語は節全体が未知」への対応。 */
        if (sk.needsRepair && cl.length >= 8) {
          var parts = cl.split(/(?<=けど|けれど|ので|から|のに|ながら|たり|て|で|、)/)
            .map(function (x) { return x.replace(/^、/, '').trim(); })
            .filter(function (x) { return x.length >= 3; });
          var rescued = [];
          parts.forEach(function (part) {
            var sub = analyzeOne(part, opts);
            if (!sub.needsRepair && sub.predicate.frame !== 'unknown')
              rescued.push(sub);
          });
          if (rescued.length) {
            rescued.forEach(function (sub, j) {
              sub.clauseIndex = i; sub.clauseCount = clauses.length;
              sub.clauseRelation = j < rescued.length - 1 ? 'sequence' : 'main';
              sub.rescuedFromUnknown = true;
              out.push(markParseWarnings(sub));
            });
            return;
          }
        }
        if (clauses.length > 1) {
          sk.clauseIndex = i;
          sk.clauseCount = clauses.length;
          sk.clauseRelation = i < clauses.length - 1 ? 'sequence' : 'main';
        }
        out.push(markParseWarnings(sk));
      });
    });
    return out;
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
    if (skel.modifiers.condition) parts.push(skel.modifiers.condition.text);
    if (skel.modifiers.reason) parts.push(skel.modifiers.reason.text + 'ので');
    if (skel.modifiers.contrast) parts.push(skel.modifiers.contrast.text + 'けど');
    /* 時間の は は主語が省略された時だけ（昨日は京都で…）。
       主語明示では 昨日私は… と重ねない。 */
    if (skel.modifiers.time) parts.push(skel.modifiers.time.text +
      (skel.modifiers.time.case === 'に' ? 'に'
        : (skel.modifiers.time.case === 'は' || !skel.modifiers.time.case &&
           (!skel.roles.ARG0 || skel.roles.ARG0.zero)) ? 'は' : ''));
    /* 生成語順: 条件・理由・時間 → 主語 → 場所／道具／原因／同伴／
       起点 → 相手（ARG2）→ 目的語（ARG1）→ 様態・目的 → 述語。
       目的語を場所より前に置くと「ファミコンを家でします」
       「写真を京都で撮りました」と不自然になる。様態（まだ等）は
       述語直前が自然（資料をまだ作っていない）。 */
    function pushRole(r) {
      var v = skel.roles[r];
      if (!v || v.zero) return;
      var particle = v.case || entry.roles[r];
      if (particle == null) particle = '';
      parts.push(v.text + particle);
    }
    function pushModifier(m) {
      var v = skel.modifiers[m];
      if (v && !v.zero)
        parts.push(v.text + (v.case || (m === 'manner' ? '' : 'で')));
    }
    pushRole('ARG0');
    ['place', 'instrument', 'cause', 'comitative', 'source']
      .forEach(pushModifier);
    /* 存在文: 主題は（本は机の上に）先、が（部屋に本が）は後 */
    if (entry.frame === 'exist' && skel.roles.ARG1 &&
        skel.roles.ARG1.case === 'は') {
      pushRole('ARG1'); pushRole('ARG2');
    } else if (entry.frame === 'exist') {
      pushRole('ARG2'); pushRole('ARG1');
    } else {
      pushRole('ARG2');
      pushRole('ARG1');
    }
    ['manner', 'purpose'].forEach(pushModifier);
    if (skel.modifiers.goal && !(skel.roles.ARG2 &&
        skel.roles.ARG2.text === skel.modifiers.goal.text))
      parts.push(skel.modifiers.goal.text + (skel.modifiers.goal.case || 'へ'));
    /* goal already emitted as ARG2 for go/come; avoid duplication */
    var suffix = { possibility: 'かもしれない', probability: 'だろう', opinion: 'と思う',
                   appearance: 'そうだ' }[skel.modality];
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
    if (skel.act !== 'question' &&
        skel.predicate.frame === 'copula' && skel.subtype === 'definition' &&
        skel.roles.ARG0 && skel.roles.ARG1 &&
        plausibleDefinition(skel.roles.ARG0.text, skel.roles.ARG1.text) &&
        !isWhComplement(skel.roles.ARG1.text)) {
      return { word: skel.roles.ARG0.text
                 .replace(/^(あの|えっと|あ|ねえ)[、\s]*/, ''),
               definition: skel.roles.ARG1.text.replace(/^[…\s]+/, ''),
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
      /* teach only when analysis judged it a definition-teaching;
         classification assertions stay assertions */
      type: skel.act,
      text: skel.surface,
      entities: entities,
      skeleton: skel,
    };
    if (skel.qtype === 'choice') { act.expects = 'choice'; act.options = skel.options; }
    else if (skel.qtype === 'wh') act.expects = 'free';
    else if (skel.qtype === 'yesno') act.expects = 'yesno';
    var learned = learnFrom(skel);
    /* state.js contract: definition:{word, meaning} */
    if (learned) act.definition = { word: learned.word, meaning: learned.definition };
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
    parseWarnings: parseWarnings,
    stripDiscoursePrefix: stripDiscoursePrefix,
    learnWordClass: learnWordClass, toStateAct: toStateAct,
    plausibleDefinition: plausibleDefinition,
    LEXICON: LEXICON, NOUN_CLASS: NOUN_CLASS, ACTS: ACTS,
  };
});
