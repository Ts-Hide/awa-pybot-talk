/* lexicon.js — preset lexicon for the Pico skeleton layer.
   Policy (agreed): acts (closed set, all preset) > conjugation
   rules (generated, not per-verb) > predicate frames (~200
   everyday) > noun classes + frequent seed nouns (few hundred;
   nouns are an open set, grown by teaching, not enumerated).
   UMD, no dependencies. See SKELETON.md §10. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicoLexicon = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- 1. acts: closed set, all preset ---------- */
  var ACTS = {
    assert:     { label: '主張',   en: 'assert',     color: '#39ff7a', dim: 'rgba(57,255,122,.12)' },
    question:   { label: '質問',   en: 'question',   color: '#2ee6e6', dim: 'rgba(46,230,230,.12)' },
    request:    { label: '依頼',   en: 'request',    color: '#ffe94a', dim: 'rgba(255,233,74,.10)' },
    praise:     { label: 'ほめ',   en: 'praise',     color: '#ff4ae0', dim: 'rgba(255,74,224,.12)' },
    scold:      { label: '叱り',   en: 'scold',      color: '#ff5252', dim: 'rgba(255,82,82,.12)' },
    teach:      { label: '教示',   en: 'teach',      color: '#b78bff', dim: 'rgba(183,139,255,.14)' },
    greeting:   { label: '挨拶',   en: 'greeting',   color: '#ffb04a', dim: 'rgba(255,176,74,.12)' },
    thanks:     { label: '感謝',   en: 'thanks',     color: '#ff8ac2', dim: 'rgba(255,138,194,.12)' },
    apology:    { label: '謝罪',   en: 'apology',    color: '#7ab8ff', dim: 'rgba(122,184,255,.12)' },
    ack:        { label: '相づち', en: 'ack',        color: '#a8e063', dim: 'rgba(168,224,99,.12)' },
    emotion:    { label: '感情',   en: 'emotion',    color: '#ff7a59', dim: 'rgba(255,122,89,.12)' },
    invitation: { label: '誘い',   en: 'invitation', color: '#4affc3', dim: 'rgba(74,255,195,.12)' },
    promise:    { label: '約束',   en: 'promise',    color: '#ffd24a', dim: 'rgba(255,210,74,.12)' },
    farewell:   { label: '別れ',   en: 'farewell',   color: '#c2a8ff', dim: 'rgba(194,168,255,.12)' },
    offer:      { label: '申し出', en: 'offer',      color: '#59d8ff', dim: 'rgba(89,216,255,.12)' },
    /* fragment: NUCC showed fragments/backchannels dominate real
       conversation; a fragment is a normal conversational unit,
       not a failure, so it gets its own card instead of repair */
    fragment:   { label: '断片',   en: 'fragment',   color: '#8fa3b8', dim: 'rgba(143,163,184,.12)' },
    unknown:    { label: '未知',   en: 'unknown',    color: '#9aa8a0', dim: 'rgba(154,168,160,.12)' }
  };

  /* ---------- 2. conjugation rules ----------
     Verb classes: i=ichidan, g=godan, s=suru-compound, k=kuru.
     All surface forms are GENERATED from stems; adding a verb is
     one line and both analysis and generation gain every form:
     plain/polite/past/neg, 〜たい desire, potential, passive,
     〜ている aspect, 〜てしまう, 〜ておく, 〜てくる/いく,
     〜てください request, volitional 〜よう/ましょう,
     〜ませんか invitation, 〜てもいい permission,
     〜たほうがいい advice, 〜なければ obligation. */
  var GODAN = { /* final kana -> [i-row, a-row, te, ta, e-row, o-row] */
    'う': ['い','わ','って','った','え','お'], 'く': ['き','か','いて','いた','け','こ'],
    'ぐ': ['ぎ','が','いで','いだ','げ','ご'], 'す': ['し','さ','して','した','せ','そ'],
    'つ': ['ち','た','って','った','て','と'], 'ぬ': ['に','な','んで','んだ','ね','の'],
    'ぶ': ['び','ば','んで','んだ','べ','ぼ'], 'む': ['み','ま','んで','んだ','め','も'],
    'る': ['り','ら','って','った','れ','ろ']
  };
  function F(surface, tense, polarity, polite, extra) {
    var f = { surface: surface, tense: tense || 'present',
              polarity: polarity || 'affirmative', polite: !!polite };
    if (extra) for (var k in extra) f[k] = extra[k];
    return f;
  }
  var STATIVE = { '知る':1,'疲れる':1,'住む':1,'持つ':1,'似る':1,'結婚する':1,'座る':1,'立つ':1 };

  function verbForms(lemma, cls) {
    var base, masu, nai, te, ta, pot, pas, vol, caus;
    if (cls === 'i') {
      base = lemma.slice(0, -1); masu = base; nai = base;
      te = base + 'て'; ta = base + 'た';
      pot = base + 'られる'; pas = pot; vol = base + 'よう';
      caus = base + 'させる';
    } else if (cls === 's') {
      base = lemma.slice(0, -2); masu = base + 'し'; nai = base + 'し';
      te = base + 'して'; ta = base + 'した';
      pot = base + 'できる'; pas = base + 'される'; vol = base + 'しよう';
      caus = base + 'させる';
    } else if (cls === 'k') {
      base = '来'; masu = '来'; nai = '来'; te = '来て'; ta = '来た';
      pot = '来られる'; pas = pot; vol = '来よう'; caus = '来させる';
    } else { /* godan */
      var last = lemma.slice(-1), stem = lemma.slice(0, -1), g = GODAN[last];
      masu = stem + g[0]; nai = stem + g[1];
      te = stem + g[2]; ta = stem + g[3];
      if (lemma === '行く') { te = '行って'; ta = '行った'; }
      pot = stem + g[4] + 'る'; pas = nai + 'れる'; vol = stem + g[5] + 'う';
      caus = nai + 'せる';
    }
    var aspect = STATIVE[lemma] ? 'resultative' : 'progressive';
    var potMod = (pot === pas) ? 'potentialOrPassive' : 'potential';
    var forms = [
      F(lemma), F(masu + 'ます', 'present', 'affirmative', 1),
      F(ta, 'past'), F(masu + 'ました', 'past', 'affirmative', 1),
      F(nai + 'ない', 'present', 'negative'), F(masu + 'ません', 'present', 'negative', 1),
      F(nai + 'なかった', 'past', 'negative'),
      F(masu + 'ませんでした', 'past', 'negative', 1),
      /* desire 〜たい */
      F(masu + 'たい', 'present', 'affirmative', 0, { modality: 'desire' }),
      F(masu + 'たかった', 'past', 'affirmative', 0, { modality: 'desire' }),
      F(masu + 'たくない', 'present', 'negative', 0, { modality: 'desire' }),
      F(masu + 'たくなかった', 'past', 'negative', 0, { modality: 'desire' }),
      F(masu + 'たいです', 'present', 'affirmative', 1, { modality: 'desire' }),
      /* potential / passive */
      F(pot, 'present', 'affirmative', 0, { modality: potMod }),
      F(pot.slice(0, -1) + 'た', 'past', 'affirmative', 0, { modality: potMod }),
      F(pot.slice(0, -1) + 'ない', 'present', 'negative', 0, { modality: potMod }),
      F(pot.slice(0, -1) + 'ます', 'present', 'affirmative', 1, { modality: potMod }),
      F(pot.slice(0, -1) + 'ました', 'past', 'affirmative', 1, { modality: potMod }),
      F(pot.slice(0, -1) + 'ません', 'present', 'negative', 1, { modality: potMod }),
      /* 〜ている aspect */
      F(te + 'いる', 'present', 'affirmative', 0, { aspect: aspect }),
      F(te + 'います', 'present', 'affirmative', 1, { aspect: aspect }),
      F(te + 'いた', 'past', 'affirmative', 0, { aspect: aspect }),
      F(te + 'いない', 'present', 'negative', 0, { aspect: aspect }),
      F(te + 'る', 'present', 'affirmative', 0, { aspect: aspect }),
      F(te + 'た', 'past', 'affirmative', 0, { aspect: aspect }),
      /* 〜てしまう / 〜ておく / 〜てくる・いく */
      F(te + 'しまう', 'present', 'affirmative', 0, { aspect: 'completive' }),
      F(te + 'しまった', 'past', 'affirmative', 0, { aspect: 'completive' }),
      F(te + 'しまいました', 'past', 'affirmative', 1, { aspect: 'completive' }),
      F(te + 'おく', 'present', 'affirmative', 0, { aspect: 'preparative' }),
      F(te + 'おきます', 'present', 'affirmative', 1, { aspect: 'preparative' }),
      F(te + 'おいた', 'past', 'affirmative', 0, { aspect: 'preparative' }),
      F(te + 'おります', 'present', 'affirmative', 1, { aspect: aspect }),
      F(te + 'みました', 'past', 'affirmative', 1, { aspect: 'trial' }),
      F(te + 'くる', 'present', 'affirmative', 0, { aspect: 'teKuru' }),
      F(te + 'きた', 'past', 'affirmative', 0, { aspect: 'teKuru' }),
      F(te + 'いく', 'present', 'affirmative', 0, { aspect: 'teIku' }),
      F(te + 'いった', 'past', 'affirmative', 0, { aspect: 'teIku' }),
      /* request / volitional / invitation / permission / advice / obligation */
      F(te + 'ください', 'present', 'affirmative', 1, { act: 'request' }),
      F(te + 'ちょうだい', 'present', 'affirmative', 0, { act: 'request' }),
      F(vol, 'present', 'affirmative', 0, { modality: 'volitional' }),
      F(masu + 'ましょう', 'present', 'affirmative', 1, { modality: 'volitional' }),
      F(masu + 'ましょうか', 'present', 'affirmative', 1, { modality: 'volitional', act: 'offer' }),
      F(masu + 'ませんか', 'present', 'negative', 1, { act: 'invitation' }),
      F(te + 'もいい', 'present', 'affirmative', 0, { modality: 'permission' }),
      F(te + 'もいいです', 'present', 'affirmative', 1, { modality: 'permission' }),
      F(ta + 'ほうがいい', 'present', 'affirmative', 0, { modality: 'advice' }),
      F(nai + 'なければいけない', 'present', 'affirmative', 0, { modality: 'obligation' }),
      F(nai + 'なければ', 'present', 'affirmative', 0, { modality: 'obligation' }),
      F(nai + 'なきゃ', 'present', 'affirmative', 0, { modality: 'obligation' }),
      /* connective te-form and masu-stem: clause fragments in
         multi-clause segmentation / trailing-off speech.
         aspect tags keep generation from picking them for plain
         assertions (formFor matches aspect exactly) */
      F(te, 'present', 'affirmative', 0, { aspect: 'connective' }),
      F(masu, 'present', 'affirmative', 0, { aspect: 'stem' }),
      /* 〜てみる trial, benefactive 〜てあげる/くれる/もらう,
         honorific 〜ていただく (JDD unknown-predicate residue) */
      F(te + 'みる', 'present', 'affirmative', 0, { aspect: 'trial' }),
      F(te + 'みます', 'present', 'affirmative', 1, { aspect: 'trial' }),
      F(te + 'みた', 'past', 'affirmative', 0, { aspect: 'trial' }),
      F(te + 'みよう', 'present', 'affirmative', 0, { aspect: 'trial', modality: 'volitional' }),
      F(te + 'みましょう', 'present', 'affirmative', 1, { aspect: 'trial', modality: 'volitional' }),
      F(te + 'みましょうか', 'present', 'affirmative', 1, { aspect: 'trial', modality: 'volitional', act: 'invitation' }),
      F(te + 'みませんか', 'present', 'affirmative', 1, { aspect: 'trial', act: 'invitation' }),
      F(te + 'あげる', 'present', 'affirmative', 0, { aspect: 'benefactive:ageru' }),
      F(te + 'あげます', 'present', 'affirmative', 1, { aspect: 'benefactive:ageru' }),
      F(te + 'あげた', 'past', 'affirmative', 0, { aspect: 'benefactive:ageru' }),
      F(te + 'あげました', 'past', 'affirmative', 1, { aspect: 'benefactive:ageru' }),
      F(te + 'くれる', 'present', 'affirmative', 0, { aspect: 'benefactive:kureru' }),
      F(te + 'くれます', 'present', 'affirmative', 1, { aspect: 'benefactive:kureru' }),
      F(te + 'くれた', 'past', 'affirmative', 0, { aspect: 'benefactive:kureru' }),
      F(te + 'くれました', 'past', 'affirmative', 1, { aspect: 'benefactive:kureru' }),
      F(te + 'もらう', 'present', 'affirmative', 0, { aspect: 'benefactive:morau' }),
      F(te + 'もらいます', 'present', 'affirmative', 1, { aspect: 'benefactive:morau' }),
      F(te + 'もらった', 'past', 'affirmative', 0, { aspect: 'benefactive:morau' }),
      F(te + 'もらいました', 'past', 'affirmative', 1, { aspect: 'benefactive:morau' }),
      F(te + 'もらえますか', 'present', 'affirmative', 1, { aspect: 'benefactive', act: 'request' }),
      F(te + 'もらえませんか', 'present', 'affirmative', 1, { aspect: 'benefactive', act: 'request' }),
      F(te + 'いただけますか', 'present', 'affirmative', 1, { aspect: 'benefactive', act: 'request' }),
      F(te + 'いただけませんか', 'present', 'affirmative', 1, { aspect: 'benefactive', act: 'request' }),
      F(te + 'くれませんか', 'present', 'affirmative', 1, { aspect: 'benefactive', act: 'request' }),
      F(te + 'いただく', 'present', 'affirmative', 0, { aspect: 'benefactive' }),
      F(te + 'いただきます', 'present', 'affirmative', 1, { aspect: 'benefactive' }),
      F(te + 'いただきたい', 'present', 'affirmative', 0, { aspect: 'benefactive', modality: 'desire' }),
      F(te + 'いただきたいです', 'present', 'affirmative', 1, { aspect: 'benefactive', modality: 'desire' }),
      /* honorific request お〜ください (お待ちください) */
      F('お' + masu + 'ください', 'present', 'affirmative', 1, { act: 'request' }),
      /* colloquial negation 〜ん/〜へん, 〜てない (NUCC residue) */
      F(nai + 'ん', 'present', 'negative'),
      F(nai + 'へん', 'present', 'negative'),
      F(te + 'ない', 'present', 'negative', 0, { aspect: aspect })
    ];
    if (pas !== pot) {
      forms.push(
        F(pas, 'present', 'affirmative', 0, { modality: 'passive' }),
        F(pas.slice(0, -1) + 'た', 'past', 'affirmative', 0, { modality: 'passive' }),
        F(pas.slice(0, -1) + 'ない', 'present', 'negative', 0, { modality: 'passive' }),
        F(pas.slice(0, -1) + 'ます', 'present', 'affirmative', 1, { modality: 'passive' }),
        F(pas.slice(0, -1) + 'ました', 'past', 'affirmative', 1, { modality: 'passive' }),
        F(pas.slice(0, -1) + 'ません', 'present', 'negative', 1, { modality: 'passive' }));
    }
    /* causative 使役 (safe subset): 子供に本を読ませました /
       母に買い物に行かせました。modality で保持し生成で戻す。 */
    forms.push(
      F(caus, 'present', 'affirmative', 0, { modality: 'causative' }),
      F(caus.slice(0, -1) + 'た', 'past', 'affirmative', 0, { modality: 'causative' }),
      F(caus.slice(0, -1) + 'ない', 'present', 'negative', 0, { modality: 'causative' }),
      F(caus.slice(0, -1) + 'ます', 'present', 'affirmative', 1, { modality: 'causative' }),
      F(caus.slice(0, -1) + 'ました', 'past', 'affirmative', 1, { modality: 'causative' }),
      F(caus.slice(0, -1) + 'ません', 'present', 'negative', 1, { modality: 'causative' }));
    if (lemma === 'ある') { /* irregular negative, no potential/desire */
      forms = forms.filter(function (f) {
        return !/あらない|あれ|ありたい|あろう/.test(f.surface);
      });
      forms.push(F('ない', 'present', 'negative'),
                 F('なかった', 'past', 'negative'),
                 F('ありません', 'present', 'negative', 1));
    }
    if (lemma === '知る') { /* kana spellings common in chat */
      forms.push(F('しってる', 'present', 'affirmative', 0, { aspect: 'resultative' }),
                 F('しってた', 'past', 'affirmative', 0, { aspect: 'resultative' }),
                 F('しらない', 'present', 'negative'));
    }
    return forms;
  }
  function adjForms(lemma, kind) {
    if (kind === 'na') return [
      F(lemma + 'だ'), F(lemma + 'です', 'present', 'affirmative', 1),
      F(lemma + 'だった', 'past'), F(lemma + 'でした', 'past', 'affirmative', 1),
      F(lemma + 'じゃない', 'present', 'negative'),
      F(lemma + 'ではありません', 'present', 'negative', 1), F(lemma),
      F(lemma + 'で', 'present', 'affirmative', 0, { aspect: 'connective' })];
    var stem = lemma.slice(0, -1);
    return [
      F(lemma), F(lemma + 'です', 'present', 'affirmative', 1),
      F(stem + 'かった', 'past'), F(stem + 'かったです', 'past', 'affirmative', 1),
      F(stem + 'くない', 'present', 'negative'),
      F(stem + 'くなかった', 'past', 'negative'),
      F(stem + 'くありません', 'present', 'negative', 1),
      F(stem + 'くて', 'present', 'affirmative', 0, { aspect: 'connective' })];
  }

  /* ---------- 3. predicate frames (~200 everyday) ----------
     [lemma, frame, rolesCode, class]
     rolesCode: T=ARG0は+ARG1を  I=ARG0は  G=ARG0は+ARG2に
                TG=を+に  E=ARG1が+ARG2に(exist)  GA=ARG0は+ARG1が */
  var ROLE_CODES = {
    T: { ARG0: 'は', ARG1: 'を' }, I: { ARG0: 'は' },
    G: { ARG0: 'は', ARG2: 'に' }, TG: { ARG0: 'は', ARG1: 'を', ARG2: 'に' },
    E: { ARG1: 'が', ARG2: 'に' }, GA: { ARG0: 'は', ARG1: 'が' }
  };
  var VERBS = [
    ['する','do','T','s'],['ある','exist','E','g'],['いる','exist','E','i'],
    ['なる','become','G','g'],['言う','say','T','g'],['思う','think','T','g'],
    ['見る','see','T','i'],['聞く','hear','T','g'],['行く','go','G','g'],
    ['来る','come','G','k'],['帰る','return','G','g'],['食べる','eat','T','i'],
    ['飲む','drink','T','g'],['買う','buy','TG','g'],['売る','sell','TG','g'],
    ['会う','meet','G','g'],['知る','know','T','g'],['分かる','understand','GA','g'],
    ['できる','can','GA','i'],['働く','work','I','g'],['休む','rest','I','g'],
    ['寝る','sleep','I','i'],['起きる','wake','I','i'],['遊ぶ','play','I','g'],
    ['話す','talk','T','g'],['教える','teach','TG','i'],['習う','learn','TG','g'],
    ['学ぶ','learn','T','g'],['作る','make','T','g'],['使う','use','T','g'],
    ['持つ','hold','T','g'],['あげる','give','TG','i'],['もらう','receive','TG','g'],
    ['くれる','giveMe','TG','i'],['読む','read','T','g'],['書く','write','T','g'],
    ['描く','draw','T','g'],['歌う','sing','T','g'],['踊る','dance','I','g'],
    ['走る','run','I','g'],['歩く','walk','I','g'],['泳ぐ','swim','I','g'],
    ['登る','climb','G','g'],['降りる','descend','G','i'],['入る','enter','G','g'],
    ['出る','exit','G','i'],['開ける','open','T','i'],['閉める','close','T','i'],
    ['開く','open','I','g'],['閉まる','close','I','g'],['始める','start','T','i'],
    ['終わる','finish','I','g'],['始まる','start','I','g'],['止める','stop','T','i'],
    ['止まる','stop','I','g'],['忘れる','forget','T','i'],['覚える','remember','T','i'],
    ['思い出す','recall','T','g'],['考える','consider','T','i'],['決める','decide','T','i'],
    ['選ぶ','choose','T','g'],['探す','search','T','g'],['見つける','find','T','i'],
    ['置く','put','TG','g'],['取る','take','T','g'],['渡す','hand','TG','g'],
    ['送る','send','TG','g'],['届く','arrive','G','g'],['届ける','deliver','TG','i'],
    ['借りる','borrow','TG','i'],['貸す','lend','TG','g'],['返す','returnThing','TG','g'],
    ['払う','pay','T','g'],['稼ぐ','earn','T','g'],['住む','live','G','g'],
    ['引っ越す','moveHouse','G','g'],['結婚する','marry','G','s'],['旅行する','travel','I','s'],
    ['勉強する','study','T','s'],['練習する','practice','T','s'],['運動する','exercise','I','s'],
    ['料理する','cook','T','s'],['掃除する','clean','T','s'],['洗濯する','laundry','T','s'],
    ['買い物する','shop','I','s'],['散歩する','stroll','I','s'],['電話する','call','G','s'],
    ['予約する','reserve','T','s'],['注文する','order','T','s'],['質問する','ask','TG','s'],
    ['答える','answer','G','i'],['説明する','explain','TG','s'],['紹介する','introduce','TG','s'],
    ['手伝う','help','T','g'],['助ける','help','T','i'],['守る','protect','T','g'],
    ['壊す','break','T','g'],['直す','fix','T','g'],['洗う','wash','T','g'],
    ['磨く','polish','T','g'],['拾う','pick','T','g'],['編む','knit','T','g'],['着る','wear','T','i'],['脱ぐ','undress','T','g'],
    ['履く','wearShoes','T','g'],['かぶる','wearHat','T','g'],['座る','sit','G','g'],
    ['立つ','stand','I','g'],['笑う','laugh','I','g'],['泣く','cry','I','g'],
    ['怒る','angry','I','g'],['驚く','surprise','I','g'],['困る','troubled','I','g'],
    ['疲れる','tired','I','i'],['降る','fall','I','g'],['吹く','blow','I','g'],
    ['光る','shine','I','g'],['鳴る','ring','I','g'],['鳴く','chirp','I','g'],['咲く','bloom','I','g'],
    ['育つ','grow','I','g'],['育てる','raise','T','i'],['飼う','keepPet','T','g'],
    ['乗る','ride','G','g'],['運転する','drive','T','s'],['浴びる','shower','T','i'],
    ['準備する','prepare','T','s'],['片付ける','tidy','T','i'],['集める','collect','T','i'],
    ['並べる','arrange','T','i'],['数える','count','T','i'],['比べる','compare','T','i'],
    ['調べる','investigate','T','i'],['試す','try','T','g'],['続ける','continue','T','i'],
    ['やめる','quit','T','i'],['変える','change','T','i'],['変わる','change','I','g'],
    ['増える','increase','I','i'],['減る','decrease','I','g'],['上がる','rise','I','g'],
    ['下がる','fall','I','g'],['進む','advance','I','g'],['戻る','return','G','g'],
    ['近づく','approach','G','g'],['離れる','leave','G','i'],['触る','touch','G','g'],
    ['押す','push','T','g'],['引く','pull','T','g'],['回す','turn','T','g'],
    ['曲がる','bend','I','g'],['渡る','cross','T','g'],['通る','pass','T','g'],
    ['着く','arrive','G','g'],['出かける','goOut','I','i'],['迎える','welcome','T','i'],
    ['見送る','seeOff','T','g'],['訪ねる','visit','T','i'],['招く','invite','TG','g'],
    ['断る','refuse','T','g'],['許す','forgive','T','g'],['認める','admit','T','i'],
    ['決まる','beDecided','I','g'],['知らせる','inform','TG','i'],['伝える','convey','TG','i'],
    ['頼む','askFavor','TG','g'],['願う','wish','T','g'],['信じる','believe','T','i'],
    ['疑う','doubt','T','g'],['感謝する','thank','G','s'],['謝る','apologize','G','g'],
    ['ほめる','praise','T','i'],['褒める','praise','T','i'],['叱る','scold','T','g'],['励ます','encourage','T','g'],
    ['心配する','worry','I','s'],['安心する','relieved','I','s'],['がんばる','doBest','I','g'],
    ['あきらめる','giveUp','T','i'],['楽しむ','enjoy','T','g'],['喜ぶ','rejoice','I','g'],
    ['悲しむ','grieve','I','g'],['好む','prefer','T','g'],['嫌う','dislikeVerb','T','g'],
    ['見える','visible','GA','i'],['聞こえる','audible','GA','i'],['匂う','smell','I','g'],
    ['味わう','taste','T','g'],['撮る','photograph','T','g'],['かける','call','TG','i'],
    ['干す','dry','T','g'],['約束する','promise','T','s'],['似る','resemble','G','i'],
    ['起こす','wakeSomeone','T','g'],['集まる','gather','I','g'],['並ぶ','lineUp','I','g'],
    ['座らせる','seat','T','i'],['歌い出す','startSinging','I','g'],
    /* frequent unknowns from NUCC/JDD evaluation */
    ['違う','differ','I','g'],['待つ','wait','T','g'],['見せる','show','TG','i'],
    ['気を付ける','beCareful','G','i'],['任せる','entrust','TG','i'],
    ['頑張る','doBest','I','g'],['わかる','understand','GA','g'],
    ['いただく','receiveHonorific','TG','g'],['くださる','giveHonorific','TG','g'],
    ['おっしゃる','sayHonorific','T','g'],['いらっしゃる','comeHonorific','G','g'],
    ['召し上がる','eatHonorific','T','g'],['すく','becomeHungry','I','g'],
    ['張る','stretch','T','g'],['伸びる','extend','I','i'],['繋がる','connect','G','g'],
    ['上達する','improve','I','s'],['担当する','beInCharge','T','s'],
    ['入院する','beHospitalized','I','s'],['気にする','mind','T','s'],
    ['見当たる','beFound','I','g'],['申し込む','apply','TG','g'],['贈る','gift','TG','g'],
    ['着替える','changeClothes','I','i'],['想像する','imagine','T','s'],['付ける','attach','TG','i'],
    ['受ける','receive','T','i'],['診る','examine','T','i'],['弾く','playInstrument','T','g'],
    ['提出する','submit','TG','s'],['発表する','announce','T','s'],
    ['通う','commute','G','g'],['出張する','businessTrip','G','s'],
    ['飛ばす','launch','T','g'],['修理する','repair','T','s'],
    ['釣る','fish','T','g'],['温める','warm','T','i'],['晴れる','clearUp','I','i']
  ];
  /* adjectives: [lemma, frame, rolesCode, 'i'|'na'] */
  var ADJECTIVES = [
    ['嬉しい','emotion','I','i'],['悲しい','emotion','I','i'],['楽しい','emotion','I','i'],
    ['寂しい','emotion','I','i'],['恥ずかしい','emotion','I','i'],['怖い','emotion','I','i'],
    ['痛い','state','I','i'],['痒い','state','I','i'],['眠い','state','I','i'],
    ['忙しい','state','I','i'],['暑い','weather','I','i'],['寒い','weather','I','i'],
    ['暖かい','weather','I','i'],['涼しい','weather','I','i'],['冷たい','property','I','i'],
    ['熱い','property','I','i'],['大きい','property','I','i'],['小さい','property','I','i'],
    ['新しい','property','I','i'],['古い','property','I','i'],['高い','property','I','i'],
    ['安い','property','I','i'],['低い','property','I','i'],['近い','property','I','i'],
    ['遠い','property','I','i'],['早い','property','I','i'],['速い','property','I','i'],
    ['遅い','property','I','i'],['多い','quantity','I','i'],['少ない','quantity','I','i'],
    ['難しい','property','I','i'],['易しい','property','I','i'],['美味しい','taste','I','i'],
    ['まずい','taste','I','i'],['甘い','taste','I','i'],['辛い','taste','I','i'],
    ['苦い','taste','I','i'],['酸っぱい','taste','I','i'],['明るい','property','I','i'],
    ['暗い','property','I','i'],['重い','property','I','i'],['軽い','property','I','i'],
    ['強い','property','I','i'],['弱い','property','I','i'],['若い','property','I','i'],
    ['長い','property','I','i'],['短い','property','I','i'],['広い','property','I','i'],
    ['狭い','property','I','i'],['太い','property','I','i'],['細い','property','I','i'],
    ['丸い','property','I','i'],['すごい','praise','I','i'],['素晴らしい','praise','I','i'],
    ['良い','property','I','i'],['よい','property','I','i'],['いい','property','I','i'],
    ['かわいい','property','I','i'],['面白い','property','I','i'],['つまらない','property','I','i'],['欲しい','want','GA','i'],
    ['きれい','property','I','na'],['元気','state','I','na'],['静か','property','I','na'],
    ['にぎやか','property','I','na'],['便利','property','I','na'],['不便','property','I','na'],
    ['有名','property','I','na'],['大切','property','I','na'],['大丈夫','state','I','na'],
    ['簡単','property','I','na'],['複雑','property','I','na'],['安全','property','I','na'],
    ['危険','property','I','na'],['自由','property','I','na'],['暇','state','I','na'],
    ['上手','skill','GA','na'],['下手','skill','GA','na'],['得意','skill','GA','na'],
    ['苦手','skill','GA','na'],['好き','like','GA','na'],['嫌い','dislike','GA','na'],
    ['必要','necessity','GA','na'],['本当','truth','I','na'],['同じ','sameness','I','na'],
    /* kana spellings frequent in chat / NUCC */
    ['おいしい','taste','I','i'],['おもしろい','property','I','i'],
    ['うるさい','property','I','i'],['うれしい','emotion','I','i'],
    ['たのしい','emotion','I','i'],['かなしい','emotion','I','i'],
    ['さむい','weather','I','i'],['あつい','weather','I','i'],
    ['むずかしい','property','I','i'],['やさしい','property','I','i'],
    ['あぶない','property','I','i'],['すくない','quantity','I','i']
  ];

  function buildLexicon() {
    var out = [];
    VERBS.forEach(function (v) {
      out.push({ lemma: v[0], frame: v[1], kind: 'verb',
                 roles: ROLE_CODES[v[2]], forms: verbForms(v[0], v[3]) });
    });
    ADJECTIVES.forEach(function (a) {
      out.push({ lemma: a[0], frame: a[1], kind: a[3] === 'na' ? 'adjectival' : 'adjective',
                 roles: ROLE_CODES[a[2]], forms: adjForms(a[0], a[3]) });
    });
    out.push({ lemma: 'だ', frame: 'copula', kind: 'copula',
      roles: { ARG0: 'は', ARG1: '' },
      forms: [F('ではありませんでした','past','negative',1),F('ではありません','present','negative',1),
              F('じゃなかった','past','negative'),F('じゃない','present','negative'),
              F('でした','past','affirmative',1),F('だった','past'),
              F('です','present','affirmative',1),F('だ'),F('である')] });
    return out;
  }

  /* ---------- 4. noun classes + seed nouns ----------
     Classes disambiguate で (place/instrument/cause) and に
     (goal/recipient/time). Seed = frequent everyday nouns only;
     the rest is learned by teaching (learnWordClass). */
  var NOUN_CLASSES = {
    person: '私 あなた 彼 彼女 友達 先生 母 父 兄 姉 弟 妹 子供 大人 男の子 女の子 学生 会社員 医者 看護師 店員 客 みんな 家族 おじいさん おばあさん 赤ちゃん 先輩 後輩 同僚 上司 部下 隣の人 ぼく 僕 君 きみ ピコ 息子 娘 夫 妻 祖父 祖母 叔父 叔母 いとこ 歌手 選手 作者',
    place: '家 学校 会社 駅 公園 店 お店 病院 図書館 映画館 レストラン カフェ ホテル 空港 海 山 川 森 町 市 村 国 部屋 台所 庭 教室 事務所 工場 市場 銀行 郵便局 交番 神社 寺 城 橋 道 駅前 京都 東京 大阪 店内 外 中 前 後ろ 隣 近く 遠く 場所 席 トイレ 風呂 玄関 廊下 屋上 地下 田舎 故郷 外国 日本',
    food: 'ご飯 パン 麺 ラーメン 寿司 刺身 味噌汁 サラダ 肉 魚 野菜 果物 りんご みかん バナナ ケーキ チョコレート 飴 お菓子 牛乳 お茶 コーヒー ビール 水 ジュース 卵 チーズ ハンバーグ カレー うどん そば ピザ サンドイッチ 納豆 豆腐 味噌 醤油 塩 砂糖 朝ごはん 昼ごはん 晩ごはん おやつ',
    time: '今日 明日 昨日 今 朝 夜 昼 夕方 午前 午後 今週 来週 先週 今月 来月 先月 今年 来年 去年 週末 平日 休日 誕生日 正月 夏 冬 春 秋 時間 今朝 今晩 さっき あとで 毎日 毎週 毎年 週 月 年 日 曜日 月曜日 火曜日 水曜日 木曜日 金曜日 土曜日 日曜日',
    thing: '本 雑誌 新聞 手紙 メール 電話 パソコン スマホ テレビ 車 自転車 電車 バス 飛行機 船 鍵 財布 鞄 靴 服 帽子 眼鏡 時計 傘 机 椅子 ベッド ドア 窓 電気 エアコン 冷蔵庫 洗濯機 掃除機 カメラ ギター ピアノ 写真 映画 音楽 歌 ゲーム 名前 言葉 漢字 英語 日本語 質問 答え 約束 写真集 切符 お金 薬 洗濯物 宿題 資料 花 木 葉 草 石 砂 島 湖 貝 セーター',
    event: '会議 授業 試験 旅行 散歩 買い物 料理 掃除 洗濯 運動 練習 試合 コンサート パーティー 結婚式 仕事 勉強 部活 残業',
    emotion: '気持ち 喜び 悲しみ 怒り 不安 心配 安心 希望 夢 愛 恋 幸せ 楽しみ',
    body: '頭 顔 目 耳 鼻 口 手 足 指 腕 肩 背中 お腹 腹 胸 心 体 髪 歯 喉 腰 膝',
    weather: '天気 雨 雪 風 雲 空 太陽 月 星 雷 台風 晴れ 曇り 気温 湿度',
    work: '給料 ボーナス プロジェクト 締め切り 会議 資料 残業',
    school: '教科書 ノート 鉛筆 消しゴム 教室 部活 授業 試験 宿題',
    family: '家族 父 母 兄 姉 弟 妹 夫 妻 子供 息子 娘 祖父 祖母',
    animal: '犬 猫 鳥 馬 牛 豚 羊 兎 熊 象 猿',
    instrument: '箸 はし スプーン フォーク ナイフ 包丁 鍋 フライパン 道具 機械 ペン ブラシ タオル 石鹸',
    cause: '仕事 勉強 雨 風邪 病気 事故 渋滞 疲れ 寝不足'
  };
  var NOUN_CLASS = {};
  /* later classes win for ambiguous seeds （仕事=cause for で,
     学校=place, 先生=person): iterate in a deliberate order */
  ['thing','event','emotion','body','weather','work','school','family',
   'animal','food','time','instrument','cause','place','person']
  .forEach(function (cls) {
    NOUN_CLASSES[cls].split(' ').forEach(function (w) { NOUN_CLASS[w] = cls; });
  });
  /* 学校/病院 etc. are places even though school/work lists touch them */
  NOUN_CLASS['学校'] = 'place'; NOUN_CLASS['病院'] = 'place';
  NOUN_CLASS['仕事'] = 'cause'; NOUN_CLASS['勉強'] = 'cause';
  NOUN_CLASS['雨'] = 'cause'; NOUN_CLASS['先生'] = 'person';
  NOUN_CLASS['魚'] = 'food'; NOUN_CLASS['月'] = 'time';

  return {
    ACTS: ACTS, VERBS: VERBS, ADJECTIVES: ADJECTIVES,
    buildLexicon: buildLexicon, verbForms: verbForms, adjForms: adjForms,
    NOUN_CLASSES: NOUN_CLASSES, NOUN_CLASS: NOUN_CLASS,
    ROLE_CODES: ROLE_CODES
  };
});
