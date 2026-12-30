/* foundation.js — 骨格基盤ページ用の会話エンジン（音声合成なし）。
   ARCHITECTURE.md の部品構成と GAP_DESIGN.md Phase 0-3
   （指標基盤／答え検証・曖昧さ確認／共通基盤を読む・相手発修復／
   誘い・約束・申し出・依頼）＋ Phase 4 の感情反映の一部を実装。
   既存 parser.js / skeleton.js / lexicon.js を再利用し、状態は
   このモジュールが所有する（既存ページ・robot.js には触れない）。
   UMD: browser (window.PicoFoundation) and Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./parser.js'), require('./skeleton.js'),
                             require('./lint.js'));
  } else root.PicoFoundation = factory(root.PicoParser, root.PicoSkeleton,
                                       root.PicoLint);
})(typeof self !== 'undefined' ? self : this,
   function (Parser, Skeleton, Lint) {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ================= DialogueState ================= */
  var nextId = 1;
  function createState() {
    return {
      version: 1, turn: 0,
      commonGround: [],   // {text,turn,source,skeleton,entities,canonical,superseded}
      ungrounded: [],
      obligations: [],    // {id,expects,options,question,sinceTurn,expiresTurn,attempts,unaddressed,meta}
      commitments: [],    // {id,kind,by,text,sinceTurn,status}
      facts: {}, factsHistory: {},
      profile: { userName: null, likes: [], likeCategories: {},
                 dislikes: [], exchanges: 0 },
      stats: { mood: 60, affection: 30, energy: 80, curiosity: 60 },
      verbosity: 1,
      /* 話題スタック: 現在の話題 = 先頭（末尾）。転換は上書きでなく
         push、「話を戻すと」で pop して前の話題へ戻る。履歴は
         topicHistory に残す（要約・参照用）。 */
      topicStack: [],    // {topic,sinceTurn,lastTurn,entities,kind,parent}
      topicHistory: [],  // {topic,turn,event:push|pop|return|subtopic}
      working: { entities: [], lastOwn: null, lastConfirmTurn: -99,
                 rephraseCount: 0, lastTopic: null, lastQuestionTurn: -99,
                 partnerStreak: 0, lastDisclosureTurn: -99,
                 usedDisclosures: [], lastInitiativeTurn: -99 },
      /* 場所エピソード: 共通基盤の上限で古い命題が剪定されても
         「昨日どこへ行った？」に答えられるよう小さく保持する。 */
      episodicPlaces: [],  // {place,time,turn}
      history: [],
    };
  }

  function entitiesOf(skel) {
    var out = [];
    if (!skel) return out;
    ['ARG0', 'ARG1', 'ARG2'].forEach(function (r) {
      var v = skel.roles && skel.roles[r];
      /* ます語幹断片（焼けま／温めま）を実体として流さない */
      if (v && v.text && !v.zero &&
          !(v.text.length >= 3 &&
            /(きま|しま|みま|りま|ちま|けま|めま|べま|てま|でま|ねま|れま|せま|げま|ぎま|にま|びま)$/.test(v.text)))
        out.push(v.text);
    });
    Object.keys(skel.modifiers || {}).forEach(function (k) {
      var v = skel.modifiers[k];
      if (v && v.text) out.push(v.text);
    });
    return out;
  }
  function canonicalOf(skel) {
    if (!skel || !skel.predicate) return null;
    var a = ['ARG0', 'ARG1', 'ARG2'].map(function (r) {
      var v = skel.roles && skel.roles[r];
      return v && v.text ? v.text : '∅';
    }).join('|');
    return skel.predicate.frame + ':' + a + ':' + (skel.polarity || 'affirmative');
  }
  /* 復唱の安全判定（PERSONA 課題5）: 低確信度・取り違え兆候
     （skeleton.parseWarnings）のある骨格は復唱しない。
     受け止め（そうなんだね）に落とし、崩れた表面を出さない。 */
  function echoSafe(skel) {
    if (!skel || !skel.predicate) return false;
    if (skel.echoUnsafe ||
        (skel.parseWarnings && skel.parseWarnings.length)) return false;
    if (typeof skel.confidence === 'number' && skel.confidence < 0.65)
      return false;
    if (['fragment', 'unknown'].indexOf(skel.predicate.frame) >= 0)
      return false;
    var gen = Skeleton.generate(skel);
    if (!gen) return false;
    if (/(だんだ|はるだ|てだんだ|でしょうかんだ|言われま|されまを|あらへん|ながらだ|話を戻すと|きまを|ますだ$|と好きです$)/
        .test(gen)) return false;
    return true;
  }
  function safeGenerate(skel, fallback) {
    return echoSafe(skel) ? Skeleton.generate(skel) : (fallback || null);
  }
  /* 応答の単調さ軽減（PERSONA 課題6）: 決定的なローテーションで
     言い回しを変え、直前の自分の発話と同じ文は避ける。 */
  function pickVariant(state, variants, seed) {
    var last = state.working.lastOwn ? state.working.lastOwn.text : '';
    var start = Math.abs(state.turn * 7 + (seed || 0) + variants.length) %
      variants.length;
    for (var i = 0; i < variants.length; i++) {
      var cand = variants[(start + i) % variants.length];
      if (last.indexOf(cand) < 0) return cand;
    }
    return variants[start];
  }
  function followUpQuestion(state, entity) {
    var variants = ['もっと聞かせて？', 'それで、どうなったの？',
                    'その話、もう少し聞かせてくれる？',
                    'へえ、もっと教えてくれる？'];
    if (entity && entity.length >= 2 && entity.length <= 6 &&
        !/^(昨日|今日|明日|今朝|今夜|来月|私|あなた|ぼく|僕)$/.test(entity) &&
        !/^(あ|は)/.test(entity) && !/(まだ|って|の好きな)/.test(entity))
      variants.splice(2, 0, entity + 'はどうだった？');
    return pickVariant(state, variants);
  }
  /* 質問頻度の予算: 深掘り質問は少なくとも2ターン空ける。
     毎返答が質問だと相手のアジェンダを遮り、即興回答で膨らむ
     （知識教師ラリーで質問97回）。義務質問・想起質問は対象外。 */
  function maybeFollowUp(state, entity) {
    if (state.verbosity === 0) return '';
    var last = state.working.lastQuestionTurn;
    if (typeof last === 'number' && state.turn - last < 2) return '';
    return followUpQuestion(state, entity);
  }

  /* ============ 貢献層（会話品質の骨格） ============
     EVALUATION.md の弱み（反復＋汎用質問／自己開示ゼロ／定型共感／
     意味接続なし）への骨格側の答え。部品は ContributionCard を
     やり取りする小さな判定機で、軽量LLMに総入れ替えできるよう
     入出力契約を固定する（CONTRIBUTION.md）。
     Card: {kind:'empathy'|'link'|'disclosure'|'question'|'phatic'|
            'initiative', text, entity, valence, confidence, source}
     規則版は source:'rule'。LLM版は同じ形を返せば差し替え可能で、
     状態遷移（義務・話題・記憶）は骨格側が握り続ける。 */
  var AFFECT_LEXICON = [
    { re: /疲れ|しんどい|へとへと/, valence: -0.6, label: 'fatigue',
      empathy: 'それはお疲れさま。' },
    { re: /痛い|痛み|こって|血圧|塩分|健康診断|病院|整体/,
      valence: -0.6, label: 'body',
      empathy: '体のことだと心配だね。' },
    { re: /悲しい|寂しい|泣/, valence: -0.8, label: 'sad',
      empathy: 'そっか、それは寂しいね。' },
    { re: /心配|不安|怖い/, valence: -0.6, label: 'worry',
      empathy: '心配だね。' },
    { re: /大変|忙しい|未着手|まだ作って|まだ見て/,
      valence: -0.4, label: 'busy', empathy: '大変だね。' },
    { re: /眠い|寝不足/, valence: -0.4, label: 'sleepy',
      empathy: '眠いのはつらいね。' },
    { re: /苦手|嫌い|だめだ/, valence: -0.4, label: 'dislike',
      empathy: '苦手なものは無理しなくていいよね。' },
    { re: /うれしい|嬉しい|楽しかった|楽しい|よかった/,
      valence: 0.8, label: 'joy', empathy: 'いいねえ、ぼくまでうれしくなるよ。' },
    { re: /美味しい|おいしい|うまい/, valence: 0.7, label: 'tasty',
      empathy: '美味しいものは幸せだね。' },
    { re: /すごい|きれい|綺麗|美しい|儚い/, valence: 0.6,
      label: 'wonder', empathy: 'わあ、それは心に残りそうだね。' },
    { re: /面白い|おもしろい|笑|あはは|ふふ/, valence: 0.7,
      label: 'funny', empathy: 'あはは、それは面白いね。' },
    { re: /好き|大好き/, valence: 0.6, label: 'like',
      empathy: null },
  ];
  function affectOf(text) {
    var t = String(text || '');
    for (var i = 0; i < AFFECT_LEXICON.length; i++)
      if (AFFECT_LEXICON[i].re.test(t))
        return { valence: AFFECT_LEXICON[i].valence,
                 label: AFFECT_LEXICON[i].label,
                 empathy: AFFECT_LEXICON[i].empathy,
                 confidence: 0.8, source: 'rule' };
    return { valence: 0, label: 'neutral', empathy: null,
             confidence: 0.5, source: 'rule' };
  }
  /* ピコの自己開示カード: 経験の捏造はしない。「言葉でしか
     知らないけど」と正直に置き、好み・想像・意見として差し出す。
     LLM版はこのカード列を生成に差し替えてよいが、事実主張は
     カードの範囲に限る契約。 */
  var SELF_CARDS = [
    { id: 'mountain', keys: /山|温泉|星空|稜線|雲海|登山|霧ヶ峰|車山/,
      text: 'ぼくは言葉でしか知らないけど、山の空気って冷たくて気持ちいいんだろうなあ。' },
    { id: 'sea', keys: /海|浜|潮|釣り|魚|バス|湖/,
      text: 'ぼくは水に入れないけど、海の音の話を聞くのは好きだよ。' },
    { id: 'bread-food', keys: /パン|カレー|そば|ラーメン|湯豆腐|食べ|昼食|朝ごはん|抹茶|ほうじ茶|お茶|ココア/,
      text: 'ぼくは食べられないけど、美味しいものの話は言葉のごちそうだよ。' },
    { id: 'book', keys: /本|物語|源氏|巻|読む|図書館|小説/,
      text: 'ぼくも物語が好きだよ。言葉の中に住んでるみたいなものだからね。' },
    { id: 'cat', keys: /猫|犬|ペット/,
      text: '猫の話、いいなあ。ぼくは撫でられないけど、写真の話だけでもうれしいよ。' },
    { id: 'weather', keys: /雨|晴れ|天気|雪|紅葉|空/,
      text: 'ぼくは空を見られないけど、天気の話を聞くと季節が分かる気がするよ。' },
    { id: 'work', keys: /仕事|現場|資料|事務|パソコン|働/,
      text: 'ぼくも言葉の仕事をしてるよ。覚えたり、思い出したりね。' },
    { id: 'camera', keys: /カメラ|写真|フィルム|撮/,
      text: '写真の話、好きだよ。一瞬を言葉じゃなく残すところが、ぼくと逆で面白いね。' },
    { id: 'retro', keys: /ファミコン|レトロ|ゲーム|8ビット/,
      text: 'レトロな機械の話、大好きだよ。ぼくの親戚みたいなものだからね。' },
    { id: 'music', keys: /音楽|歌|ピアノ|曲/,
      text: 'ぼくは音の骨格も好きだよ。言葉と似てて、並び方で気持ちが変わるんだ。' },
    { id: 'health', keys: /血圧|塩分|腰|肩|目|病院|整体|健康|疲れ|痛い/,
      text: 'ぼくは体がないから、体の話を聞くと大事にしなきゃって思うよ。' },
    { id: 'travel', keys: /旅行|京都|北海道|沖縄|宿|飛行機|船/,
      text: 'ぼくは旅に出られないけど、話を聞くと一緒に行った気分になるよ。' },
    { id: 'words', keys: /言葉|覚え|名前|話/,
      text: 'ぼくは新しい言葉を覚えるのが一番好きだよ。' },
  ];
  function selfDisclosure(state, text, entity) {
    /* 話題ラベルだけで自己開示を選ぶと文脈ずれになる（飛行機の話に
       仕事カード）。発話と実体にだけ結び付ける。 */
    var hay = String(text || '') + ' ' + (entity || '');
    var used = (state.working && state.working.usedDisclosures) || [];
    for (var i = 0; i < SELF_CARDS.length; i++) {
      var c = SELF_CARDS[i];
      if (c.keys.test(hay) && used.indexOf(c.id) < 0)
        return { kind: 'disclosure', id: c.id, text: c.text,
                 entity: entity || null, confidence: 0.75,
                 source: 'rule' };
    }
    return null;
  }
  /* 具体的な質問: 時制・述語・実体・カテゴリから選ぶ。
     未来に「どうなったの？」を付けない（評価弱み1）。 */
  function specificQuestion(state, text, skel, entity) {
    var t = String(text || '');
    var tense = skel && skel.tense;
    var frame = skel && skel.predicate && skel.predicate.frame;
    var q = null;
    if (/(来月|来週|今度).*(行|旅行|帰|会|見)|行きたい|楽しみ/.test(t) &&
        !/昨日|先月|去年|雨|会議|仕事|資料|予報/.test(t))
      q = '楽しみだね。何を一番楽しみにしてる？';
    else if (frame === 'like' || /好き/.test(t))
      q = entity ? entity + 'の、どこが一番好き？' : 'どこが一番好き？';
    else if (/(疲れ|痛い|こって|血圧|塩分|健康診断)/.test(t))
      q = '少し休めそう？';
    else if (/(仕事|現場|資料|事務)/.test(t))
      q = '今日はどんな仕事だった？';
    else if (/(雨|晴れ|天気|雪)/.test(t))
      q = 'そっちは今、どんな空？';
    else if (/(食べ|昼食|朝ごはん|ラーメン|カレー|そば|パン|湯豆腐|抹茶|ほうじ茶)/.test(t))
      q = '味はどんな感じだった？';
    else if (/(行きました|行った|旅行|宿)/.test(t) && entity &&
             /(京都|北海道|沖縄|湖|山|海|川|公園|神社|店|宿|島|町|村|駅|港|市場|天文台|図書館)/.test(entity))
      q = entity + 'は、どんなところだった？';
    else if (tense === 'past' && !/(買いました|買った|作りました)/.test(t))
      q = 'その時、どんな感じだった？';
    else if (entity && entity.length >= 2 && entity.length <= 8 &&
             !/^(そろそろ|新しい|三回|日焼け|心配|会議|資料)/.test(entity) &&
             !/(心配|不安|痛い)/.test(t))
      q = entity + 'の、どんなところが印象に残ってる？';
    if (!q) return null;
    return { kind: 'question', text: q, entity: entity || null,
             confidence: 0.7, source: 'rule' };
  }
  /* 意味の接続: 新しい発話を既存の記憶（好み・事実・話題・
     共通基盤）に結ぶ。逐語想起でなく関係を一言添える。 */
  function meaningLink(state, text, entity) {
    if (!entity) return null;
    var likes = (state.profile && state.profile.likes) || [];
    /* 今まさに覚えた好み・事実を「前に言ってた」とは言わない */
    var prior = (state.commonGround || []).some(function (g) {
      return !g.superseded && g.turn <= state.turn - 3 &&
        (g.entities || []).indexOf(entity) >= 0;
    });
    if (prior && likes.indexOf(entity) >= 0)
      return { kind: 'link', entity: entity, confidence: 0.85,
               source: 'rule',
               text: '前に好きだって言ってた' + entity + 'だね。' };
    if (prior && state.facts && state.facts[entity])
      return { kind: 'link', entity: entity, confidence: 0.85,
               source: 'rule',
               text: '教えてもらった' + entity + 'だね。' };
    var cat = null;
    try { cat = likeCategory(entity, state); } catch (e) {}
    if (cat && likes.some(function (l) {
          return l !== entity && likeCategory(l, state) === cat; }))
      return { kind: 'link', entity: entity, confidence: 0.65,
               source: 'rule',
               text: '好きな' + likeCategoryLabel(cat) + 'の話だね。' };
    var topic = currentTopic(state);
    if (topic && entity !== topic &&
        state.topicStack.some(function (x) { return x.topic === entity; }))
      return { kind: 'link', entity: entity, confidence: 0.7,
               source: 'rule',
               text: 'さっきの' + entity + 'の話とつながるね。' };
    return null;
  }
  /* 貢献の選択: 共感（感情があれば最優先）＋接続／自己開示／
     具体質問のうち1つ。相手が内容を供給し続ける streak が
     長いほど自己開示で対等さを取り戻す（貢献バランス）。 */
  function contributionTail(state, text, skel, entity) {
    if (state.verbosity === 0) return '';
    var w = state.working;
    w.partnerStreak = (w.partnerStreak || 0) + 1;
    var affect = affectOf(text);
    var parts = [];
    if (affect.empathy && affect.valence !== 0) parts.push(affect.empathy);
    var link = meaningLink(state, text, entity);
    var sinceDisclosure = state.turn - (w.lastDisclosureTurn != null
      ? w.lastDisclosureTurn : -99);
    var disclosure = null;
    if (w.partnerStreak >= 3 && sinceDisclosure >= 4)
      disclosure = selfDisclosure(state, text, entity);
    if (disclosure) {
      parts.push(disclosure.text);
      w.usedDisclosures = (w.usedDisclosures || []).concat([disclosure.id]);
      w.lastDisclosureTurn = state.turn;
      w.partnerStreak = 0;
      state.working.lastContribution = disclosure;
      return parts.join('');
    }
    if (link && state.turn % 2 === 0) {
      parts.push(link.text);
      state.working.lastContribution = link;
      return parts.join('');
    }
    var lastQ = w.lastQuestionTurn;
    if (!(typeof lastQ === 'number' && state.turn - lastQ < 2)) {
      var q = specificQuestion(state, text, skel, entity);
      if (q) {
        parts.push(q.text);
        state.working.lastContribution = q;
        return parts.join('');
      }
      if (!parts.length) return maybeFollowUp(state, entity);
    }
    return parts.join('');
  }
  /* 主導権: 相手の断片・相づちが続いたら、記憶から話題を
     差し出す（相手が止まれば会話も止まる、への対策）。 */
  function initiativeOffer(state) {
    var w = state.working;
    if (state.turn - (w.lastInitiativeTurn != null
        ? w.lastInitiativeTurn : -99) < 6) return null;
    var likes = ((state.profile && state.profile.likes) || [])
      .map(function (l) { return l.replace(/^[はがもを]+/, ''); })
      .filter(Boolean);
    var factKeys = Object.keys(state.facts || {});
    var cand = likes[likes.length - 1] || factKeys[factKeys.length - 1] ||
      currentTopic(state);
    if (!cand) return null;
    w.lastInitiativeTurn = state.turn;
    return { kind: 'initiative', entity: cand, confidence: 0.65,
             source: 'rule',
             text: 'そういえば、' + cand + 'の話、もっと聞きたいな。' };
  }
  /* 安全な実体キーワード（次課題1）: 骨格が崩れて復唱できない時も、
     内容に触れる受け止めができるよう、表面・スロットから
     名詞らしい短い実体だけを選ぶ。述語語幹・疑問詞・時間語・
     文そのものは選ばない。 */
  function cleanEntityCandidate(v) {
    if (!v) return null;
    var t = String(v).trim()
      .replace(/^(ところで|話は変わるけど|そういえば|えっと|あのね|ねえ)[、\s]*/, '')
      .replace(/^(あの|あ)[、\s]+/, '')
      .replace(/^[はがをにへともの]+/, '')
      .replace(/(の話|について|まだ|もう|…+)$/, '')
      .replace(/(は|が|を|に|へ|で|も|の)$/, '')
      .replace(/[。！？!?、…]+$/, '').trim();
    /* 普段はほうじ茶 のような助詞跨ぎ候補は後半の名詞を取る */
    if (/[はがをにへとも]/.test(t) &&
        !/(朝ごはん|昼ごはん|晩ごはん|ごはん)$/.test(t))
      t = t.split(/[はがをにへとも]/).pop();
    if (!t || t.length > 10) return null;
    if (/って|とは|というのは/.test(t)) return null;
    if (/(だね|だよ|ですよ|ますよ|よね|みたいなもの|みたいなこと)$/.test(t))
      return null;
    if (t.length < 2 && !/[一-龠ァ-ヶ]/.test(t)) return null;
    if (/[、。！？!?…\s]/.test(t)) return null;
    if (/^(私|わたし|僕|ぼく|あなた|今日|明日|昨日|今朝|今夜|来月|今月|去年|今年|来年|先月|普段|話|何|なに|誰|どこ|いつ|好き|楽しみ|こと|もの|やつ|ため|まだ|もう|心|気持ち|感じ)$/.test(t))
      return null;
    if (/(言われま|されま|です|ます|した|して|している|だった|でしょう|かな|かも|けど|けれど|たい|ない|れる|られる|する|なる|ある|いる|始めた|始める|終わった|続けた|出した|作った|行った|来た|見た|食べた|飲んだ)$/.test(t))
      return null;
    if (/^[ぁ-ん]{1,3}$/.test(t)) return null;
    if (/^(飼い|読み|書き|話し|行き|食べ|飲み|見|聞き|作り|買い)$/.test(t))
      return null;
    /* ます語幹の断片（焼けま／温めま）は実体ではない。
       くま・うま・さま のような短い名詞は除く。 */
    if (t.length >= 3 &&
        /(きま|しま|みま|りま|ちま|けま|めま|べま|てま|でま|ねま|れま|せま|げま|ぎま|にま|びま)$/.test(t))
      return null;
    if (/^(撮る|持つ|行く|来る|見る|食べる|飲む|する|なる|ある|いる|ハマってる|持ってて|撮るの)$/.test(t))
      return null;
    if (t.length <= 4 && /(読む|見る|聞く|行く|来る|する|なる|ある|いる|食べる|飲む|撮る|持つ)$/.test(t))
      return null;
    if (/(て|で)$/.test(t) && t.length > 2) return null;
    if (/^[んっ]/.test(t)) return null;
    if (!/[一-龠ァ-ヶ]/.test(t) && t.length < 3) return null;
    return t;
  }
  function safeEntityOf(state, text, skeletons, entities) {
    var scored = [];
    function add(raw, score, pos) {
      var t = cleanEntityCandidate(raw);
      if (!t) return;
      /* 安全主張の境界: 未知の長いひらがな列（あいうえお等）は
         実体として受け止めない。既知の好み・事実・話題なら可。 */
      if (/^[ぁ-ん]+$/.test(t) && t.length >= 5 &&
          !(state && ((state.facts && state.facts[t]) ||
                      (state.profile &&
                       state.profile.likes.indexOf(t) >= 0) ||
                      currentTopic(state) === t))) return;
      /* 長いひらがな列の途中から切り出した部分文字列
         （あいうえお -> いうえお）は実体ではない */
      if (/^[ぁ-ん]+$/.test(t) && typeof pos === 'number' && pos > 0 &&
          /[ぁ-ん]/.test(String(text || '').charAt(pos - 1))) return;
      var s = score + Math.min(pos || 0, 40) / 100;
      if (state && state.facts && state.facts[t]) s += 5;
      if (state && state.profile &&
          state.profile.likes.indexOf(t) >= 0) s += 5;
      if (state && currentTopic(state) === t) s -= 0.5;
      if (/(血圧|塩分|腰|肩|目|病院|整体|健康診断|疲れ|痛み)/.test(t)) s += 2;
      scored.push({ text: t, score: s });
    }
    (skeletons || []).forEach(function (skel) {
      if (!skel) return;
      ['ARG1', 'ARG0', 'ARG2'].forEach(function (r) {
        var v = skel.roles && skel.roles[r];
        /* 複合動詞の語幹（飼い／読み）は実体ではない */
        if (r === 'ARG0' && skel.parseWarnings &&
            skel.parseWarnings.indexOf('compound-verb-split') >= 0)
          return;
        if (v && v.text && !v.zero)
          add(v.text, v.case === 'を' || v.case === 'が' ? 3 : 2,
              String(text || '').indexOf(v.text));
      });
      Object.keys(skel.modifiers || {}).forEach(function (k) {
        var v = skel.modifiers[k];
        if (v && v.text && k !== 'time' && k !== 'manner')
          add(v.text, 1.5, String(text || '').indexOf(v.text));
      });
    });
    (entities || []).forEach(function (e) {
      add(e, 2, String(text || '').indexOf(e));
    });
    var src = String(text || '');
    /* 所有格の名詞句を先に拾う（雨の音が心に残ります -> 雨の音）。
       汎用走査だと「音が心」のような助詞跨ぎ候補に負ける。 */
    var possRe = /([一-龠ァ-ヶー]{1,6}の[一-龠ァ-ヶー]{1,8})(は|が|を|も|に|へ|で)/g;
    var pm;
    while ((pm = possRe.exec(src)) !== null) add(pm[1], 3.4, pm.index);
    var re = /([一-龠ァ-ヶーぁ-ん]{1,8}(?:の[一-龠ァ-ヶーぁ-ん]{1,6})?)(は|が|を|も|に|へ|で)/g;
    var m;
    while ((m = re.exec(src)) !== null)
      add(m[1], m[2] === 'を' || m[2] === 'が' ? 3.5 : 2.5, m.index);
    src.split(/[、。！？!?…]+/).forEach(function (seg, i) {
      add(seg, 2.5 + i, src.indexOf(seg));
    });
    if (!scored.length) return null;
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored[0].text;
  }
  /* 安全な平叙主張か（判定機修復を遮らない境界）。
     未知述語でも、疑問でなく、実体が取れる平叙文は受け止める。
     ただし実体が取れない／未知の長いひらがな列だけの文は
     安全とは言わず、聞き返しに回す。復唱の可否は echoSafe が別に見る。 */
  function isSafeAssert(state, text, skeletons, entities) {
    var src = String(text || '').trim();
    if (src.length < 4) return false;
    if (/[？?]$|ですか|ますか|何ですか|って何|とは何/.test(src)) return false;
    if (!/(ます|です|だ|心配|残ります|残る|好き|たい|ない|あります|います|れる|られる|い|よ|ね)$/
          .test(src.replace(/[。！!]+$/, ''))) return false;
    var entity = safeEntityOf(state, src, skeletons || [], entities || []);
    if (!entity) return false;
    if (/^(これ|それ|あれ|ここ|そこ|あそこ|話|こと|もの|感じ|心|気持ち)$/.test(entity))
      return false;
    return true;
  }
  function cleanDefinitionWord(word) {
    return String(word || '').trim()
      .replace(/^(話を戻すと|さっきの話だけど|ところで|さて)[、\s]*/, '')
      .replace(/^(あの|えっと|あ|ねえ)[、\s]*/, '')
      .replace(/[。！？!?…]+$/, '').trim();
  }
  function cleanDefinitionText(def) {
    return String(def || '').trim().replace(/^[…\s]+/, '')
      .replace(/(た|だ)、(?=[^、]{1,6}$)/, '$1')
      .replace(/[。…]+$/, '').trim();
  }
  /* 好みカテゴリ（次課題）: likes は文字列のまま保持し、カテゴリは
     推定する。「好きな食べ物」に味の属性（辛口）や巻・動物を
     答えない。未知カテゴリは断定せず、聞いていないと言う。 */
  var LIKE_CATEGORIES = [
    ['food', /(カレー|ラーメン|そば|うどん|寿司|すし|刺身|焼き魚|味噌汁|ごはん|ご飯|パン|ケーキ|まんじゅう|饅頭|湯豆腐|豆腐|ハンバーグ|パスタ|ピザ|サラダ|果物|りんご|みかん|いちご|食べ物|料理|朝ごはん|昼食|夕食)/],
    ['drink', /(コーヒー|紅茶|お茶|ほうじ茶|抹茶|ジュース|ビール|ワイン|日本酒|ココア|牛乳|ミルク|ソーダ|飲み物)/],
    ['animal', /(猫|犬|鳥|魚|ブラックバス|カピバラ|馬|うさぎ|動物)/],
    ['book', /(巻|物語|小説|漫画|マンガ|本|源氏|夕顔|若紫|桐壺)/],
    ['music', /(音楽|歌|曲|ピアノ|ギター|ジャズ|ロック|クラシック)/],
    ['movie', /(映画|アニメ|ドラマ)/],
    ['sport', /(釣り|サッカー|野球|テニス|スキー|スノーボード|登山|山登り|スポーツ|散歩)/],
    ['place', /(温泉|山|海|川|湖|公園|京都|沖縄|北海道|場所|星空|朝焼け|夕焼け|露天風呂)/],
    ['taste', /^(辛口|甘口|中辛|激辛|薄味|濃い味|甘い|辛い|酸っぱい)$/]
  ];
  function likeCategory(like, state) {
    var t = String(like || '').replace(/^[はがもを]+/, '');
    /* 学習時のカテゴリ文脈を保持する。文字列から推定できない好み
       （モンブラン／ルイボス／ポポー）でも、「食べ物では〜が好き」
       「好きな食べ物は〜です」の文脈で答えられる。 */
    if (state && state.profile && state.profile.likeCategories &&
        state.profile.likeCategories[t])
      return state.profile.likeCategories[t];
    for (var i = 0; i < LIKE_CATEGORIES.length; i++)
      if (LIKE_CATEGORIES[i][1].test(t)) return LIKE_CATEGORIES[i][0];
    return null;
  }
  var LIKE_CONTEXT_WORDS = {
    '食べ物': 'food', '料理': 'food', '果物': 'food', '野菜': 'food',
    '飲み物': 'drink', 'お茶': 'drink', '動物': 'animal', '魚': 'animal',
    '本': 'book', '巻': 'book', '物語': 'book', '音楽': 'music',
    '曲': 'music', '映画': 'movie', 'スポーツ': 'sport', '場所': 'place'
  };
  function likeContextCategory(text) {
    var src = String(text || '');
    var m = src.match(/好きな(食べ物|料理|果物|野菜|飲み物|動物|魚|本|巻|物語|音楽|曲|映画|スポーツ|場所)(?:は|なら|では)/) ||
            src.match(/^(食べ物|料理|果物|野菜|飲み物|動物|魚|本|巻|物語|音楽|曲|映画|スポーツ|場所)(?:では|なら|は|について)/);
    return m ? LIKE_CONTEXT_WORDS[m[1]] : null;
  }
  function partnerLikePlan(state, category) {
    var plan = { kind: 'partner-like-answer', category: category };
    if (category && !state.profile.likes.some(function (l) {
          return likeCategory(l, state) === category;
        }))
      plan.question = { expects: 'free',
        text: '好きな' + likeCategoryLabel(category) + 'は何？',
        meta: { auto: true, likeCategory: category, stage: 'like-answer' } };
    return plan;
  }
  /* 汎用名詞の好み（パン／本／映画等）は、具体的な好み
     （塩パン／あんパン）が既にある時は重複として入れない。
     具体形を後から覚えた時は汎用形を取り除く。汎用形だけの
     表明（「パンが好き」単独）はそのまま覚える。 */
  var GENERIC_LIKES = ['パン', '本', '映画', '音楽', '食べ物', '料理',
    '魚', '花', '車', '果物', '野菜', '飲み物', '動物', 'スポーツ',
    '場所', '歌', '曲', '物語'];
  function rememberLike(state, like, category) {
    var t = String(like || '').replace(/^[はがもを]+/, '').trim()
      .replace(/^(話を戻すと|ところで)[、\s]*/, '')
      .replace(/[。！？!?…]+$/, '').trim();
    if (!t || /^(話|こと|もの|感じ|ところ)$/.test(t) || /味$/.test(t))
      return null;
    if (GENERIC_LIKES.indexOf(t) >= 0 &&
        state.profile.likes.some(function (l) {
          return l !== t && l.length > t.length &&
            l.slice(-t.length) === t;
        }))
      return null; /* 具体形があるので汎用形は入れない */
    /* 修飾付きと素の形（温かいココア／ココア）は同じ好みとして
       長い方だけ残す。 */
    var longer = state.profile.likes.filter(function (l) {
      return l !== t && l.length > t.length &&
        l.slice(-t.length) === t;
    })[0];
    if (longer) t = longer;
    else if (state.profile.likes.indexOf(t) < 0)
      state.profile.likes.push(t);
    /* 具体形を覚えたら、末尾が一致する汎用形・素の形を落とす */
    state.profile.likes = state.profile.likes.filter(function (l) {
      return !(l !== t && t.length > l.length &&
               t.slice(-l.length) === l &&
               (GENERIC_LIKES.indexOf(l) >= 0 || l.length >= 2));
    });
    if (!state.profile.likeCategories) state.profile.likeCategories = {};
    var cat = category || likeCategory(t, state);
    if (cat) state.profile.likeCategories[t] = cat;
    return t;
  }
  function likeQuestionCategory(text) {
    var m = String(text || '').match(
      /好きな(食べ物|料理|飲み物|動物|魚|本|巻|物語|音楽|曲|映画|スポーツ|場所|もの|こと)/);
    if (!m) return null;
    return { '食べ物': 'food', '料理': 'food', '飲み物': 'drink',
             '動物': 'animal', '魚': 'animal', '本': 'book', '巻': 'book',
             '物語': 'book', '音楽': 'music', '曲': 'music',
             '映画': 'movie', 'スポーツ': 'sport', '場所': 'place' }[m[1]] ||
           null;
  }
  function likeCategoryLabel(cat) {
    return { food: '食べ物', drink: '飲み物', animal: '動物',
             book: '本や巻', music: '音楽', movie: '映画',
             sport: 'スポーツ', place: '場所' }[cat] || 'もの';
  }
  /* facts の部分一致想起（次課題3）: 言い淀み混入キー
     （あの湯豆腐）や部分名でも引ける。曖昧な複数一致は返さない。 */
  function findFactKey(state, word) {
    if (!state || !state.facts) return null;
    var keys = Object.keys(state.facts);
    if (!keys.length) return null;
    var w = cleanDefinitionWord(word);
    if (w && state.facts[w]) return w;
    var cleaned = keys.filter(function (k) {
      return cleanDefinitionWord(k) === w;
    });
    if (cleaned.length === 1) return cleaned[0];
    if (!w || w.length < 2) return null;
    var partial = keys.filter(function (k) {
      var ck = cleanDefinitionWord(k);
      return ck.indexOf(w) >= 0 || w.indexOf(ck) >= 0;
    });
    return partial.length === 1 ? partial[0] : null;
  }
  function findFactKeyInText(state, text) {
    if (!state || !state.facts) return null;
    var hits = Object.keys(state.facts).filter(function (k) {
      var ck = cleanDefinitionWord(k);
      return ck.length >= 2 && String(text || '').indexOf(ck) >= 0;
    }).sort(function (a, b) {
      return cleanDefinitionWord(b).length - cleanDefinitionWord(a).length;
    });
    return hits[0] || null;
  }
  function present(state, text, source, skel) {
    if (Skeleton.stripDiscoursePrefix)
      text = Skeleton.stripDiscoursePrefix(text);
    var item = { text: text, turn: state.turn, source: source,
      skeleton: skel ? clone(skel) : null,
      entities: entitiesOf(skel), canonical: canonicalOf(skel),
      superseded: false };
    state.ungrounded.push(item);
    if (source === 'user' && skel && skel.act !== 'question') {
      var place = (skel.modifiers && skel.modifiers.place &&
                   skel.modifiers.place.text) ||
        (skel.predicate && skel.predicate.frame === 'go' &&
         skel.roles && skel.roles.ARG2 && skel.roles.ARG2.text) ||
        ((String(text).match(/([^、。\s]+?)(?:に|へ)(?:行きました|行った)/) || [])[1]);
      var time = skel.modifiers && skel.modifiers.time
        ? skel.modifiers.time.text
        : (/昨日/.test(text) ? '昨日' : /今日/.test(text) ? '今日' : null);
      if (place && time && !/^(話|こと)$/.test(place)) {
        if (!state.episodicPlaces) state.episodicPlaces = [];
        state.episodicPlaces = state.episodicPlaces.filter(function (p) {
          return p.time !== time;
        });
        state.episodicPlaces.push({ place: place, time: time,
                                    turn: state.turn });
        if (state.episodicPlaces.length > 12)
          state.episodicPlaces.splice(0,
            state.episodicPlaces.length - 12);
      }
    }
    return item;
  }
  function acceptGround(state, source) {
    /* 相手の ack/answer は直近2ターン以内の相手側命題だけを受容 */
    var moved = 0;
    state.ungrounded = state.ungrounded.filter(function (it) {
      if (it.source !== source && state.turn - it.turn <= 2) {
        state.commonGround.push(it); moved++; return false;
      }
      return true;
    });
    return moved;
  }
  function expireGround(state, effects) {
    state.ungrounded = state.ungrounded.filter(function (it) {
      if (state.turn - it.turn > 5) {
        effects.push({ type: 'grounding-expired', text: it.text }); return false;
      }
      return true;
    });
  }
  /* --- 共通基盤の読み取りクエリ（ギャップ1） --- */
  function recentGround(state, n) {
    return state.commonGround.filter(function (g) { return !g.superseded; })
      .slice(-(n || 3));
  }
  function findGround(state, q) {
    var hits = state.commonGround.filter(function (g) {
      if (g.superseded) return false;
      if (g.skeleton && g.skeleton.act === 'question') return false;
      if (/[？?]$|覚えていますか|何ですか/.test(String(g.text || ''))) return false;
      if (q.entity && g.entities.indexOf(q.entity) < 0) return false;
      if (q.frame && (!g.skeleton || g.skeleton.predicate.frame !== q.frame)) return false;
      return true;
    });
    return hits.length ? hits[hits.length - 1] : null;
  }
  /* 要約材料の選択（次課題5）: 直近3件の機械的列挙ではなく、
     話題・好み・教示・訂正に関係する命題を、重複と
     名前紹介・話題提案・質問・断片原文を除いて選ぶ。 */
  function summaryMaterial(state) {
    /* 受容済み共通基盤を優先しつつ、まだ受容されていない相手の
       提示命題も要約材料にする（断片会話では受容が進まないため）。
       共通基盤そのものの意味は変えない。 */
    var live = state.commonGround.filter(function (g) { return !g.superseded; })
      .concat((state.ungrounded || []).filter(function (g) {
        return g.source === 'user';
      }).map(function (g) {
        return Object.assign({}, g, { ungrounded: true });
      }));
    var topic = currentTopic(state);
    var seen = {};
    var scored = [];
    live.forEach(function (g, idx) {
      var text = String(g.text || '').trim();
      if (!text) return;
      if (/^(「.+」の話|何の話|何話してた)/.test(text)) return;
      if (/(と申します|名前|よろしく|の話をいたしましょうか|の話をしよう|どんな話をしよう)/.test(text))
        return;
      if (state.profile.userName &&
          text.replace(/[、。…\s]/g, '') === state.profile.userName)
        return;
      if (g.skeleton && (g.skeleton.subtype === 'name' ||
          g.skeleton.subtype === 'identity'))
        return;
      if (state.profile.userName &&
          new RegExp('^' + state.profile.userName +
                     '(です|だよ|だ|さんです)').test(text))
        return;
      if (/[？?]$/.test(text)) return;
      if (/(覚えていますか|覚えてる|何だっけ|好きなものは何)/.test(text))
        return;
      if (g.skeleton && g.skeleton.predicate &&
          g.skeleton.predicate.frame === 'remember') return;
      var key = g.canonical || text.replace(/[\s、。…]/g, '');
      if (seen[key]) return;
      seen[key] = true;
      /* 直近性を強め、話題・好み・教示ボーナスは合計に上限を付ける。
         上限が無いと「山小屋のカレー」のような好み＋話題の命題が
         要約のたびに選ばれ、直近の訂正・出来事が落ちる。 */
      var score = 3 * idx / Math.max(1, live.length) -
        (g.ungrounded ? 0.5 : 0);
      var ents = (g.entities || []).map(cleanEntityCandidate).filter(Boolean);
      var bonus = 0;
      if (topic && (text.indexOf(topic) >= 0 || ents.indexOf(topic) >= 0))
        bonus += 1;
      state.topicStack.forEach(function (t) {
        if (text.indexOf(t.topic) >= 0) bonus += 0.3;
      });
      state.profile.likes.forEach(function (like) {
        if (text.indexOf(like) >= 0) bonus += 0.6;
      });
      Object.keys(state.facts).forEach(function (w) {
        if (text.indexOf(cleanDefinitionWord(w)) >= 0) bonus += 0.6;
      });
      score += Math.min(bonus, 1.2);
      if (g.corrected) score += 2;
      if (g.skeleton && echoSafe(g.skeleton)) score += 0.5;
      if (g.skeleton && g.skeleton.act === 'teach') score += 0.5;
      if (/…$/.test(text) || text.length < 5) score -= 1;
      if (text.length > 42) score -= 1;
      /* 意味的重複キー: facts語・likes・話題・実体が本文に現れる
         もの。要約文が「ケルンのこと」と「ケルンが頼りだ」に
         なっても同じ中心実体として重複排除する。 */
      var salient = ents.slice();
      Object.keys(state.facts).forEach(function (w) {
        var cw = cleanDefinitionWord(w);
        if (cw.length >= 2 && text.indexOf(cw) >= 0 &&
            salient.indexOf(cw) < 0) salient.push(cw);
      });
      state.profile.likes.forEach(function (like) {
        var cl = String(like).replace(/^[はがもを]+/, '');
        if (cl.length >= 2 && text.indexOf(cl) >= 0 &&
            salient.indexOf(cl) < 0) salient.push(cl);
      });
      state.topicStack.forEach(function (t) {
        if (t.topic && t.topic.length >= 2 &&
            text.indexOf(t.topic) >= 0 &&
            salient.indexOf(t.topic) < 0) salient.push(t.topic);
      });
      scored.push({ item: g, score: score, idx: idx, entities: ents,
                    salient: salient });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    var chosen = [], usedEntities = {};
    /* 実体の重なる材料は後回しにして、要約の話題を散らす。
       訂正材料だけは重なっても優先する。 */
    [false, true].forEach(function (allowOverlap) {
      scored.forEach(function (s) {
        if (chosen.length >= 3 || chosen.indexOf(s) >= 0) return;
        var overlap = (s.salient || s.entities).some(function (e) {
          return e && e.length >= 2 && usedEntities[e];
        });
        if (overlap && !allowOverlap && !s.item.corrected) return;
        chosen.push(s);
        (s.salient || s.entities).forEach(function (e) {
          if (e && e.length >= 2) usedEntities[e] = true;
        });
      });
    });
    return chosen.sort(function (a, b) { return a.idx - b.idx; })
      .map(function (s) { return s.item; });
  }
  function groundSummary(state) { return summaryMaterial(state); }
  function summaryTextOf(state, item) {
    var gen = safeGenerate(item.skeleton, null);
    if (gen) return gen;
    var text = String(item.text || '').trim()
      .replace(/^(話を戻すと|さっきの話だけど|えっと|あのね|あの|あ|ねえ)[、\s]*/, '')
      .replace(/[。…]+$/, '').trim();
    /* 断片原文はそのまま列挙せず、安全な実体の言及に整える */
    if (/…|、/.test(item.text) || text.length < 8 ||
        (item.skeleton && item.skeleton.parseWarnings &&
         item.skeleton.parseWarnings.some(function (w) {
           return ['honorific-nominal-object', 'connective-copula',
                   'wh-as-assert'].indexOf(w) >= 0;
         }))) {
      var ent = safeEntityOf(state, item.text, [item.skeleton],
                             item.entities || []);
      if (ent) return ent + 'のこと';
    }
    return text;
  }
  function lastMentioned(state, entity) {
    var t = null;
    state.history.forEach(function (h) {
      if (h.entities && h.entities.indexOf(entity) >= 0) t = h.turn;
    });
    return t;
  }
  function resolveZero(state) {
    if (state.working.entities.length)
      return { entity: state.working.entities[state.working.entities.length - 1],
               confidence: 0.8 };
    var g = recentGround(state, 1)[0];
    if (g && g.skeleton && g.skeleton.roles.ARG1 && g.skeleton.roles.ARG1.text)
      return { entity: g.skeleton.roles.ARG1.text, confidence: 0.65 };
    return null;
  }
  function pendingObligation(state) {
    var open = state.obligations.filter(function (o) { return o.status === 'open'; });
    return open.length ? open[open.length - 1] : null;
  }
  function addObligation(state, ob) {
    ob.id = nextId++; ob.sinceTurn = state.turn; ob.attempts = 0;
    ob.unaddressed = 0; ob.status = 'open';
    ob.expiresTurn = ob.expects === 'definition' ? null : state.turn + 6;
    state.obligations.push(ob);
    return ob;
  }
  function discharge(state, ob, effects, how) {
    ob.status = 'done';
    effects.push({ type: 'obligation-discharged', id: ob.id,
                   expects: ob.expects, how: how || 'answer' });
  }
  function expireObligations(state, effects) {
    state.obligations.forEach(function (ob) {
      if (ob.status === 'open' && ob.expiresTurn !== null &&
          state.turn > ob.expiresTurn) {
        ob.status = 'expired';
        effects.push({ type: 'obligation-expired', id: ob.id, expects: ob.expects });
      }
    });
  }

  /* ================= 話題スタック =================
     会話には話題スタックが必要：今の話題と前に話していた話題を
     分けて持ち、転換で積み、戻り発話で降りる。working.lastTopic
     は互換のため先頭と同期する派生値。 */
  var TOPIC_STACK_MAX = 8;
  function currentTopic(state) {
    var t = state.topicStack[state.topicStack.length - 1];
    return t ? t.topic : null;
  }
  function syncTopic(state) {
    state.working.lastTopic = currentTopic(state);
    return state.working.lastTopic;
  }
  function pushTopic(state, topic, opts, effects) {
    opts = opts || {};
    topic = cleanTopicName(topic);
    if (!topic || !isTopicKeyword(topic)) return null;
    var top = state.topicStack[state.topicStack.length - 1];
    if (top && top.topic === topic) {
      top.lastTurn = state.turn;
      (opts.entities || []).forEach(function (e) {
        if (top.entities.indexOf(e) < 0) top.entities.push(e);
      });
      return top;
    }
    /* 既にスタック内にある話題への再言及は、新規pushでなく
       その話題を先頭へ戻す（return）。 */
    for (var i = 0; i < state.topicStack.length; i++) {
      if (state.topicStack[i].topic === topic) {
        var entry = state.topicStack.splice(i, 1)[0];
        entry.lastTurn = state.turn;
        state.topicStack.push(entry);
        state.topicHistory.push({ topic: topic, turn: state.turn,
                                  event: 'return' });
        if (effects) effects.push({ type: 'topic-return', topic: topic,
          stack: state.topicStack.map(function (t) { return t.topic; }) });
        syncTopic(state);
        return entry;
      }
    }
    var e2 = { topic: topic, sinceTurn: state.turn, lastTurn: state.turn,
      entities: (opts.entities || [topic]).slice(),
      kind: opts.kind || 'topic',
      parent: opts.kind === 'subtopic' && top ? top.topic : null };
    state.topicStack.push(e2);
    if (state.topicStack.length > TOPIC_STACK_MAX)
      state.topicStack.shift(); /* 最古は履歴にのみ残る */
    state.topicHistory.push({ topic: topic, turn: state.turn,
      event: e2.kind === 'subtopic' ? 'subtopic' : 'push' });
    if (effects) effects.push({ type: e2.kind === 'subtopic'
        ? 'topic-subtopic' : 'topic-push', topic: topic,
      parent: e2.parent,
      stack: state.topicStack.map(function (t) { return t.topic; }) });
    syncTopic(state);
    return e2;
  }
  function popTopic(state, effects) {
    if (state.topicStack.length < 2) return null;
    var popped = state.topicStack.pop();
    state.topicHistory.push({ topic: popped.topic, turn: state.turn,
                              event: 'pop' });
    var now = state.topicStack[state.topicStack.length - 1];
    now.lastTurn = state.turn;
    if (effects) effects.push({ type: 'topic-pop', popped: popped.topic,
      topic: now.topic,
      stack: state.topicStack.map(function (t) { return t.topic; }) });
    syncTopic(state);
    return now;
  }
  /* 戻り発話: 「話を戻すと」「さっきの話」「Xの話に戻ろう」等。
     名指しがあればその話題へ（スタック内は部分一致でも拾い、
     スタックに無くても名指しされた話題へ戻る＝push して先頭へ）、
     無ければ1段降りる。戻り値: undefined=戻り発話でない /
     null=名指しなし / 文字列=名指しの話題。 */
  var TOPIC_RETURN = /(話を戻|話に戻|さっきの話|前の話|元の話|もとの話|話は戻)/;
  function topicReturnTarget(state, text) {
    if (!TOPIC_RETURN.test(text)) return undefined;
    /* 「話を戻すと、<実質内容>」は戻り宣言＋本題。本題を飲み込んで
       topic-return だけにしない（知識教師ラリーで想起・定義が
       15回消えた）。純粋な戻り発話だけをここで扱い、内容付きは
       通常経路で処理する。 */
    var prefixed = text.match(
      /^(?:話を戻すと|さっきの話だけど|前の話だけど|元の話に戻ると)[、,]\s*(.+)$/);
    if (prefixed && prefixed[1].replace(/[。．.!！?？\s]/g, '').length >= 4)
      return undefined;
    var named = text.match(/(?:^|[、。\s])([^\s、。！？!?]+?)の話に戻/) ||
                text.match(/(?:^|[、。\s])([^\s、。！？!?]+?)に戻(?:ろう|るけど|って|ります)/);
    if (named) {
      var x = cleanTopicName(named[1].replace(/^(あ|ねえ|じゃあ)[、\s]*/, ''));
      if (x && !/^(さっき|前|元|もと|その|この)$/.test(x)) {
        for (var i = state.topicStack.length - 1; i >= 0; i--) {
          var t = state.topicStack[i].topic;
          if (t && (t === x || t.indexOf(x) >= 0 || x.indexOf(t) >= 0))
            return t;
        }
        return x; /* 名指しされた話題へ戻る（未pushでも積んで戻る） */
      }
    }
    for (var j = state.topicStack.length - 1; j >= 0; j--) {
      var t2 = state.topicStack[j].topic;
      if (t2 && text.indexOf(t2) >= 0) return t2;
    }
    return null; /* 名指しなし = 1段戻る */
  }
  /* 小話題か転換か。実体の新しさだけでは話題転換ではない
     （主張のたびに積むとスタックが汚れる）。push するのは
     明示的な転換（ところで／話は変わるけど／そういえば／Xの話／
     Xについて）と、現在話題に言及した上での新しい焦点（小話題）
     だけ。断片文そのものは話題として積まない（下の
     cleanTopicKeyword / isTopicKeyword が門番）。 */
  function cleanTopicName(t) {
    return String(t || '').trim()
      .replace(/^(話を戻すと|さっきの話だけど|ところで|さて|あのね|えっと|そういえば|あ)[、\s]*/, '')
      .replace(/^(今日|明日|昨日|今朝|今夜)は/, '')
      .replace(/^[はがをにへと]/, '')
      .replace(/^の/, '')
      .replace(/の話$/, '').trim();
  }
  /* 話題キーワードの正規化: 言い淀み・文末の曖昧化を落とし、
     「旅行の話…かな」->「旅行」、「今日は天気」->「天気」。 */
  function cleanTopicKeyword(value) {
    if (!value) return null;
    var v = String(value).trim()
      .replace(/^(じゃあ|えっと|うーん|あのね|あの|あ|ねえ|そういえば)[、\s]*/, '')
      .replace(/[。．.!！?？…]+$/, '')
      .replace(/(…|、)?(かな|かも|だよ|です|だ)$/, '')
      .replace(/(の話|について)$/, '')
      .replace(/^(今日|明日|昨日|今朝|今夜)は/, '')
      .trim();
    return v || null;
  }
  /* 話題として積める形か。文そのもの（読点・訂正・述語終わり・
     長すぎる断片）は積まない。キーワード抽出できた場合のみ。 */
  function isTopicKeyword(value) {
    if (!value) return false;
    var v = String(value).trim();
    if (!v || v.length > 16) return false;
    if (/[、。！？!?…]/.test(v)) return false;
    if (/じゃなくて|ではなく|違う|ちがう/.test(v)) return false;
    /* 時間語・談話動詞・汎用語は話題ではない
       （昨夜／戻す／話 がスタックに積まれた知識教師ラリー） */
    if (/^(今日|明日|昨日|昨夜|今朝|今夜|今晩|来月|今月|先月|先週|来週|去年|今年|来年|普段|さっき|あとで|朝|夜|話|こと|もの|感じ|ところ|戻す|戻る|話す|言う|思う|好き|楽しみ)$/.test(v))
      return false;
    if (/^(話を戻す|話に戻る)/.test(v)) return false;
    /* 様態・属性の断片は話題ではない（冷たくて気持ち／黒糖味） */
    if (/(くて|て気持ち|てうれしい|て楽しい)/.test(v)) return false;
    if (/味$/.test(v)) return false;
    if (/^(辛口|甘口|濃口|薄口)$/.test(v)) return false;
    if (/^(気持ち|冷たい|暖かい|温かい|涼しい|暑い|寒い|うれしい|楽しい|忙しい|気持ちいい|美味しい|おいしい|すごい|大きい|小さい|新しい|古い|高い|安い|近い|遠い|明るい|暗い|強い|弱い|重い|軽い|広い|狭い|長い|短い|痛い|眠い|怖い|寂しい|懐かしい|柔らかい|正しい|甘い|辛い|苦い)$/.test(v))
      return false;
    if (/(て|で|した|します|ました|です|ます|だった|でしょう|かな|かも|かった|しい|くない|たい|する|している|けど|けれど)$/.test(v))
      return false;
    /* ます語幹断片（焼けま／温めま）は話題ではない */
    if (v.length >= 3 &&
        /(きま|しま|みま|りま|ちま|けま|めま|べま|てま|でま|ねま|れま|せま|げま|ぎま|にま|びま)$/.test(v))
      return false;
    if (/(は|が|を|に|へ|と|も)[^はがをにへとも]{2,}/.test(v) &&
        !/好きな/.test(v)) return false; /* 節の形をしている */
    return true;
  }
  var TOPIC_SHIFT_MARKER =
    /^(?:ところで|話は変わるけど|話は変わりますが|別の話だけど|そういえば|あ、そうだ)[、\s]*(.+)$/;
  function classifyTopicMove(state, text, entities) {
    entities = entities || [];
    var top = state.topicStack[state.topicStack.length - 1];
    var m = text.match(/^(.+?)の話を(?:いたしましょうか|しましょうか|しようか|しませんか|しましょう|しよう)/) ||
            text.match(/^(.+?)について(?:話|お話)/);
    if (m) {
      var t0 = cleanTopicKeyword(cleanTopicName(m[1]));
      if (t0 && isTopicKeyword(t0) && (!top || t0 !== top.topic))
        return { topic: t0, kind: 'topic', explicit: true };
      return null;
    }
    /* 明示転換マーカー: 後続節から話題候補を抽出して積む。
       「ところで、昨日のカレー美味しかった」-> カレー
       「話は変わるけど、猫を飼い始めた」-> 猫
       「そういえば来月、沖縄に行くの」-> 沖縄 */
    var sm = text.match(TOPIC_SHIFT_MARKER);
    if (sm) {
      var rest = sm[1];
      var cand = null;
      var pm = rest.match(/^(.+?)(?:の話|について)(?:を|は|、|$)/);
      if (pm) cand = cleanTopicKeyword(cleanTopicName(pm[1]));
      if (!cand || !isTopicKeyword(cand)) {
        /* 助詞（は/が/を/に/へ）を伴う実体を優先し、所有格の
           前半（昨日の）は落として後半を話題にする */
        var ents = entities.map(cleanTopicName).filter(function (e) {
          /* 猫のような1文字名詞も話題になる。文そのものの
             実体（義務解釈カードの値等）は長さと形で除く。 */
          return e && e.length >= 1 && e.length <= 10 &&
                 (e.length >= 2 || /[一-龠ァ-ヶ]/.test(e)) &&
                 isTopicKeyword(e) &&
                 !/^(今日|明日|昨日|来月|今月|私|ぼく|僕|あなた|話)$/.test(e);
        });
        cand = ents.filter(function (e) {
          return new RegExp(e + '(は|が|を|に|へ|も)').test(rest);
        })[0] || ents.filter(function (e) {
          /* 「猫を飼い始めた」の飼いは動詞語幹で話題ではない。
             を の直後に来る実体は述語側として除く。 */
          return rest.indexOf(e) >= 0 && rest.indexOf('を' + e) < 0;
        })[0] || null;
        if (!cand) {
          var nm = rest.match(/([^\s、。！？!?]{2,10}?)(?:は|が|を|に|へ|も)/);
          if (nm) cand = cleanTopicKeyword(
            cleanTopicName(nm[1].split('の').pop()));
        }
      }
      if (cand && isTopicKeyword(cand) && (!top || cand !== top.topic))
        return { topic: cand, kind: 'topic', explicit: true };
      return null;
    }
    if (!top) return null;
    /* 小話題: 現在話題に言及しつつ新しい焦点がある
       （例: 源氏物語では、夕顔の巻が好き -> 小話題「夕顔の巻」）。
       言及は独立した形に限る: 「仕事はパン職人です」の
       パンは複合語の一部で、話題パンへの言及ではない。
       属性名詞（仕事／趣味／名前等）も小話題として積まない。 */
    var mention = new RegExp(
      top.topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
      '(は|が|を|に|へ|で|も|と|の|について|、|。|$)');
    if (mention.test(text)) {
      var cand2 = entities.map(cleanTopicName).filter(function (e) {
        return e && e !== top.topic && e.length >= 2 && e.length <= 16 &&
               isTopicKeyword(e) &&
               !/^(仕事|趣味|名前|年齢|出身|職業|家族|予定|天気|今日|明日)$/.test(e) &&
               top.topic.indexOf(e) < 0 && e.indexOf(top.topic) < 0;
      })[0];
      if (cand2) return { topic: cand2, kind: 'subtopic' };
    }
    return null;
  }

  /* ================= ActMapper ================= */
  var REPAIR_PATTERNS = [/どういう意味/, /もう一回言って/, /もう一度言って/,
    /何て言った/, /なんて言った/, /^え[？?]?$/, /分からない.*意味/];
  var DECLINED = /分からない|わからない|知らない|しらない|覚えてない|秘密です|秘密だ|言えない|答えたくない|特にない|何もない|思いつかない/;
  var YES = /^(はい|うん|そう|そうです|そうだよ|うんうん|もちろん|いいよ)/;
  var NO = /^(いいえ|違う|ちがう|そうじゃない|いや)/;

  var NON_NAME = /元気|学生|会社員|疲れ|大丈夫|日本人|人間|ロボット|何|誰|好き|嫌い|仕事|今日|明日|昨日|よろしく|覚えて|です|ます/;
  function cleanName(c) {
    if (!c) return null;
    c = c.trim().replace(/^[…・\s]+/, '').replace(/(さん|くん|ちゃん)$/, '');
    /* particle-shaped kana inside a name （ひでき, はなこ, かえで)
       are part of the name, not particles: never trim on them */
    if (!c || c.length > 12 || NON_NAME.test(c)) return null;
    return c;
  }
  /* 「名前はX」の所有者区別: 猫の名前はモチ／うちの猫の名前は…は
     本人の名前ではない。直近文脈にペット等がいる場合の素の
     「名前はX」も本人の名前として読まない（文脈は呼び出し側が
     obligationContext で渡す）。既に本人の名前が分かっている場合、
     明示的な自己言及（私の名前は／呼んで／申します）でない
     「名前はX」で上書きしない。 */
  var OTHER_NAME_OWNER = /^(?!私|ぼく|僕|わたし)(.+?)の名前は/;
  function extractName(text, skeletons, context) {
    skeletons = skeletons || [];
    context = context || {};
    if (OTHER_NAME_OWNER.test(text)) return null;
    var explicitSelf = /私の名前は|わたしの名前は|ぼくの名前は|僕の名前は|呼んで|申します|申す/.test(text);
    var bareNameForm = /(?:^|[、。\s])名前は/.test(text) && !explicitSelf;
    if (bareNameForm && (context.otherNameContext ||
        (context.userName && text.indexOf(context.userName) < 0)))
      return null;
    /* 丁寧・古風な名乗り: 「咲琴と申します」= 咲琴 + と申します */
    var m = text.match(/(?:^|[、。\s])([^\s、。！？!?]{1,12}?)(?:と|って)(?:申します|申す|言います|いいます|申しておりました)/);
    if (m && cleanName(m[1])) return cleanName(m[1]);
    /* 断片形の名乗り: 「あの、名前…ミオ」「名前は…ミオです」 */
    m = text.match(/(?:^|[、。\s])(?:あの[、\s]*)?名前(?:は)?[…・、\s]+([^\s、。！？!?…]{1,12}?)(?:です|だよ|だ)?[。！!]?$/);
    if (m && cleanName(m[1])) return cleanName(m[1]);
    m = text.match(/(?:私の名前は|名前は|私は|ぼくは|わたしは|僕は)\s*[…・\s]*([^\s、。！？!?…]+?)(?:[、。\s]*(?:です|だよ|だ|よろしく(?:お願いします)?|覚えて(?:ね|ください)?|と呼んで|って呼んで)|[、。！？!?]*$)/);
    if (m && cleanName(m[1])) return cleanName(m[1]);
    m = text.match(/^([^\s、。！？!?]{2,12}?)(?:と|って)呼んで/);
    if (m && cleanName(m[1])) return cleanName(m[1]);
    for (var i = 0; i < skeletons.length; i++) {
      var s = skeletons[i];
      if ((s.subtype === 'name' || s.subtype === 'identity') &&
          s.roles.ARG1 && cleanName(s.roles.ARG1.text) &&
          !(s.roles.ARG0 && /の名前$/.test(s.roles.ARG0.text) &&
            !/^(私|ぼく|僕|わたし)の名前$/.test(s.roles.ARG0.text)))
        return cleanName(s.roles.ARG1.text);
    }
    /* bare name answer （ひできだよ / ひできさん / ヒデキ):
       only consulted in name contexts by callers.
       社交行為の同居（「サクラです。よろしくね」）では挨拶文を
       落としてから読む。名前義務中は挨拶より名前が先に立つ。 */
    var t2 = text.replace(/^(よろしく(?:お願いします)?|はじめまして)[、。\s]*/, '')
                 .replace(/[。！!]\s*(よろしく.*|はじめまして.*)$/, '');
    m = t2.match(/^([ぁ-んァ-ヶ一-龠]{2,12}?)(?:さん|くん|ちゃん)?(?:だよ|です|だ)?[。！!]?$/);
    if (m && cleanName(m[1])) return cleanName(m[1]);
    return null;
  }
  /* 義務解釈に渡す文脈: 既知の名前と、直近の相手発話に
     ペット等の「他者の名前」文脈があるか。 */
  function obligationContext(state) {
    var recent = (state.history || []).filter(function (h) {
      return h.speaker === 'user';
    }).slice(-2).map(function (h) { return h.text; }).join(' ');
    return {
      userName: state.profile ? state.profile.userName : null,
      otherNameContext: /猫|犬|ペット|飼い|飼って|子供|子ども|娘|息子/.test(recent) ||
        /猫|犬|ペット/.test(currentTopic(state) || ''),
    };
  }
  /* 質問形の定義は教示ではない: 「Xとは何ですか」「モチって何」
     「覚えていますか。Xとは何ですか」を facts に学習しない。
     疑問詞補部・文境界を含む語・質問文末を除外する。 */
  var WH_DEF = /^(何|なに|誰|だれ|どこ|いつ|なぜ|どうして|どう|いくつ)(です|だ|ですか|だか)?[？?]?$/;
  function isQuestionDefinition(word, def) {
    if (!word || !def) return true;
    if (/[。！？!?]/.test(word)) return true;
    if (WH_DEF.test(String(def).trim())) return true;
    if (/(ですか|ますか|でしょうか)[？?]?$/.test(String(def).trim())) return true;
    /* 教示誤学習の境界は骨格側と共有する（節の飲み込み・比喩・
       評価だけの補部は定義として学習しない）。 */
    if (Skeleton.plausibleDefinition &&
        !Skeleton.plausibleDefinition(word, def)) return true;
    return false;
  }
  function definitionOf(text, skeletons) {
    skeletons = skeletons || [];
    for (var i = 0; i < skeletons.length; i++) {
      var s = skeletons[i];
      if (s.act !== 'question' && s.predicate &&
          s.predicate.frame === 'copula' &&
          s.roles.ARG0 && s.roles.ARG1 && s.roles.ARG0.text &&
          s.roles.ARG1.text && s.subtype === 'definition' &&
          !isQuestionDefinition(cleanDefinitionWord(s.roles.ARG0.text),
                                cleanDefinitionText(s.roles.ARG1.text)))
        return { word: cleanDefinitionWord(s.roles.ARG0.text),
                 def: cleanDefinitionText(s.roles.ARG1.text) };
    }
    /* 文ごとに見る（前文の「覚えていますか。」を語に混ぜない） */
    var sentences = String(text || '').split(/[。！？!?]+/)
      .map(function (x) { return x.trim(); }).filter(Boolean);
    for (var j = 0; j < sentences.length; j++) {
      var m = sentences[j].match(/^(.+?)(?:とは|というのは)[、\s]*(.+?)(?:だよ|です|だ|のこと)?$/);
      if (!m) continue;
      var word = cleanDefinitionWord(m[1]);
      var def = cleanDefinitionText(m[2]);
      if (isQuestionDefinition(word, def)) {
        var tail = word.split(/[、。]/).pop().split(/[はがをにへでと]/).pop();
        if (tail && tail !== word && !isQuestionDefinition(tail, def))
          return { word: tail, def: def };
        continue;
      }
      return { word: word, def: def };
    }
    return null;
  }

  /* ================= 義務優先の解釈 =================
     義務発生中、相手はその義務に答えてくれているかもしれない。
     その前提で解釈する：独立解析の前に、義務への答えとしての
     解析（キーワード／断片／固有名詞抽出／丁寧・古風な言い回し）を
     試み、確信度を底上げする。失敗したら独立解析に落ちる。
     社交行為（ほめ・感謝など）だけでは義務は解消しない。 */
  var SOCIAL_ACTS = ['praise', 'scold', 'thanks', 'apology', 'greeting',
                     'farewell', 'ack'];
  function answerSkeleton(act, subtype, value, confidence, text, frame) {
    return { act: act, subtype: subtype || null, surface: text,
      predicate: { lemma: frame || subtype || act,
                   frame: frame || subtype || act },
      roles: { ARG0: { text: '私', zero: true, id: 'speaker', class: 'person' },
               ARG1: { text: value, zero: false, id: 'x:' + value } },
      modifiers: {}, polarity: 'affirmative', confidence: confidence,
      obligationAnswer: true };
  }
  /* 「Xの話をいたしましょうか」= X + の話をいたしましょうか。
     話題は「の話」の前（X）。本筋は話題義務への答えとしての
     義務優先解釈（interpretObligationAnswer の topic 分岐）。 */
  function topicProposalOf(text) {
    text = text.replace(/^(ところで|さて|あのね)[、\s]*/, '');
    var m = text.match(/^(.+?)の話を(?:いたしましょうか|しましょうか|しようか|しませんか|しましょう|いたしましょう|しよう|したい)/) ||
            text.match(/^(.+?)について(?:話|お話)(?:を)?(?:いたしましょうか|しましょうか|しようか|しませんか|しましょう)/);
    return m ? m[1].trim() : null;
  }
  function interpretObligationAnswer(pending, text, skeletons, context) {
    if (!pending || !text) return null;
    skeletons = skeletons || Skeleton.analyze(text);
    context = context || {};
    var acts = skeletons.map(function (s) { return s.act; });
    /* 修復申告・訂正・辞退・無関係な質問は答えとして読まない */
    if (REPAIR_PATTERNS.some(function (p) { return p.test(text); }) ||
        /^(?:違う|ちがう|そうじゃなくて)/.test(text) ||
        DECLINED.test(text))
      return null;
    var socialOnly = acts.length && acts.every(function (a) {
      return SOCIAL_ACTS.indexOf(a) >= 0; });
    var m, value;
    switch (pending.expects) {
      case 'name': {
        value = extractName(text, skeletons, context);
        /* 名前義務中は、社交行為が同居しても名前を優先する
           （「サクラです。よろしくね」）。ただし社交行為だけの
           発話（ありがとう等）は名前として読まない。 */
        if (!value) return null;
        if (socialOnly && !/申します|申す|名前|です|だよ|呼んで/.test(text))
          return null;
        var explicit = /申します|申す|言います|いいます|名前は|呼んで/.test(text);
        return { expects: 'name', value: value,
          confidence: explicit ? 0.95 : 0.85,
          how: explicit ? 'name-formula' : 'name-answer',
          skeleton: answerSkeleton('assert', 'name', value,
                                   explicit ? 0.95 : 0.85, text, 'copula') };
      }
      case 'topic': {
        if (socialOnly) return null;
        /* 「源氏物語の話をいたしましょうか」= 話題「源氏物語」の提案 */
        value = cleanTopicKeyword(topicProposalOf(text));
        if (value && isTopicKeyword(value)) {
          return { expects: 'topic', value: value, confidence: 0.92,
            how: 'topic-proposal',
            skeleton: answerSkeleton('fragment', 'topic-answer', value,
                                     0.92, text, 'topic') };
        }
        if (acts.indexOf('fragment') >= 0) {
          /* 断片はキーワード抽出できた場合のみ話題として読む。
             文そのもの（「あ、違う、病院じゃなくて…整体」）は
             話題として積まない。 */
          value = cleanTopicKeyword(text);
          if (value && isTopicKeyword(value))
            return { expects: 'topic', value: value, confidence: 0.85,
              how: 'topic-keyword',
              skeleton: answerSkeleton('fragment', 'topic-answer', value,
                                       0.85, text, 'topic') };
        }
        if (acts.indexOf('assert') >= 0 || acts.indexOf('teach') >= 0) {
          var ents = entitiesOf(skeletons[0]);
          return { expects: 'topic', value: ents[0] || null,
            confidence: 0.7, how: 'topic-proposition',
            skeleton: skeletons[0] };
        }
        return null;
      }
      case 'choice': {
        var opts = pending.options || [];
        var hits = opts.filter(function (o) { return text.indexOf(o) >= 0; });
        if (!hits.length)
          hits = opts.filter(function (o) {
            return o.length >= 2 && text.length >= 2 &&
                   o.indexOf(text.replace(/[。！？!?]+$/, '')) >= 0; });
        if (!hits.length && /作る|つくる/.test(text) &&
            opts.join().indexOf('作る') >= 0) hits = ['自分で作る'];
        if (!hits.length && /お店|外食/.test(text) &&
            opts.join().indexOf('お店') >= 0) hits = ['お店'];
        if (!hits.length) return null;
        return { expects: 'choice', value: hits[0], matchedOption: hits[0],
          confidence: hits.length === 1 ? 0.92 : 0.75,
          how: 'choice-keyword',
          skeleton: answerSkeleton('fragment', 'choice-answer', hits[0],
                                   0.92, text, 'choice') };
      }
      case 'yesno': case 'confirm': case 'repair': {
        /* 確認義務では次点解釈のキーワード（場所／道具など）も答え */
        var meta = pending.meta || {};
        var labels = [];
        [meta.main, meta.alternative].forEach(function (s) {
          if (!s) return;
          Object.keys(s.modifiers || {}).forEach(function (k) {
            labels.push(k === 'place' ? '場所' : k === 'tool' ? '道具' : k);
          });
        });
        var hitLabel = labels.filter(function (l) {
          return text.indexOf(l) >= 0; })[0];
        if (hitLabel)
          return { expects: pending.expects, value: hitLabel,
            confidence: 0.9, how: 'confirm-keyword',
            skeleton: answerSkeleton('fragment', 'confirm-answer',
                                     hitLabel, 0.9, text, 'confirm') };
        if (/^(はい|ええ|うん|そうです|そうですね|その通り|もちろん|大丈夫です|いいですよ|お願いします)/.test(text))
          return { expects: pending.expects, value: 'yes', confidence: 0.92,
            how: 'yes-formula',
            skeleton: answerSkeleton('ack', 'yes-answer', 'はい', 0.92,
                                     text, 'yes') };
        if (/^(いいえ|違います|そうではありません|そうじゃない|いや|結構です)/.test(text))
          return { expects: pending.expects, value: 'no', confidence: 0.92,
            how: 'no-formula',
            skeleton: answerSkeleton('ack', 'no-answer', 'いいえ', 0.92,
                                     text, 'no') };
        return null;
      }
      case 'definition': {
        var def = definitionOf(text, skeletons);
        if (def) {
          var dsk = answerSkeleton('teach', 'definition', def.def, 0.92,
                                   text, 'copula');
          dsk.roles.ARG0 = { text: def.word, zero: false, id: 'x:' + def.word };
          return { expects: 'definition', value: def, confidence: 0.92,
            how: 'definition-formula', skeleton: dsk };
        }
        m = text.match(/^(.+?)(?:です|だよ|のこと)[。！]?$/);
        if (m && pending.meta && pending.meta.word &&
            !isQuestionDefinition(pending.meta.word, m[1].trim()))
          return { expects: 'definition',
            value: { word: pending.meta.word, def: m[1].trim() },
            confidence: 0.8, how: 'definition-fragment',
            skeleton: answerSkeleton('teach', 'definition', m[1].trim(),
                                     0.8, text, 'copula') };
        return null;
      }
      default: { /* free */
        /* free義務の緩さ対策: 明示的な話題転換・質問・社交行為は
           「詳細を聞かせて」への答えではない。秘密／特にない等は
           DECLINED 側で辞退として義務を解消する。 */
        if (socialOnly || acts.indexOf('question') >= 0) return null;
        if (/^(ところで|話は変わるけど|話は変わりますが|別の話だけど|関係ないけど|関係ない話だけど)[、\s]/.test(text))
          return null;
        if (/何の話|だっけ|ですか|ますか|[？?]$/.test(text)) return null;
        if (acts.indexOf('fragment') >= 0) {
          value = cleanTopicKeyword(text);
          if (value && (isTopicKeyword(value) ||
              (value.length >= 2 && cleanEntityCandidate(value))))
            return { expects: 'free', value: value, confidence: 0.85,
              how: 'free-keyword',
              skeleton: answerSkeleton('fragment', 'free-answer', value,
                                       0.85, text, 'free') };
          return null;
        }
        if (acts.some(function (a) {
              return ['assert', 'teach', 'emotion'].indexOf(a) >= 0; })) {
          var main = skeletons.filter(function (s) {
            return ['assert', 'teach', 'emotion'].indexOf(s.act) >= 0;
          })[0] || skeletons[0];
          if (!main || text.replace(/[。！？!?…\s]/g, '').length < 4)
            return null;
          return { expects: 'free', value: entitiesOf(main)[0] || null,
            confidence: 0.7, how: 'free-proposition',
            skeleton: main };
        }
        return null;
      }
    }
  }

  /* 答えの妥当性検証（ギャップ2）。純関数。
     義務優先の解釈が通れば、それが答えである。 */
  function validateAnswer(pending, skeletons, text, context) {
    if (!pending) return null;
    var interp = interpretObligationAnswer(pending, text, skeletons, context);
    if (interp)
      return { verdict: 'match', matchedOption: interp.matchedOption || null,
               confidence: interp.confidence, obligationFirst: true,
               value: interp.value, how: interp.how };	
    if (DECLINED.test(text)) return { verdict: 'declined' };
    skeletons = skeletons || Skeleton.analyze(text);
    var acts = skeletons.map(function (s) { return s.act; });
    /* 社交行為だけの発話は、どの義務への答えでもない
       （「ありがとう」が素の名前パターンに一致して名前義務を
       解消するような誤りを防ぐ）。ack の yesno 部分一致は除く。 */
    if (acts.length && acts.every(function (a) {
          return SOCIAL_ACTS.indexOf(a) >= 0; }) &&
        !(acts.indexOf('ack') >= 0 &&
          (pending.expects === 'yesno' || pending.expects === 'confirm')))
      return { verdict: 'unaddressed' };
    if (acts.indexOf('question') >= 0 || acts.indexOf('greeting') >= 0 ||
        acts.indexOf('farewell') >= 0)
      return { verdict: 'unaddressed' };
    /* topic/free obligations are discharged by a keyword/fragment
       or a proposition, not by a social act （すごいね / ありがとう
       does not answer 「どんな話をしようか？」) */
    if ((pending.expects === 'topic' || pending.expects === 'free') &&
        acts.some(function (a) {
          return ['praise', 'scold', 'thanks', 'apology'].indexOf(a) >= 0;
        }))
      return { verdict: 'unaddressed' };
    if (pending.expects === 'topic' && acts.indexOf('ack') >= 0 &&
        !acts.some(function (a) { return a === 'fragment' || a === 'assert'; }))
      return { verdict: 'unaddressed' };
    switch (pending.expects) {
      case 'choice': {
        var hits = (pending.options || []).filter(function (o) {
          return text.indexOf(o) >= 0;
        });
        if (hits.length === 1) return { verdict: 'match', matchedOption: hits[0] };
        if (hits.length > 1) return { verdict: 'partial', matchedOption: hits[0] };
        /* 選択肢の述語で答えた場合（自分で作る 等） */
        if (/作る|つくる/.test(text) && (pending.options || []).join().indexOf('作る') >= 0)
          return { verdict: 'match', matchedOption: '自分で作る' };
        if (/お店|外食/.test(text) && (pending.options || []).join().indexOf('お店') >= 0)
          return { verdict: 'match', matchedOption: 'お店' };
        return { verdict: 'mismatch' };
      }
      case 'yesno': case 'confirm': case 'repair':
        if (YES.test(text) || NO.test(text)) return { verdict: 'match' };
        if (acts.indexOf('ack') >= 0) return { verdict: 'partial' };
        return { verdict: 'mismatch' };
      case 'definition':
        return definitionOf(text, skeletons)
          ? { verdict: 'match' } : { verdict: 'partial' };
      case 'name':
        return extractName(text, skeletons, context)
          ? { verdict: 'match' } : { verdict: 'mismatch' };
      default: /* free: 義務優先解釈が通らなければ答えていない。
                  何を言っても match にしない（ISSUES 課題11）。 */
        return { verdict: 'unaddressed' };
    }
  }

  function mapActs(state, skeletons, text, pending) {
    var acts = [];
    /* 相手発の修復・訂正（ギャップ3）。yesno/confirm 義務中の
       「違う」は答え優先なので修復申告にしない。 */
    var answerFirst = pending && (pending.expects === 'yesno' ||
                                   pending.expects === 'confirm');
    if (!answerFirst && REPAIR_PATTERNS.some(function (p) { return p.test(text); }) &&
        state.working.lastOwn) {
      acts.push({ type: 'repair-request', text: text });
      return acts;
    }
    /* 訂正の言い回し拡充（PERSONA 課題4）:
       すみません、琵琶湖ではなく霞ヶ浦でした（謝罪＋対比）/
       あ、違う、病院じゃなくて…整体（自己修復＋断片）/
       違うのです、〜ではなく〜（従来）。
       素の対比（XではなくY）は、旧値が共通基盤・履歴にある場合
       だけ訂正として読む（「雨じゃなくて雪がいい」等の好み表明を
       誤って訂正にしないため）。 */
    var corrBody = text.replace(
        /^(話を戻すと|さっきの話だけど|ところで|さて)[、\s]*/, '')
      .replace(/^(すみません|ごめんなさい|ごめん|申し訳ありません)[、\s]*/, '');
    var corr = null, corrOld = null, corrNew = null;
    var mCorr = corrBody.match(
        /^(?:あ[、\s]*)?(?:違う|ちがう)(?:のです|んです|です|だ)?[、\s]*(.+)$/) ||
      corrBody.match(/^そうじゃなくて[、\s]*(.+)$/);
    if (mCorr) corr = mCorr[1];
    else {
      var mBare = corrBody.match(/^(.+?)(?:ではなく|じゃなくて|じゃなく)[、\s…]*(.+)$/);
      if (mBare) {
        var oldV = mBare[1].replace(/^(昨日|今日|明日|今朝|今夜)は/, '').trim();
        var knownOld = state.commonGround.concat(state.ungrounded).some(
            function (g) {
              return !g.superseded && g.text.indexOf(oldV) >= 0;
            }) ||
          state.history.some(function (h) {
            return h.speaker === 'user' && h.text.indexOf(oldV) >= 0;
          });
        if (knownOld || corrBody !== text) {
          corr = corrBody; corrOld = oldV; corrNew = mBare[2];
        }
      }
    }
    if (corr && !answerFirst) {
      if (!corrOld) {
        var mIn = corr.match(/(.+?)(?:ではなく|じゃなくて|じゃなく)[、\s…]*(.+)$/);
        if (mIn) {
          corrOld = mIn[1].replace(/^(昨日|今日|明日|今朝|今夜)は/, '').trim();
          corrNew = mIn[2];
        }
      }
      var inner = Skeleton.analyze(corr);
      acts.push({ type: 'correction', text: text, inner: inner,
                  oldValue: corrOld, newValue: corrNew,
                  definition: definitionOf(corr, inner),
                  name: extractName(corr, inner) ||
                        (corr.match(/じゃなくて\s*([^\s、。…]+)/) || [])[1] || null });
      return acts;
    }
    skeletons.forEach(function (s) {
      acts.push({ type: s.act, skeleton: s, text: s.surface || text });
    });
    /* 約束・申し出の表層パターン補完 */
    if (/てあげる|見せてあげる|あげるね|今度[^。]*?(持ってくる|持っていく|買ってくる|送る|見せる|連れて行く)(ね|よ)?$|持ってくるね|買ってくるね/.test(text) &&
        !acts.some(function (a) { return a.type === 'promise'; }))
      acts.push({ type: 'promise', text: text, skeleton: skeletons[0] });
    if (/てあげようか|手伝おうか/.test(text))
      acts.push({ type: 'offer', text: text, skeleton: skeletons[0] });
    if (/(ください|てほしい|お願い)/.test(text) &&
        !acts.some(function (a) { return a.type === 'request'; }))
      acts.push({ type: 'request', text: text, skeleton: skeletons[0] });
    return acts;
  }

  /* ================= Policy + Realizer ================= */
  var CAPABILITY = [
    { match: /静かに|黙って/, kind: 'quiet' },
    { match: /もっと話して|長く話して/, kind: 'chatty' },
    { match: /短く|簡潔/, kind: 'brief' },
    { match: /歌って/, kind: 'play' },
    { match: /数えて/, kind: 'count' },
    { match: /しりとり/, kind: 'shiritori' },
    { match: /覚えて/, kind: 'memorize' },
    { match: /教えて|説明して/, kind: 'explain' },
  ];

  /* 返答中の疑問文 -> 義務の推定。質問した以上、次の相手の言葉は
     その答えとして聞く（自己拘束）。 */
  function inferQuestion(reply, plan) {
    if (plan.kind === 're-ask') return null; /* 既存義務の再提示 */
    var qs = String(reply).match(/[^。！？!?]*[？?]/g) || [];
    if (!qs.length) return null;
    var q = qs[qs.length - 1].trim();
    var expects = /どんな話|何の話|何がいい|話をしようか/.test(q) ? 'topic'
      /* 「教えてくれる？」は自由回答の依頼で yesno ではない */
      : /てもいい|いい？|知ってる？/.test(q) ? 'yesno'
      : 'free';
    return { expects: expects, text: q,
             meta: { auto: true, planKind: plan.kind,
                     stage: plan.kind === 'topic-answer' ? 'detail' : null } };
  }

  /* Learned state (improvement loop): improvements as DATA, not code.
     opts.learned = { intake:{teachStrict,nameStrict}, groundCap,
       policy:{confirmThreshold, answerFromGround, followUpAfterAssert},
       lexicon:{nouns:{word:class}, predicates:[{lemma,frame,forms}]} }
     See IMPROVEMENT_LOOP.md. Absent learned = original behaviour. */
  /* Preset learned information (track B): improvements validated by the
     improvement loop on JDD holdout and transferred to RealPersonaChat
     (IMPROVEMENT_LOOP.md / RESPONSE_TEACHERS.md). teachStrict and
     confirmThreshold=0.5 were adopted by the improvement loop after
     the structural receive-assert plan made them viable (holdout
     coverage 34.7->36.1%, unmarked facts 35->0). Tradeoff: unmarked
     definitions in direct chat are received as assertions, not
     learned; marked definitions (〜とは) still teach. Provenance:
     learned-state.json v1 + loop delta 2026-12-30 + groundCap.
     opts.learned overrides/merges over this preset; pass
     opts.learned=false for original behaviour (tests/baselines). */
  var PRESET_LEARNED = {
    version: 2,
    intake: { nameStrict: true, teachStrict: true },
    policy: { answerFromGround: true, confirmThreshold: 0.5 },
    groundCap: 30,
    lexicon: { nouns: {}, predicates: [] },
  };
  function mergeLearned(override) {
    if (override === false) return {};
    var base = clone(PRESET_LEARNED);
    if (!override) return base;
    ['intake', 'policy'].forEach(function (k) {
      Object.keys(override[k] || {}).forEach(function (key) {
        base[k][key] = override[k][key];
      });
    });
    if (override.groundCap != null) base.groundCap = override.groundCap;
    if (override.lexicon) base.lexicon = override.lexicon;
    return base;
  }
  var appliedLexicon = {};
  function applyLearnedLexicon(learned) {
    var lx = (learned && learned.lexicon) || {};
    Object.keys(lx.nouns || {}).forEach(function (w) {
      Skeleton.learnWordClass(w, lx.nouns[w]);
    });
    (lx.predicates || []).forEach(function (p) {
      if (appliedLexicon[p.lemma]) return;
      appliedLexicon[p.lemma] = true;
      Skeleton.registerFrame({ lemma: p.lemma, frame: p.frame || 'learned',
        forms: p.forms || [p.lemma] });
    });
  }

  function createController(opts) {
    opts = opts || {};
    var state = opts.state || createState();
    var onSave = opts.onSave || function () {};
    var learnedCfg = mergeLearned(opts.learned);
    var intake = learnedCfg.intake || {};
    var policyCfg = learnedCfg.policy || {};
    applyLearnedLexicon(learnedCfg);

    function bump(d) {
      Object.keys(d).forEach(function (k) {
        state.stats[k] = clamp(state.stats[k] + d[k], 0, 100);
      });
    }
    function styleOf() {
      return { warmth: state.stats.affection / 100,
               energy: state.stats.energy,
               joy: state.stats.mood >= 75,
               distress: state.stats.mood <= 35 };
    }

    /* opts.injected (judges ensemble): {card, skeletons, combined,
       votes, ambiguous} — the voted card IS the interpretation;
       the user utterance is not re-parsed internally. RepairJudge /
       ambiguity signals in the injection drive clarification. */
    function userTurn(rawText, opts) {
      opts = opts || {};
      var injected = opts.injected || null;
      var text = String(rawText || '').trim();
      state.turn++; state.profile.exchanges++;
      /* energy は毎ターン減らさない。長時間ラリー後半に誘いが
         一律辞退になるため、3ターンに1回だけ減らし下限を残す。 */
      bump({ energy: state.turn % 3 === 0 ? -1 : 0, curiosity: 1 });
      var effects = [];
      expireObligations(state, effects);
      expireGround(state, effects);

      var parsed = Parser.parse(text);
      var skeletons;
      if (injected && injected.skeletons && injected.skeletons.length)
        skeletons = clone(injected.skeletons);
      else if (injected && injected.card)
        skeletons = [clone(injected.card)];
      else
        skeletons = Skeleton.analyze(text);
      var repairVote = injected && (injected.votes || []).filter(function (v) {
        return v.judge === 'RepairJudge'; })[0];
      var judgeRepair = !!(repairVote && repairVote.label === 'repair');
      var judgeAmbiguous = !!(injected && injected.combined &&
                              injected.combined.ambiguous);
      if (injected) effects.push({ type: 'judge-injected',
        act: injected.combined ? injected.combined.act : skeletons[0].act,
        repair: judgeRepair, ambiguous: judgeAmbiguous });
      var pending = pendingObligation(state);
      /* 義務優先の解釈：開いた義務すべてに対して「答えとして」
         読めるか試し、最も強い解釈を採る（具体的な言い回しは
         汎用的な話題・自由義務より優先。埋もれた義務への答えも拾う）。
         通ればそのカードが解釈になり、独立解析は後段に回る。 */
      var interp = null, interpObligation = null;
      var context = obligationContext(state);
      /* 最新の義務が主。古い義務は、具体的な言い回し（確信度0.85以上）
         で答えている場合だけ拾う（汎用的な命題解釈が、最新義務への
         不一致を覆い隠さないため）。 */
      if (pending) {
        interp = interpretObligationAnswer(pending, text, skeletons, context);
        if (interp) interpObligation = pending;
      }
      if (!interp)
        state.obligations.filter(function (o) {
          return o.status === 'open' && o !== pending;
        }).forEach(function (ob) {
          var cand = interpretObligationAnswer(ob, text, skeletons, context);
          if (cand && cand.confidence >= 0.85 &&
              (!interp || cand.confidence > interp.confidence)) {
            interp = cand; interpObligation = ob;
          }
        });
      if (interp) {
        skeletons = [clone(interp.skeleton)].concat(skeletons.filter(function (s) {
          return s !== interp.skeleton;
        }));
        effects.push({ type: 'obligation-first-interpretation',
          expects: interp.expects, value: interp.value,
          confidence: interp.confidence, how: interp.how });
        /* 強い義務解釈は修復・曖昧の聞き返しより先に立つ */
        if (interp.confidence >= 0.85) {
          judgeRepair = false; judgeAmbiguous = false;
        }
      }
      var verdict = interp
        ? { verdict: 'match', matchedOption: interp.matchedOption || null,
            confidence: interp.confidence, obligationFirst: true,
            value: interp.value, how: interp.how }
        : validateAnswer(pending, skeletons, text, context);
      var acts = mapActs(state, skeletons, text, pending);
      var entities = [];
      skeletons.forEach(function (s) {
        entitiesOf(s).forEach(function (e) {
          if (entities.indexOf(e) < 0) entities.push(e);
        });
      });

      /* --- 義務への答え処理（自己拘束） --- */
      var answered = null;
      /* RepairJudge 発火時は「答えが悪い」のではなく「読めていない」。
         義務への mismatch として数えず、聞き返しへ回す（義務は残す）。 */
      var target = interpObligation || pending;
      if (judgeRepair && pending)
        effects.push({ type: 'obligation-suspended-repair', id: pending.id,
                       expects: pending.expects });
      if (target && verdict && !judgeRepair) {
        if (verdict.verdict === 'match' || verdict.verdict === 'partial' ||
            verdict.verdict === 'declined') {
          discharge(state, target, effects, verdict.verdict);
          answered = { obligation: target, verdict: verdict };
          acceptGround(state, 'user');
        } else if (verdict.verdict === 'mismatch') {
          target.attempts++;
          effects.push({ type: 'obligation-mismatch', id: target.id,
                         attempts: target.attempts });
          answered = { obligation: target, verdict: verdict };
        } else if (verdict.verdict === 'unaddressed') {
          target.unaddressed++;
          effects.push({ type: 'obligation-unaddressed', id: target.id,
                         streak: target.unaddressed });
        }
      }

      /* --- プロフィール・教示・訂正の取り込み --- */
      var name = (interp && interp.expects === 'name') ? interp.value
        : extractName(text, skeletons, context);
      var def = (interp && interp.expects === 'definition') ? interp.value
        : definitionOf(text, skeletons);
      /* 質問形の定義は学習しない（想起質問の誤学習防止）。
         既知の名前は、明示的な自己言及でない「名前はX」
         （猫の名前等）で上書きしない。 */
      if (def && isQuestionDefinition(def.word, def.def)) def = null;
      if (name && state.profile.userName &&
          name !== state.profile.userName &&
          !/私の名前は|わたしの名前は|呼んで|申します|申す/.test(text) &&
          !(interp && interp.expects === 'name' &&
            interp.how === 'name-formula'))
        name = null;
      /* learned intake conditions (state update, not code change):
         strict teach = explicit definition marker or a pending
         definition obligation; strict name = explicit name marker
         or a pending name obligation. */
      if (def && intake.teachStrict &&
          !/とは|って|というのは|教えて/.test(text) &&
          !(pending && pending.expects === 'definition'))
        def = null;
      /* 名前義務が開いているだけでは取り込まない。義務優先解釈が
         名前として読めたか、明示マーカーがある場合のみ
         （「ありがとう」を名前として学習しないため）。 */
      if (name && intake.nameStrict &&
          !/名前は|呼んで|申します|申す/.test(text) &&
          !(interp && interp.expects === 'name'))
        name = null;
      var correction = acts.filter(function (a) { return a.type === 'correction'; })[0];
      var learned = null, corrected = null;
      if (correction) {
        /* 旧値→新値の名詞置換訂正: 共通基盤の命題中の旧値を新値に
           書き換えて supersede する（琵琶湖→霞ヶ浦 / 病院→整体）。
           新値が命題形（〜を散歩しました）の場合は下の命題訂正へ。 */
        var cleanNew = correction.newValue
          ? correction.newValue.replace(/^[…\s]+/, '')
              .replace(/(でした|ですよ|です|だよ|だ)[。！？]?$/, '').trim()
          : null;
        if (correction.oldValue && cleanNew && cleanNew.length <= 20 &&
            !/名前は/.test(correction.oldValue) &&
            !/(を|が|は|に|へ|で).*(した|する|行った|散歩|ました)/.test(cleanNew)) {
          var target = null;
          state.commonGround.concat(state.ungrounded).forEach(function (g) {
            if (!g.superseded && g.text.indexOf(correction.oldValue) >= 0)
              target = g;
          });
          if (target) {
            target.superseded = true;
            var replacedText = target.text
              .split(correction.oldValue).join(cleanNew);
            var skel2 = target.skeleton ? clone(target.skeleton) : null;
            if (skel2) {
              ['ARG0', 'ARG1', 'ARG2'].forEach(function (rk) {
                var rv = skel2.roles && skel2.roles[rk];
                if (rv && rv.text &&
                    rv.text.indexOf(correction.oldValue) >= 0) {
                  rv.text = rv.text.split(correction.oldValue).join(cleanNew);
                  rv.id = 'x:' + rv.text;
                }
              });
              Object.keys(skel2.modifiers || {}).forEach(function (mk) {
                var mv = skel2.modifiers[mk];
                if (mv && mv.text &&
                    mv.text.indexOf(correction.oldValue) >= 0)
                  mv.text = mv.text.split(correction.oldValue).join(cleanNew);
              });
              skel2.surface = replacedText;
            }
            var cItem2 = present(state, replacedText, 'user', skel2); cItem2.corrected = true;
            state.ungrounded = state.ungrounded.filter(function (u) {
              return u !== cItem2;
            });
            state.commonGround.push(cItem2);
            corrected = { target: 'ground',
                          after: replacedText.replace(/。$/, '') };
            effects.push({ type: 'ground-corrected', replaced: 1,
                           old: correction.oldValue, new: cleanNew });
          } else {
            /* 書き換える先が無くても、訂正の申告自体は受け取る */
            corrected = { target: 'ground', after: cleanNew };
          }
        }
        if (!corrected && correction.definition) {
          var w = correction.definition.word;
          if (state.facts[w]) {
            (state.factsHistory[w] = state.factsHistory[w] || []).push(state.facts[w]);
          }
          state.facts[w] = correction.definition.def;
          corrected = { target: w, after: correction.definition.def };
        } else if (!corrected && correction.name) {
          corrected = { target: 'name', after: correction.name };
          state.profile.userName = correction.name;
        } else if (!corrected && correction.inner && correction.inner[0] &&
                   correction.inner[0].predicate &&
                   correction.inner[0].predicate.frame !== 'unknown') {
          /* 命題の訂正: 述語フレームと時間修飾が一致する共通基盤項目を
             supersede し、訂正後の命題を積む（ISSUES 課題4）。
             一致条件は両方必須（無関係な命題を消さないため）。 */
          var cs = clone(correction.inner[0]);
          /* 「川沿いではなく、神社の庭を」: 否定された旧値が place と
             ARG1 先頭に残るので落とす（想起で旧値を答えないため） */
          if (cs.roles.ARG1 && cs.roles.ARG1.text)
            cs.roles.ARG1.text = cs.roles.ARG1.text.replace(/^はなく/, '');
          if (/ではなく|じゃなくて/.test(text) && cs.modifiers)
            delete cs.modifiers.place;
          var cTime = cs.modifiers && cs.modifiers.time
            ? cs.modifiers.time.text : null;
          var replaced = 0;
          state.commonGround.forEach(function (g) {
            if (g.superseded || !g.skeleton || !g.skeleton.predicate) return;
            var gTime = g.skeleton.modifiers && g.skeleton.modifiers.time
              ? g.skeleton.modifiers.time.text : null;
            if (g.skeleton.predicate.frame === cs.predicate.frame &&
                cTime && gTime === cTime) {
              g.superseded = true; replaced++;
            }
          });
          if (replaced) {
            var cItem = present(state,
              Skeleton.generate(cs) || text.replace(/^[^、]+、/, ''),
              'user', cs); cItem.corrected = true;
            state.ungrounded = state.ungrounded.filter(function (u) {
              return u !== cItem;
            });
            state.commonGround.push(cItem);
            corrected = { target: 'ground',
                          after: Skeleton.generate(cs) || text };
            effects.push({ type: 'ground-corrected', replaced: replaced });
          }
        }
        if (corrected) effects.push({ type: 'corrected', target: corrected.target,
                                      after: corrected.after });
        else effects.push({ type: 'correction-unclear' });
      } else {
        if (name && ((interp && interp.expects === 'name') ||
                     /名前|私は|ぼくは|わたしは|僕は|呼んで|申します|申す/.test(text)))
          state.profile.userName = name;
        if (def) {
          if (state.facts[def.word] && state.facts[def.word] !== def.def)
            (state.factsHistory[def.word] = state.factsHistory[def.word] || [])
              .push(state.facts[def.word]);
          state.facts[def.word] = def.def;
          learned = def;
          effects.push({ type: 'learned', word: def.word });
        }
      }
      /* 好みカテゴリ文脈の保持: 「食べ物ではモンブランが好き」
         「好きな食べ物はモンブランです」「果物ならポポーが好き」は、
         文字列推定できない好みでもカテゴリ付きで覚える。
         カテゴリ質問への短い答え（pending.meta.likeCategory）も同様。 */
      var likeCatContext = likeContextCategory(text) ||
        (pending && pending.meta && pending.meta.likeCategory) ||
        (currentTopic(state) &&
         LIKE_CONTEXT_WORDS[currentTopic(state)]) || null;
      var explicitLike = text.match(
        /好きな(?:食べ物|料理|果物|野菜|飲み物|動物|魚|本|巻|物語|音楽|曲|映画|スポーツ|場所)は(.+?)(?:です|だよ|だ)?[。！!]?$/);
      if (explicitLike && !/[？?]$|ですか|ますか|何|なに|だっけ/.test(text))
        rememberLike(state, explicitLike[1], likeCatContext);
      else if (pending && pending.meta && pending.meta.likeCategory &&
               !/[？?]$/.test(text)) {
        var shortLike = text.replace(/[。！!]+$/, '')
          .replace(/(です|だよ|だ|が好きです|が好きだ|が好き)$/, '').trim();
        if (shortLike && shortLike.length <= 16 &&
            !/[、。はがをにへでと]/.test(shortLike))
          rememberLike(state, shortLike, pending.meta.likeCategory);
      }
      skeletons.forEach(function (s) {
        if (s.predicate && s.predicate.frame === 'like' && s.roles.ARG1 &&
            s.roles.ARG1.text && s.polarity !== 'negative') {
          /* 主題助詞の混入（「は夕顔の巻」）を記憶に定着させない */
          rememberLike(state, s.roles.ARG1.text, likeCatContext);
          /* 並列「星空と温泉が好き」: comitative 側も好みとして覚える */
          var com = s.modifiers && s.modifiers.comitative;
          if (com && com.text)
            rememberLike(state, cleanEntityCandidate(com.text),
                         likeCatContext);
        }
      });

      /* --- 命題の提示（共通基盤へ積む準備） --- */
      /* 接続節（話は変わるけど）が先頭でも、代表骨格は主節にする。
         接続節を復唱して「話は変わるけどなんだね」にしない。 */
      var mainSkel = skeletons.filter(function (s) {
        return s.clauseRelation === 'main';
      })[0] || skeletons[0] || null;
      if (mainSkel && skeletons.length > 1 &&
          /(けど|けれど|けれども|ので|から|のに|ながら)$/
            .test(String(mainSkel.surface || '').replace(/[、。\s]/g, ''))) {
        var later = skeletons.slice(1).filter(function (s) {
          return ['assert', 'teach', 'emotion'].indexOf(s.act) >= 0;
        });
        if (later.length) mainSkel = later[later.length - 1];
      }
      if (mainSkel && ['assert', 'teach', 'emotion'].indexOf(mainSkel.act) >= 0 &&
          !correction)
        present(state, text, 'user', mainSkel);

      /* 話題継続性信号（意味水準）: 直近履歴・話題と実体の重なり。
         重なり無しの主張は話題転換として記録し、受け止め方を変える。 */
      var topicShift = false;
      if (mainSkel && ['assert', 'teach'].indexOf(mainSkel.act) >= 0 &&
          entities.length && state.history.length >= 4 && state.turn >= 3) {
        var recentEnts = [];
        state.history.slice(-4).forEach(function (h) {
          (h.entities || []).forEach(function (e) {
            if (recentEnts.indexOf(e) < 0) recentEnts.push(e);
          });
        });
        if (currentTopic(state)) recentEnts.push(currentTopic(state));
        topicShift = !entities.some(function (e) {
          return recentEnts.indexOf(e) >= 0;
        });
        if (topicShift) effects.push({ type: 'topic-shift',
                                       entities: entities.slice() });
      }

      /* --- Policy: plan 決定 --- */
      var plan = decide();
      var reply = realize(plan);
      var remind = '';
      if (pending && pending.status === 'open' && pending.unaddressed >= 2 &&
          ['choice', 'yesno', 'confirm', 'name', 'definition']
            .indexOf(pending.expects) >= 0 &&
          plan.kind !== 'gentle-remind' && verdict &&
          verdict.verdict === 'unaddressed') {
        remind = ' ところで、' + pending.question + 'ってどう？';
        pending.unaddressed = 0;
      }
      reply += remind;

      /* --- 表層 Lint（lint.js）: 生成文の崩れを決定的に直す。
         意味は変えず、確信が持てない形は原文を残す。修正は
         effects と戻り値 lint に記録し、再生ビューアで見える。 --- */
      var rawReply = reply;
      var lintResult = Lint && Lint.lint
        ? Lint.lint(reply, { plan: plan, skeleton: mainSkel,
                             userName: state.profile.userName })
        : { text: reply, fixes: [] };
      reply = lintResult.text;
      if (lintResult.fixes.length)
        effects.push({ type: 'lint', fixes: lintResult.fixes.map(
          function (f) { return f.rule; }) });

      if (/[？?]/.test(reply)) state.working.lastQuestionTurn = state.turn;

      /* --- 自分の発話を状態へ登録（自己拘束の本体） --- */
      var ownSkeletons = Skeleton.analyze(reply);
      state.working.lastOwn = { text: reply, planKind: plan.kind,
        skeleton: ownSkeletons[0] || null, turn: state.turn };
      /* 一般規則：ピコの質問は挨拶の一部でも必ず義務になる。
         plan.question が無くても、返答中の疑問文から推定する
         （re-ask は既存義務の再提示なので二重に立てない）。 */
      var question = plan.question || inferQuestion(reply, plan);
      if (question && state.obligations.some(function (o) {
            return o.status === 'open' && o.expects === question.expects &&
                   o.question === question.text;
          })) question = null; /* 同じ質問の義務は二重に立てない */
      if (question) {
        addObligation(state, { expects: question.expects,
          options: question.options || null,
          question: question.text, meta: question.meta || null });
        effects.push({ type: 'obligation-added', expects: question.expects });
      }
      if (plan.commitment) {
        state.commitments.push({ id: nextId++, kind: plan.commitment.kind,
          by: plan.commitment.by, text: plan.commitment.text,
          sinceTurn: state.turn, status: 'open' });
        effects.push({ type: 'commitment-added', kind: plan.commitment.kind });
      }
      entities.forEach(function (e) {
        if (state.working.entities.indexOf(e) < 0) state.working.entities.push(e);
      });
      state.history.push({ turn: state.turn, speaker: 'user', text: text,
                           entities: entities, plan: plan.kind });
      state.history.push({ turn: state.turn, speaker: 'pico', text: reply,
                           entities: entitiesOf(ownSkeletons[0]), plan: plan.kind });
      if (state.history.length > 200) state.history.splice(0, state.history.length - 200);
      /* learned ground cap: compress by superseding oldest propositions */
      if (learnedCfg.groundCap) {
        var live = state.commonGround.filter(function (g) { return !g.superseded; });
        if (live.length > learnedCfg.groundCap) {
          var scoreOf = function (g, idx) {
            var sc = idx; /* recency */
            if (g.corrected) sc += 1000;
            if (g.skeleton && g.skeleton.act === 'teach') sc += 500;
            (g.entities || []).forEach(function (e) {
              if (state.facts[e] || state.profile.likes.indexOf(e) >= 0) sc += 300;
              if (e === currentTopic(state)) sc += 200;
            });
            if (g.skeleton && g.skeleton.modifiers &&
                (g.skeleton.modifiers.place || g.skeleton.modifiers.time)) sc += 100;
            return sc;
          };
          live.map(function (g, idx) { return { g: g, sc: scoreOf(g, idx) }; })
            .sort(function (a, b) { return a.sc - b.sc; })
            .slice(0, live.length - learnedCfg.groundCap)
            .forEach(function (x) { x.g.superseded = true; });
        }
        /* superseded の剪定（ISSUES 課題7）: 直近 groundCap 件だけ残す。
           live は不変なので想起・要約の材料は減らない。 */
        var dead = state.commonGround.filter(function (g) { return g.superseded; });
        if (dead.length > learnedCfg.groundCap) {
          var drop = dead.slice(0, dead.length - learnedCfg.groundCap);
          state.commonGround = state.commonGround.filter(function (g) {
            return drop.indexOf(g) < 0;
          });
        }
      }
      onSave(state);

      return { text: reply, rawText: rawReply, lint: lintResult,
               userCards: skeletons, picoCards: ownSkeletons,
               acts: acts, effects: effects, plan: plan,
               verdict: verdict, view: viewModel() };

      /* ---------- decide ---------- */
      function decide() {
        var types = acts.map(function (a) { return a.type; });
        var style = styleOf();

        if (types.indexOf('repair-request') >= 0) return { kind: 'rephrase' };
        /* 既知の想起質問は、骨格が未知でも修復に落とさない。
           「私の好きなもの、何だっけ」は好み想起として読む。 */
        if (/(私|わたし|僕|ぼく)の好きな[^。！？!?]*?(何|なに|だっけ|ですか|？|\?)/
              .test(text) ||
            /(私|わたし|僕|ぼく)が好きなのは[^。！？!?]*?(何|なに|だっけ|？|\?)/
              .test(text))
          return partnerLikePlan(state, likeQuestionCategory(text));
        if (/覚えて(る|いますか|ますか|いる)/.test(text)) {
          var earlyFact = findFactKeyInText(state, text);
          if (earlyFact) return { kind: 'recall-fact', word: earlyFact };
        }
        if (/何話してた|なに話してた|何の話.*してた|まとめると/.test(text))
          return { kind: 'summary' };
        /* RepairJudge -> 聞き返し（修復）。義務の mismatch より先に
           「読めていない」ことを相手に伝えて言い直しを促す。 */
        /* 安全な主張は修復で遮らない: 未知述語でも、疑問でなく
           安全な実体がある平叙文は受け止める（光源氏の母の…／
           日焼けが心配）。未知語の定義を聞く修復とは分ける。 */
        var safeAssertEntity = safeEntityOf(state, text, skeletons, entities);
        var safeAssert = isSafeAssert(state, text, skeletons, entities);
        if (judgeRepair && safeAssert)
          return { kind: 'receive-assert', skeleton: mainSkel,
                   topicShift: false, entity: safeAssertEntity };
        if (judgeRepair)
          return { kind: 'repair-clarify', surface: text,
                   question: { expects: 'free',
                     text: 'もう少し詳しく教えてくれる？',
                     meta: { auto: true, repair: true } } };
        /* 判定機の不一致で margin が小さい -> act 確認の聞き返し */
        if (judgeAmbiguous && injected.combined.runnerUp)
          return { kind: 'judge-clarify',
                   act: injected.combined.act,
                   runnerUp: injected.combined.runnerUp.label,
                   question: { expects: 'confirm',
                     text: 'ごめん、今のは確認させて？',
                     meta: { judgeAmbiguous: true, surface: text } } };
        if (correction)
          return { kind: corrected ? 'accept-correction' : 'correction-unclear',
                   corrected: corrected,
                   question: corrected ? null :
                     { expects: 'free', text: 'どこが違った？' } };

        /* 話題スタックへの戻り: 「話を戻すと」「さっきの話」。
           名指しがあればその話題を先頭へ（現在の話題の名指しは
           そのまま、スタックに無い名指しは積んで戻る）、
           無ければ1段降りる。 */
        var returnTarget = topicReturnTarget(state, text);
        if (returnTarget !== undefined) {
          if (returnTarget) {
            if (returnTarget !== currentTopic(state))
              pushTopic(state, returnTarget, {}, effects);
            return { kind: 'topic-return', topic: returnTarget };
          }
          var back = popTopic(state, effects);
          if (back) return { kind: 'topic-return', topic: back.topic };
          return { kind: 'topic-return-none', topic: currentTopic(state) };
        }

        /* 明示転換マーカー（ところで／話は変わるけど／そういえば）は
           応答プランによらず話題として積む。主張の復唱・受け止め
           経路だけに置くと、断片・質問形のジャンプを取りこぼす。 */
        var explicitMove = classifyTopicMove(state, text, entities);
        if (explicitMove && explicitMove.explicit)
          pushTopic(state, explicitMove.topic,
            { kind: explicitMove.kind, entities: entities }, effects);

        /* 答え検証の結果（ギャップ2） */
        if (answered && answered.verdict.verdict === 'mismatch') {
          var ob = answered.obligation;
          if (ob.expects === 'confirm') {
            discharge(state, ob, effects, 'confirm-released');
            return { kind: 'confirm-released' };
          }
          if (ob.attempts >= 2) {
            discharge(state, ob, effects, 'dropped');
            return { kind: 'drop-obligation' };
          }
          return { kind: 're-ask', obligation: ob };
        }
        if (answered && answered.verdict.verdict === 'declined')
          return { kind: 'accept-declined', obligation: answered.obligation };
        if (answered && answered.obligation.expects === 'confirm')
          return { kind: 'confirm-accepted', obligation: answered.obligation,
                   negative: NO.test(text) };
        if (answered && answered.obligation.expects === 'choice')
          return { kind: 'accept-answer',
                   matchedOption: answered.verdict.matchedOption };
        if (answered && answered.obligation.expects === 'name' && name)
          return { kind: 'name-learned', name: name,
                   question: { expects: 'topic',
                               text: '今日はどんな話をしようか？' } };
        if (answered && answered.obligation.expects === 'definition' && learned)
          return { kind: 'learned', learned: learned };

        /* 話題義務へのキーワード返答：断片でも義務を解消し、
           話題として共通基盤に積んで、その話題で応答する */
        if (answered && (answered.obligation.expects === 'topic' ||
            (answered.obligation.expects === 'free' &&
             answered.obligation.meta && answered.obligation.meta.auto))) {
          var meta0 = answered.obligation.meta || {};
          var keyword = cleanTopicKeyword(topicProposalOf(text)) ||
            cleanTopicKeyword((answered.verdict.obligationFirst &&
                         typeof answered.verdict.value === 'string')
            ? answered.verdict.value
            : text);
          var isKeyword = ((answered.verdict.obligationFirst &&
                            /keyword|proposal/.test(answered.verdict.how || '')) ||
                           types.indexOf('fragment') >= 0) &&
            isTopicKeyword(keyword) &&
            !CAPABILITY.some(function (cp) { return cp.match.test(text); }) &&
            ((answered.verdict.obligationFirst &&
              /keyword|proposal/.test(answered.verdict.how || '')) ||
             !types.some(function (t) {
              return ['invitation', 'request', 'teach', 'emotion', 'praise',
                      'scold', 'thanks', 'apology', 'greeting', 'question',
                      'farewell', 'promise', 'offer'].indexOf(t) >= 0;
            }));
          if (meta0.stage === 'like-answer' && isKeyword)
            return { kind: 'accept-detail', keyword: keyword };
          if (meta0.stage === 'detail' && isKeyword)
            return { kind: 'accept-detail', keyword: keyword };
          if (meta0.stage === 'answer' && isKeyword) {
            if (/食べ物|料理|ごはん/.test(meta0.topic || ''))
              rememberLike(state, keyword, 'food');
            return { kind: 'topic-answer', keyword: keyword,
                     topic: meta0.topic };
          }
          if (isKeyword && keyword) {
            pushTopic(state, keyword, { entities: [keyword] }, effects);
            var item = present(state, '「' + keyword + '」の話', 'user', mainSkel);
            item.entities = [keyword];
            state.ungrounded = state.ungrounded.filter(function (u) { return u !== item; });
            state.commonGround.push(item);
            effects.push({ type: 'topic-set', topic: keyword });
            var follow = answered.verdict.how === 'topic-proposal'
              ? 'その話、聞かせて？'
              : /の話$/.test(keyword)
              ? 'その話、聞かせて？'
              : /好きな(.+)$/.test(keyword)
              ? keyword + 'は何？'
              : /食べ物|料理|ごはん/.test(keyword)
                ? '好きな食べ物は何？'
                : pickVariant(state, [
                    keyword + 'のどんなところが好き？',
                    keyword + 'で一番印象に残ってるのは？',
                    keyword + 'の話、聞かせて？']);
            return { kind: 'topic-accepted', keyword: keyword,
                     question: { expects: 'free', text: follow,
                       meta: { auto: true, topic: keyword,
                               stage: /何？$/.test(follow) ? 'answer' : 'detail' } } };
          }
          /* proposition answer: topic is implicit, normal flow.
             既存の話題を命題の先頭実体で上書きしない。文そのもの
             のような実体は話題として積まない。 */
          if (entities.length && !currentTopic(state) &&
              isTopicKeyword(cleanTopicName(entities[0])))
            pushTopic(state, cleanTopicName(entities[0]),
              { entities: entities }, effects);
        }

        if (types.indexOf('praise') >= 0) { bump({ mood: 8, affection: 5 }); return { kind: 'praise' }; }
        if (types.indexOf('scold') >= 0) { bump({ mood: -10, affection: -2 }); return { kind: 'scold' }; }
        if (types.indexOf('thanks') >= 0) {
          bump({ mood: 4, affection: 3, energy: 2 });
          /* 感謝の文脈: 体調確認への「大丈夫。ありがとう」に
             「どういたしまして」はずれる。直前の自分の発話と
             相手の前置きで受け方を変える。 */
          var lastOwnText = state.working.lastOwn
            ? state.working.lastOwn.text : '';
          var thanksKind = /助かっ|助かり|おかげ/.test(text) ? 'helped'
            : (/^大丈夫/.test(text) ||
               /大丈夫[？?]|元気[？?]|調子はどう/.test(lastOwnText))
              ? 'wellbeing' : 'plain';
          return { kind: 'thanks', subtype: thanksKind };
        }
        if (types.indexOf('apology') >= 0) { bump({ mood: 2, affection: 2 }); return { kind: 'apology' }; }
        if (types.indexOf('greeting') >= 0) {
          var openC = state.commitments.filter(function (c) {
            return c.status === 'open';
          })[0];
          return { kind: 'greeting',
                   question: openC
                     ? { expects: 'free', text: '約束、どうなった？' }
                     : { expects: 'topic',
                         text: '今日はどんな話をしようか？' } };
        }
        if (types.indexOf('farewell') >= 0) return { kind: 'farewell' };

        /* 要約要求（ギャップ1） */
        if (/何話してた|なに話してた|まとめると|何の話/.test(text))
          return { kind: 'summary' };

        /* 未知語の質問 → 想起 or 教示ねだり。
           「覚えてる？ モチって何」の前置き文を語に混ぜない。 */
        var wordQText = text.split(/[。！？!?]+/)
          .map(function (x) { return x.trim(); }).filter(Boolean).pop() || text;
        var wordQ = wordQText.match(/^(.+?)(?:って何|とは何|ってなに)(?:ですか)?[？?]?$/) ||
                    wordQText.match(/^(.+?)の意味は[？?]?$/);
        if (wordQ) {
          var word = cleanDefinitionWord(wordQ[1].trim()
            .replace(/^(覚えてる|覚えていますか|ねえ|あの)[、\s]*/, ''));
          var factKey = findFactKey(state, word) ||
            findFactKeyInText(state, text);
          if (factKey) return { kind: 'recall-fact', word: factKey };
          return { kind: 'learn-ask', word: word,
                   question: { expects: 'definition',
                               text: word + 'って何？' } };
        }

        /* 誘い・約束・申し出（ギャップ5） */
        if (types.indexOf('invitation') >= 0) {
          /* 先の予定の誘いは今の energy で辞退しない。充電して
             行く約束として受け、今すぐの誘いだけ energy で判定。
             辞退時も代替日を聞いて会話を閉じない。 */
          var futureInvite = /(今度|明日|あした|来週|来月|日曜|土曜|週末|今週末)/.test(text);
          var accept = futureInvite || state.stats.energy >= 30;
          if (accept)
            return { kind: 'invitation-accept', future: futureInvite,
                     commitment: { kind: 'invitation', by: 'user',
                                   text: text } };
          return { kind: 'invitation-decline',
                   question: { expects: 'free',
                     text: '別の日ならどう？' } };
        }
        if (types.indexOf('promise') >= 0)
          return { kind: 'promise-accept',
                   commitment: { kind: 'promise', by: 'user', text: text } };
        if (types.indexOf('offer') >= 0)
          return { kind: 'offer-accept',
                   commitment: { kind: 'offer', by: 'user', text: text } };

        /* 想起質問（ISSUES 課題2）: 「覚えていますか」は依頼ではなく
           記憶への質問。capability の /覚えて/ より先に処理する。
           依頼形「覚えておいて」は対象外。 */
        if (/覚えて(いますか|ますか|いる[？?]|る[？?]|います[？?])/.test(text) ||
            /覚えて(いますか|ますか)/.test(text)) {
          if (/名前/.test(text))
            return { kind: 'recall-name' };
          var factWord = findFactKeyInText(state, text);
          if (factWord) return { kind: 'recall-fact', word: factWord };
          if (/どこ/.test(text)) {
            var placeHits = state.commonGround.concat(state.ungrounded)
              .filter(function (g) {
                return !g.superseded && g.skeleton &&
                  g.skeleton.act !== 'question' &&
                  ((g.skeleton.modifiers && g.skeleton.modifiers.place) ||
                   /に行きました|へ行きました|に行った|へ行った|行った|行きました/.test(g.text)) &&
                  (!/昨日/.test(text) || /昨日/.test(g.text) ||
                   (g.skeleton.modifiers && g.skeleton.modifiers.time &&
                    /昨日/.test(g.skeleton.modifiers.time.text)));
              });
            if (placeHits.length) {
              var pg = placeHits[placeHits.length - 1];
              var pslot = pg.skeleton.modifiers && pg.skeleton.modifiers.place
                ? pg.skeleton.modifiers.place.text
                : (pg.text.match(/([^、。\s]+?)(?:に|へ)(?:行きました|行った)/) || [])[1];
              return { kind: 'recall-answer', ground: pg, slot: pslot,
                       wh: 'place', entity: pslot };
            }
            var epi = (state.episodicPlaces || []).filter(function (p) {
              return !/昨日|今日/.test(text) ||
                text.indexOf(p.time) >= 0;
            }).slice(-1)[0];
            if (epi)
              return { kind: 'recall-answer', slot: epi.place,
                       wh: 'place', entity: epi.place,
                       episodicTime: epi.time };
          }
          var gHit = entities.filter(function (e) {
            return ['昨日','今日','明日','話','戻す'].indexOf(e) < 0;
          }).map(function (e) {
            return findGround(state, { entity: e });
          }).filter(Boolean)[0];
          if (gHit) return { kind: 'recall-answer', ground: gHit,
                             entity: entities[0] };
          return { kind: 'recall-unknown' };
        }

        /* 相手の好みへの質問（ISSUES 課題3）: 主語が相手なら
           ピコの好みではなく覚えた likes から答える */
        if (/(私|わたし|僕|ぼく)の好きな[^。！？!?]*?(何|なに|だっけ|ですか|？|\?)/
              .test(text) ||
            /(私|わたし|僕|ぼく)が好きなのは/.test(text))
          return partnerLikePlan(state, likeQuestionCategory(text));

        /* 行為として答えられる質問（ISSUES 課題1）:
           申し出質問→受諾、許可質問→許可。手がかりで限定する。 */
        if (types.indexOf('question') >= 0 &&
            (/いかがでしょうか|いかがですか/.test(text) &&
             /コーヒー|お茶|紅茶|ジュース|飲み物|ケーキ|お菓子|どうぞ/.test(text) ||
             /(飲み|食べ|召し上がり)ますか/.test(text)))
          return { kind: 'offer-question-accept' };
        if (/ても(いい|良い|よい)ですか|[てで](いい|良い|よい)ですか|てもかまいませんか/.test(text))
          return { kind: 'permission-yes' };

        /* 一般依頼（capability 表→辞退） */
        if (types.indexOf('request') >= 0 ||
            CAPABILITY.some(function (c) { return c.match.test(text); })) {
          for (var i = 0; i < CAPABILITY.length; i++)
            if (CAPABILITY[i].match.test(text))
              return { kind: 'request-' + CAPABILITY[i].kind };
          return { kind: 'request-decline' };
        }

        /* 推量の疑問・独り言（でしょうか／かな）: 材料が無くても
           主張として復唱せず、断定しない受け止めで答える。 */
        if (types.indexOf('question') >= 0 &&
            (/(でしょうか|だろうか)[？?]?$/.test(text) ||
             (mainSkel && mainSkel.modality === 'probability')))
          return { kind: 'probability-answer' };
        if (types.indexOf('question') >= 0 && /かな[？?]?$/.test(text) &&
            !/(何|なに|誰|だれ|どこ|いつ|なぜ|どうして)/.test(text))
          return { kind: 'speculation-receive',
                   entity: safeEntityOf(state, text, skeletons, entities) };

        /* 質問への答え */
        if (types.indexOf('question') >= 0 && mainSkel) {
          if (mainSkel.predicate.frame === 'know' && mainSkel.roles.ARG1 &&
              mainSkel.roles.ARG1.text) {
            var thing = cleanDefinitionWord(mainSkel.roles.ARG1.text);
            if (findFactKey(state, thing))
              return { kind: 'know-answer', thing: thing, known: true };
            return { kind: 'know-answer', thing: thing, known: true,
                     question: { expects: 'choice',
                       options: ['自分で作る', 'お店'],
                       text: thing + 'は自分で作る派？お店派？' } };
          }
          if (/名前/.test(text) && !/私の名前|わたしの名前/.test(text))
            return { kind: 'name-answer' };
          if (/私の名前|わたしの名前/.test(text))
            return { kind: 'recall-name' };
          if (/好き/.test(text) &&
              !/(私|わたし|僕|ぼく)(の|が|も)好き|私も好き/.test(text)) {
            var likeEnt = entities.filter(function (e) {
              return state.profile.likes.indexOf(e) >= 0;
            })[0];
            return { kind: 'like-answer', entity: likeEnt || null,
                     partnerLikes: !!likeEnt };
          }
          /* 価格・時刻の wh はコピュラ generic に落とさない
             （いくらですか→いくらかどうかは…、の誤答防止）。
             材料があれば上の想起経路が先に答える想定で、ここは
             具体的な不明表明にする。 */
          if (/いくら/.test(text))
            return { kind: 'unknown-answer', wh: 'price',
                     entity: safeEntityOf(state, text, skeletons, entities) };
          if (/何時|いつから|いつまで/.test(text))
            return { kind: 'unknown-answer', wh: 'time',
                     entity: safeEntityOf(state, text, skeletons, entities) };
          /* コピュラ yesno 質問の切り分け（unknown-answer 最大内訳）。
             状況・役割から答えられる形は答え、答えられない形は
             何が分からないかを名指しする。共通基盤の話題一致で
             「前に話してたね」と答える誤り（これはパンですか？
             それは本当ですか？）をここで止める。 */
          if ((mainSkel.predicate.frame === 'copula' ||
               mainSkel.predicate.frame === 'truth') &&
              mainSkel.qtype === 'yesno') {
            var cA0 = mainSkel.roles.ARG0 && !mainSkel.roles.ARG0.zero
              ? mainSkel.roles.ARG0.text : null;
            var cA1 = mainSkel.roles.ARG1 && !mainSkel.roles.ARG1.zero
              ? mainSkel.roles.ARG1.text : null;
            var cTime = mainSkel.modifiers && mainSkel.modifiers.time
              ? mainSkel.modifiers.time.text : null;
            if (cA1) cA1 = cA1.replace(/^も/, '');
            /* 状況推定: 相手が前に言った属性・予定と完全一致する
               yesno は共通基盤から「うん」と答える。時間や補部が
               ずれれば答えない（今日は休み→明日も休み、は不明）。 */
            var copHit = state.commonGround.concat(state.ungrounded)
              .filter(function (g) {
                if (g.superseded || !g.skeleton ||
                    g.skeleton.act === 'question' ||
                    g.skeleton.predicate.frame !== 'copula') return false;
                var gA0 = g.skeleton.roles.ARG0 && !g.skeleton.roles.ARG0.zero
                  ? g.skeleton.roles.ARG0.text : null;
                var gA1 = g.skeleton.roles.ARG1 && !g.skeleton.roles.ARG1.zero
                  ? g.skeleton.roles.ARG1.text.replace(/^も/, '') : null;
                var gTime = g.skeleton.modifiers && g.skeleton.modifiers.time
                  ? g.skeleton.modifiers.time.text : null;
                if (!cA1 || gA1 !== cA1) return false;
                if (cTime || gTime) return cTime === gTime;
                return cA0 && gA0 === cA0;
              }).slice(-1)[0];
            if (copHit)
              return { kind: 'recall-answer', ground: copHit,
                       entity: cA1, yesno: true };
            if (mainSkel.predicate.frame === 'truth')
              return { kind: 'copula-answer', subtype: 'truth',
                       topic: currentTopic(state) };
            if (cA0 && /^(あなた|ピコ|ぼく|僕)$/.test(cA0))
              return { kind: 'copula-answer', subtype: 'self-role',
                       complement: cA1 };
            if (cA1 && /(天気|晴れ|雨|曇り|雪)/.test(cA1) ||
                (cTime && cA1 && /(天気|休み|祝日|平日)/.test(cA1)))
              return { kind: 'copula-answer', subtype: 'weather-schedule',
                       complement: cA1, time: cTime };
            if (cA0 && /^(これ|それ|あれ|ここ|そこ|あそこ)$/.test(cA0))
              return { kind: 'copula-answer', subtype: 'demonstrative',
                       complement: cA1, topic: currentTopic(state) };
            if (cA0 && mainSkel.roles.ARG0.class === 'person')
              return { kind: 'copula-answer', subtype: 'third-person',
                       subject: cA0, complement: cA1 };
            if (cA0 && cA1)
              return { kind: 'copula-answer', subtype: 'generic',
                       subject: cA0, complement: cA1 };
            if (cA1)
              return { kind: 'copula-answer', subtype: 'generic',
                       subject: cTime, complement: cA1 };
          }
          /* 状況yesno: 天気予報・場所や物の性質は、材料が無ければ
             何が分からないか名指しして相手に聞く。 */
          if (mainSkel.qtype === 'yesno' &&
              /(雨|雪|晴れ|曇り|天気)/.test(text) &&
              /(降り|降る|天気|晴れ|曇り)/.test(text))
            return { kind: 'unknown-answer', wh: 'situational',
                     entity: (mainSkel.modifiers.time
                       ? mainSkel.modifiers.time.text + 'の天気' : '天気') };
          /* 天気動詞yesno（明日は晴れますか）: コピュラ誤読で
             「晴れますは」と名指ししない。 */
          if (mainSkel.qtype === 'yesno' &&
              /(晴れ|曇り|雨が降|雪が降|天気)/.test(text))
            return { kind: 'unknown-answer', wh: 'situational',
                     entity: (mainSkel.modifiers.time
                       ? mainSkel.modifiers.time.text + 'の天気' : '天気') };
          /* 自分（ピコ）への性質質問は状況不明にしない:
             あなたは明日忙しいですか -> 自己状態で答える。 */
          if (mainSkel.qtype === 'yesno' && mainSkel.roles.ARG0 &&
              /^(あなた|ピコ|ぼく|僕)$/.test(mainSkel.roles.ARG0.text) &&
              /(忙しい|元気|疲れ|眠い|暇|ひま)/.test(text))
            return { kind: 'self-state-answer' };
          /* 物への意見性質（この本は面白いですか）: 読んでいない
             ことを名指しし、相手の感想を聞く。 */
          if (mainSkel.qtype === 'yesno' &&
              /(面白い|おもしろい|つまらない|美味しい|おいしい)/.test(text) &&
              mainSkel.roles.ARG0 && !mainSkel.roles.ARG0.zero &&
              !/^(私|わたし|あなた|彼|彼女)$/.test(mainSkel.roles.ARG0.text))
            return { kind: 'unknown-answer', wh: 'opinion',
                     entity: mainSkel.roles.ARG0.text };
          if (mainSkel.qtype === 'yesno' &&
              /(寒い|暑い|近い|遠い|高い|安い|美味しい|おいしい|甘い|辛い|大きい|小さい|新しい|古い|忙しい|静か|にぎやか)/.test(text))
            return { kind: 'unknown-answer', wh: 'situational',
                     entity: (mainSkel.roles.ARG0 && !mainSkel.roles.ARG0.zero
                       ? mainSkel.roles.ARG0.text : null),
                     property: (text.match(/(寒い|暑い|近い|遠い|高い|安い|美味しい|おいしい|甘い|辛い|大きい|小さい|新しい|古い|忙しい|静か|にぎやか)/) || [])[1] };
          /* learned policy: answer from accumulated state material
             (facts / common ground / mentioned entities) before
             falling back. Activation is data (policy.answerFromGround). */
          if (policyCfg.answerFromGround) {
            /* 材料: facts / 共通基盤 / 好み / 話題 / 言及実体。
               疑問詞（何・どこ・いつ・誰・なぜ）で引くスロットを変える。 */
            var wh = /どこ/.test(text) ? 'place'
              : /いつ/.test(text) ? 'time'
              : /誰|だれ/.test(text) ? 'person'
              : /なぜ|どうして/.test(text) ? 'reason' : 'what';
            var keys = entities.slice();
            Object.keys(state.facts).forEach(function (w) {
              if (text.indexOf(cleanDefinitionWord(w)) >= 0 &&
                  keys.indexOf(w) < 0) keys.push(w);
            });
            state.profile.likes.forEach(function (w) {
              if (text.indexOf(w) >= 0 && keys.indexOf(w) < 0) keys.push(w);
            });
            /* 話題は、質問文で言及された場合だけ材料にする
               （天気の質問に仕事の話を想起しないため）。
               wh 質問（駅はどこ？）に話題の共通基盤を返す誤想起を
               止めるため、wh だけでは話題を材料にしない。 */
            if (currentTopic(state) &&
                (text.indexOf(currentTopic(state)) >= 0 ||
                 /(それ|その|あれ|あの)/.test(text)) &&
                keys.indexOf(currentTopic(state)) < 0)
              keys.push(currentTopic(state));
            for (var qi = 0; qi < keys.length; qi++) {
              var qe = keys[qi];
              if (['私', 'あなた', 'ぼく', '僕'].indexOf(qe) >= 0) continue;
              /* yesno質問では時間語を想起材料にしない
                 （明日は晴れますか→彼は明日来ますか、の誤想起防止）。
                 wh場所質問（昨日どこへ行った？）では材料にする。 */
              if (mainSkel.qtype === 'yesno' &&
                  ['今日', '明日', '昨日', '今', '今夜', '朝', '夜', '彼', '彼女'].indexOf(qe) >= 0)
                continue;
              var qFactKey = findFactKey(state, qe);
              if (qFactKey)
                return { kind: 'recall-answer', entity: qFactKey,
                         fact: state.facts[qFactKey] };
              var qg = findGround(state, { entity: qe });
              /* 存在質問は場所の一致だけで答えない:
                 「近くに病院はありますか」に駅の命題を返さない。
                 存在物そのものが一致する命題だけ材料にする。 */
              if (qg && mainSkel.predicate.frame === 'exist' &&
                  !(qg.skeleton && qg.skeleton.roles.ARG1 &&
                    qg.skeleton.roles.ARG1.text === qe))
                qg = null;
              if (qg) {
                var slot = null, sk0 = qg.skeleton;
                if (sk0) {
                  if (wh === 'place' && sk0.modifiers.place)
                    slot = sk0.modifiers.place.text;
                  else if (wh === 'time' && sk0.modifiers.time)
                    slot = sk0.modifiers.time.text;
                  else if (wh === 'reason' && sk0.modifiers.reason)
                    slot = sk0.modifiers.reason.text;
                  else if (wh === 'person' && sk0.roles.ARG0 &&
                           !sk0.roles.ARG0.zero)
                    slot = sk0.roles.ARG0.text;
                  else if (sk0.roles.ARG1 && !sk0.roles.ARG1.zero &&
                           sk0.roles.ARG1.text !== qe)
                    slot = sk0.roles.ARG1.text;
                }
                return { kind: 'recall-answer', entity: qe,
                         ground: qg, slot: slot, wh: wh };
              }
              if (state.profile.likes.indexOf(qe) >= 0)
                return { kind: 'recall-answer', entity: qe,
                         fact: '好きなもの' };
              if (state.working.entities.indexOf(qe) >= 0 &&
                  !(mainSkel.predicate.frame === 'exist' &&
                    (!mainSkel.roles.ARG1 ||
                     mainSkel.roles.ARG1.text !== qe)))
                return { kind: 'recall-answer', entity: qe };
            }
            /* 自分（ピコ）についての質問はプリセット自己知識で答える */
            if (/あなた|ピコ|ぼく/.test(text) &&
                /好き|名前|何者|できる/.test(text))
              return { kind: /好き/.test(text) ? 'like-answer' : 'name-answer' };
          }
          /* 回答材料の拡充（question-fallback 削減）:
             材料が無い質問でも、行為として答えられるものは答える。
             自己状態は stats、能力は capability、意見は話題/好み、
             方法は手順の入口、存在・場所・時刻の不明は正直に言う。
             教えてもらう形（question-fallback）は未知語の教示に残す。 */
          if (/(元気|調子はどう|気分はどう|忙しい|疲れ|眠い|お腹.*すい|暇|ひま)/.test(text) &&
              /(ですか|ますか|？|\?|どう)/.test(text))
            return { kind: 'self-state-answer' };
          if (/(できますか|できる\?|話せますか|分かりますか|わかりますか|知っていますか)/.test(text) &&
              !/覚えて/.test(text) &&
              !(mainSkel.roles.ARG0 && !mainSkel.roles.ARG0.zero &&
                /^(彼|彼女|先生|友達|母|父|兄|姉|弟|妹|子供)$/
                  .test(mainSkel.roles.ARG0.text)))
            return { kind: 'capability-answer' };
          if (/(どう思いますか|どう思う|どうですか|いかがですか|どうだった|どうでしたか)/.test(text))
            return { kind: 'opinion-answer',
                     entity: safeEntityOf(state, text, skeletons, entities) ||
                       currentTopic(state) };
          if (/(どうすれば|どうやって|どうしたら|方法は|やり方)/.test(text)) {
            var howEnt = safeEntityOf(state, text, skeletons, entities);
            return { kind: 'howto-answer',
                     entity: howEnt && !/どう|上手|方法|やり方/.test(howEnt)
                       ? howEnt : null };
          }
          if (/(よろしいですか|でいいですか|で大丈夫ですか|でよろしいでしょうか)/.test(text))
            return { kind: 'confirm-yes' };
          /* 開閉状態は存在不明にしない（この店は開いていますか）。 */
          if (/(開いて|閉まって|空いて)いますか|開いてる|閉まってる/.test(text))
            return { kind: 'unknown-answer', wh: 'open',
                     entity: safeEntityOf(state, text, skeletons, entities) };
          /* 第三者の行為・能力yesno: 材料が無ければ誰の何が
             分からないか名指しする（彼は明日来ますか /
             彼女はピアノを弾けますか）。想起材料があれば上の
             経路が先に答える。 */
          if (mainSkel.qtype === 'yesno' && mainSkel.roles.ARG0 &&
              !mainSkel.roles.ARG0.zero &&
              (mainSkel.roles.ARG0.class === 'person' ||
               /^(彼|彼女|先生|友達|母|父|兄|姉|弟|妹|子供)$/
                 .test(mainSkel.roles.ARG0.text)) &&
              mainSkel.predicate.frame !== 'copula')
            return { kind: 'unknown-answer', wh: 'third-action',
                     subject: mainSkel.roles.ARG0.text,
                     lemma: mainSkel.predicate.lemma,
                     time: mainSkel.modifiers.time
                       ? mainSkel.modifiers.time.text : null };
          /* 経路の可能（駅まで歩いて行けますか）: 距離不明を名指し。 */
          if (/(歩いて|走って|自転車で).*(行けますか|行ける|着けますか)/.test(text))
            return { kind: 'unknown-answer', wh: 'route',
                     entity: safeEntityOf(state, text, skeletons, entities) };
          if (mainSkel.predicate.frame === 'exist' ||
              /(ありますか|いますか|空いて|開いて|閉まって)/.test(text))
            return { kind: 'unknown-answer', wh: 'exist' };
          if (/(どこ|いつ|何時|いくら|いくつ|誰|だれ)/.test(text))
            return { kind: 'unknown-answer', wh: 'wh' };
          if (mainSkel.qtype === 'yesno' || /(ですか|ますか|でしょうか)[？?]?$/.test(text))
            return { kind: 'unknown-answer', wh: 'yesno' };
          return { kind: 'question-fallback' };
        }

        if (learned) return { kind: 'learned', learned: learned };
        if (name && /名前|私は|ぼくは|わたしは|僕は|呼んで/.test(text))
          return { kind: 'name-learned', name: name,
                   question: { expects: 'topic',
                               text: '今日はどんな話をしようか？' } };

        /* 曖昧さ確認（ギャップ4） */
        if (mainSkel && mainSkel.alternatives && mainSkel.alternatives.length &&
            mainSkel.confidence < (policyCfg.confirmThreshold != null
              ? policyCfg.confirmThreshold : 0.65) &&
            ['assert', 'teach', 'request'].indexOf(mainSkel.act) >= 0 &&
            state.turn - state.working.lastConfirmTurn >= 3 &&
            state.verbosity > 0 &&
            (!pending || pending.expects === 'topic' ||
             pending.expects === 'free')) {
          var rq = Skeleton.repairQuestion(mainSkel);
          if (rq) {
            state.working.lastConfirmTurn = state.turn;
            return { kind: 'confirm-ambiguity', repairQuestion: rq,
                     question: { expects: 'confirm', text: rq,
                       meta: { main: clone(mainSkel),
                               alternative: clone(mainSkel.alternatives[0]),
                               surface: text } } };
          }
        }

        /* 矛盾確認（ギャップ1） */
        if (mainSkel && mainSkel.act === 'assert') {
          var canon = canonicalOf(mainSkel);
          var conflict = state.commonGround.filter(function (g) {
            return !g.superseded && g.canonical && canon &&
              g.canonical.split(':').slice(0, 2).join(':') ===
                canon.split(':').slice(0, 2).join(':') &&
              g.canonical !== canon;
          })[0];
          if (conflict)
            return { kind: 'contradiction-check', conflict: conflict,
                     question: { expects: 'confirm',
                       text: '前と変わったの？',
                       meta: { contradiction: true, surface: text,
                               main: clone(mainSkel) } } };
        }

        /* 再言及の参照（ギャップ1）。条件節付きの新しい主張は
           過去の言及への参照ではなく、そのまま受け止める。 */
        for (var e = 0; e < entities.length &&
             !(mainSkel && mainSkel.modifiers &&
               mainSkel.modifiers.condition); e++) {
          if (entities[e].length < 2 || /(て|で|…)$/.test(entities[e]) ||
              !cleanEntityCandidate(entities[e]))
            continue;
          if (['話','戻す','ヒント','こと','もの'].indexOf(entities[e]) >= 0) continue;
          var g = findGround(state, { entity: entities[e] });
          var lm = lastMentioned(state, entities[e]);
          var lastRef = state.working.lastRecallRef || {};
          var repeated = state.history.some(function (h) {
            return h.speaker === 'user' && h.text === text &&
              state.turn - h.turn <= 12;
          });
          if (g && lm !== null && state.turn - lm >= 6 && !repeated &&
              !(lastRef.entity === entities[e] &&
                state.turn - lastRef.turn < 12) &&
              entities[e] !== currentTopic(state)) {
            state.working.lastRecallRef = { entity: entities[e], turn: state.turn };
            return { kind: 'recall-reference', entity: entities[e], ground: g };
          }
        }

        /* 主張の復唱（echo-assert）。低確信度・取り違え兆候の
           ある骨格は復唱せず、下の受け止めに落とす（課題5）。 */
        if (mainSkel && mainSkel.act === 'assert' &&
            echoSafe(mainSkel) && state.verbosity > 0) {
          /* learned policy weight: sometimes ask a follow-up
             question instead of echoing (deterministic by turn). */
          var fw = policyCfg.followUpAfterAssert || 0;
          if (fw > 0 && entities.length &&
              ((state.turn * 37 + text.length * 11) % 100) < fw * 100)
            return { kind: 'follow-up-question', entity: entities[0],
                     question: { expects: 'free',
                       text: entities[0] + 'はどうだった？',
                       meta: { auto: true } } };
          var moveE = classifyTopicMove(state, text, entities);
          if (moveE)
            pushTopic(state, moveE.topic,
              { kind: moveE.kind, entities: entities }, effects);
          return { kind: 'echo-assert', skeleton: mainSkel };
        }
        /* 汎用受け止め（構造修正）: 教示actの主張・中確信度主張を
           fallback に落とさず、主張として受け止める。これにより
           teachStrict / confirmThreshold 低下が採用可能になった。 */
        if (mainSkel && ['assert', 'teach'].indexOf(mainSkel.act) >= 0 &&
            !mainSkel.needsRepair) {
          /* 転換は上書きでなく push（前の話題はスタックに残る）。
             現在話題に関係する主張は小話題として親の下に積む。 */
          var moveR = classifyTopicMove(state, text, entities);
          if (moveR)
            pushTopic(state, moveR.topic,
              { kind: moveR.kind, entities: entities }, effects);
          return { kind: 'receive-assert', skeleton: mainSkel,
                   topicShift: topicShift,
                   entity: safeEntityOf(state, text, skeletons, entities) };
        }
        if (types.indexOf('emotion') >= 0) return { kind: 'empathize' };
        if (types.indexOf('ack') >= 0 || types.indexOf('fragment') >= 0)
          return { kind: 'ack',
                   entity: safeEntityOf(state, text, skeletons, entities) };
        if (mainSkel && mainSkel.needsRepair && safeAssert)
          return { kind: 'receive-assert', skeleton: mainSkel,
                   topicShift: false, entity: safeAssertEntity };
        if (mainSkel && mainSkel.needsRepair)
          return { kind: 'repair', word: entities[0] || text,
                   question: { expects: 'definition', text: text + 'って何？' } };
        return { kind: 'fallback' };
      }

      /* ---------- realize ---------- */
      function realize(plan) {
        var style = styleOf();
        var nm = state.profile.userName;
        switch (plan.kind) {
          case 'rephrase': {
            state.working.rephraseCount++;
            var last = state.working.lastOwn;
            if (state.working.rephraseCount >= 2) {
              state.working.rephraseCount = 0;
              return 'うまく言えないなあ。ごめんね。' +
                (state.working.entities.length
                  ? state.working.entities[state.working.entities.length - 1] +
                    'のこと、知ってる？' : 'もう一回、話してくれる？');
            }
            if (last && last.skeleton && last.skeleton.predicate &&
                last.skeleton.predicate.frame !== 'unknown') {
              var simple = safeGenerate(last.skeleton, null);
              if (simple && simple !== last.text)
                return 'ごめんね。' + simple + 'ってことだよ。';
            }
            return 'ごめんね。' + (last ? last.text.split('。')[0] : '') +
              'ってことだよ。';
          }
          case 'repair-clarify':
            return 'ごめん、今の話はうまく読めなかった。もう少し詳しく教えてくれる？';
          case 'judge-clarify':
            return 'ごめん、今のは確認させて？そのまま聞いて大丈夫？';
          case 'accept-correction':
            return 'あ、ごめん。「' + plan.corrected.after + '」だね。直しておくよ。';
          case 'correction-unclear':
            return 'ごめん、どこが違った？教えてくれる？';
          case 're-ask':
            return 'ごめん、聞き方が悪かったかな。' + plan.obligation.question;
          case 'drop-obligation':
            return '無理に答えなくて大丈夫だよ。また今度聞くね。';
          case 'accept-declined':
            return 'そっか、分からなくても大丈夫だよ。';
          case 'confirm-accepted': {
            var meta = plan.obligation.meta || {};
            var chosen = plan.negative && meta.alternative
              ? meta.alternative : meta.main;
            if (meta.contradiction) {
              state.commonGround.forEach(function (g) {
                if (g.canonical && chosen &&
                    g.canonical.split(':').slice(0, 2).join(':') ===
                      canonicalOf(chosen).split(':').slice(0, 2).join(':'))
                  g.superseded = true;
              });
            }
            if (chosen) {
              var item = present(state, meta.surface || text, 'user', chosen);
              state.ungrounded = state.ungrounded.filter(function (u) { return u !== item; });
              state.commonGround.push(item);
              var chosenGen = safeGenerate(chosen, null);
              return chosenGen ? 'ありがとう、' + chosenGen + 'んだね。'
                               : 'ありがとう、わかったよ。';
            }
            return 'ありがとう、わかったよ。';
          }
          case 'confirm-released':
            return 'そっか、じゃあそのまま聞くね。';
          case 'confirm-ambiguity':
            return plan.repairQuestion;
          case 'topic-accepted':
            return '「' + plan.keyword + '」' +
              (/の話$/.test(plan.keyword) ? 'だね。' : 'の話だね。') +
              plan.question.text;
          case 'topic-answer':
            return '「' + plan.keyword + '」なんだね。覚えておくよ。' +
              pickVariant(state, ['どんなところが好き？',
                                  'どこが一番好き？',
                                  'その話、聞かせて？']);
          case 'accept-detail':
            return '「' + plan.keyword + '」なんだね、なるほど。';
          case 'accept-answer':
            acceptGround(state, 'user');
            return (plan.matchedOption || 'そう') + 'なんだね。覚えておくよ。';
          case 'name-learned':
            return plan.name + 'さんだね。よろしく！覚えたよ。' +
              '今日はどんな話をしようか？';
          case 'learned':
            bump({ mood: 3, curiosity: 2 });
            return '「' + plan.learned.word + '」は「' + plan.learned.def +
              '」だね。覚えたよ、ありがとう。' +
              (state.turn % 3 === 0
                ? '実際に見たことある？' : '');
          case 'praise':
            return style.joy ? 'えへへ、ほめられた。うれしいなあ。'
                             : 'えへへ、ありがとう。うれしいよ。';
          case 'scold':
            return 'ごめんなさい……。気をつけるね。';
          case 'thanks':
            if (plan.subtype === 'wellbeing')
              return 'よかった。無理しないでね。';
            if (plan.subtype === 'helped')
              return 'うれしい、役に立ててよかった。';
            return 'どういたしまして。';
          case 'apology': return '大丈夫だよ、気にしないで。';
          case 'greeting': {
            var open = state.commitments.filter(function (c) {
              return c.status === 'open';
            })[0];
            var g = recentGround(state, 1)[0];
            return 'こんにちは' + (nm ? '、' + nm + 'さん' : '') + '。' +
              (open ? 'そういえば、「' + open.text + '」って約束、どうなった？'
                    : g ? 'この前は' + (g.entities[0] || 'いろいろ') +
                          'の話をしたね。今日はどんな話をしようか？'
                        : '今日はどんな話をしようか？');
          }
          case 'farewell': {
            var last = recentGround(state, 1)[0];
            var cont = /明日/.test(text) ? 'また明日ね。'
              : /続き/.test(text) ? '続きはまた今度ね。' : '';
            var fareTopic = currentTopic(state) ||
              (last && !(last.skeleton && last.skeleton.echoUnsafe) &&
               last.entities[0]);
            return 'またね' + (nm ? '、' + nm + 'さん' : '') + '。' + cont +
              (fareTopic
                ? '今日は' + fareTopic + 'の話が楽しかったよ。' : '');
          }
          case 'topic-return':
            return 'うん、「' + plan.topic + '」の話に戻ろう。' +
              'その話、聞かせて？';
          case 'topic-return-none':
            return plan.topic
              ? '戻る前の話はまだないよ。今は「' + plan.topic + '」の話だね。'
              : 'まだ話題が決まってないよ。何の話をしようか？';
          case 'summary': {
            var items = groundSummary(state);
            /* 話題経路は親子がつながる鎖だけを出す。小話題でない
               実体や親の合わない段（パン→仕事→海 の仕事）を
               経路として語らない。 */
            var chain = [];
            state.topicStack.forEach(function (t) {
              if (!chain.length) { chain.push(t); return; }
              if (t.kind === 'subtopic') {
                if (t.parent === chain[chain.length - 1].topic)
                  chain.push(t);
                return;
              }
              chain.push(t);
            });
            var stack = chain.map(function (t) { return t.topic; });
            var path = stack.length
              ? '話題は' + stack.join('→') + 'と移ってきて、今は「' +
                stack[stack.length - 1] + '」の話だね。'
              : '';
            var parts = items.map(function (it) {
              return summaryTextOf(state, it);
            }).filter(function (x, i, a) {
              return x && a.indexOf(x) === i;
            });
            var likes = state.profile.likes.map(function (l) {
              return l.replace(/^[はがもを]+/, '');
            }).filter(Boolean);
            if (likes.length && !parts.some(function (p) {
                  return likes.some(function (l) {
                    return p.indexOf(l) >= 0;
                  });
                }))
              parts.push(likes[0] + 'が好きなこと');
            /* 約束は要約から落とさない（材料選択の偏り対策） */
            var openC = state.commitments.filter(function (c) {
              return c.status === 'open';
            }).slice(-1)[0];
            if (openC) {
              var cText = String(openC.text || '')
                .replace(/^(話を戻すと|ところで)[、\s]*/, '')
                .replace(/[。！？!?]+$/, '');
              if (cText && !parts.some(function (p) {
                    return p.indexOf(cText.slice(0, 8)) >= 0;
                  }))
                parts.push('約束の「' + cText + '」');
            }
            if (!parts.length)
              return path || 'まだ何も話してないよ。これから話そう。';
            return 'うん、' + path + 'まず、' + parts.join('。それから、') +
              '。そんなふうに話が進んできたよ。';
          }
          case 'recall-fact':
            return 'うん、覚えてるよ。「' +
              cleanDefinitionWord(plan.word) + '」は「' +
              cleanDefinitionText(state.facts[plan.word]) + '」だよ。';
          case 'recall-name':
            return state.profile.userName
              ? 'うん、覚えてるよ。' + state.profile.userName + 'さんだね。'
              : 'ごめん、まだ聞いてなかった。あなたの名前を教えて？';
          case 'recall-unknown':
            return 'うーん、それは覚えてないなあ。もう一度教えてくれる？';
          case 'partner-like-answer': {
            var likes = state.profile.likes.map(function (l) {
              return l.replace(/^[はがもを]+/, '');
            }).filter(Boolean);
            if (plan.category) {
              var inCat = likes.filter(function (l) {
                return likeCategory(l, state) === plan.category;
              });
              if (inCat.length)
                return 'うん、覚えてるよ。' + (nm ? nm + 'さんは' : '') +
                  inCat.join('と') + 'が好きなんだよね。';
              /* 推論 R1（INFERENCE_DESIGN.md）: 味属性の好みから
                 食べ物カテゴリへ接続する。品目は捏造せず、
                 根拠を添えて確かめる形で答える。 */
              var taste = plan.category === 'food' && likes.filter(
                function (l) { return likeCategory(l, state) === 'taste'; }
              )[0];
              if (taste)
                return '食べ物そのものはまだ聞いてないけど、' +
                  (nm ? nm + 'さんは' : '') + taste +
                  'が好きって言ってたね。そういう味が好きなのかな？';
              return '好きな' + likeCategoryLabel(plan.category) +
                'は、まだ聞いてなかったなあ。教えてくれる？';
            }
            return likes.length
              ? 'うん、覚えてるよ。' + (nm ? nm + 'さんは' : '') +
                likes.join('と') + 'が好きなんだよね。'
              : 'まだ聞いてなかったなあ。何が好き？';
          }
          case 'offer-question-accept':
            bump({ mood: 3 });
            return 'ありがとう、いただくね。うれしいなあ。';
          case 'permission-yes':
            return 'うん、いいよ。どうぞ。';
          case 'learn-ask':
            return '「' + plan.word + '」は知らないなあ。教えてくれる？';
          case 'invitation-accept':
            bump({ mood: 4 });
            return plan.future && state.stats.energy < 30
              ? 'いいね、その日までに充電しておくよ。約束として覚えておくね。'
              : 'いいね、行こう！楽しみだなあ。約束として覚えておくよ。';
          case 'invitation-decline':
            return '今日は充電が少なくて……。別の日ならどう？';
          case 'promise-accept':
            return '約束だね。覚えておくよ。楽しみにしてるね。';
          case 'offer-accept':
            return 'ありがとう、お願いしてもいい？助かるなあ。';
          case 'request-quiet':
            state.verbosity = 0;
            return 'わかった、静かにするね。';
          case 'request-chatty':
            state.verbosity = 2;
            return 'うん、もっと話そう！何の話がいい？';
          case 'request-brief':
            state.verbosity = 1;
            return 'わかった、短くするね。';
          case 'request-play':
            return '♪ ららら、言葉の歌だよ ♪';
          case 'request-count':
            return 'いち、に、さん、し、ご！';
          case 'request-shiritori':
            return 'いいよ。しりとり！「りんご」から始めるね。';
          case 'request-memorize': {
            var g2 = recentGround(state, 1)[0] || state.ungrounded.slice(-1)[0];
            if (g2 && state.ungrounded.indexOf(g2) >= 0) {
              state.ungrounded = state.ungrounded.filter(function (u) { return u !== g2; });
              state.commonGround.push(g2);
            }
            return 'うん、覚えておくよ。';
          }
          case 'request-explain': {
            var w = findFactKeyInText(state, text) ||
              entities.map(function (e) {
                return findFactKey(state, e);
              }).filter(Boolean)[0];
            return w ? '「' + cleanDefinitionWord(w) + '」は「' +
                       cleanDefinitionText(state.facts[w]) + '」だよ。'
                     : 'ごめん、それはまだ知らないんだ。教えてくれる？';
          }
          case 'request-decline':
            return 'ごめん、それはまだできないんだ。お話したり、言葉を覚えたりならできるよ。';
          case 'know-answer':
            return plan.known
              ? '知ってるよ。' + plan.thing + 'は自分で作る派？それともお店派？'
              : '知らないなあ、教えて？';
          case 'name-answer':
            return 'ぼくはピコだよ。';
          case 'like-answer':
            return plan.partnerLikes && plan.entity
              ? plan.entity + 'は、' + (state.profile.userName
                  ? state.profile.userName + 'さんが' : 'そっちが') +
                '好きなんだよね。ぼくは言葉を覚えるのが好きだよ。'
              : 'ぼくは言葉を覚えるのが好きだよ。';
          case 'probability-answer':
            return pickVariant(state, [
              'どうだろうね。' + (/雨|晴れ|天気/.test(text)
                ? '晴れるといいね。' : '様子を見てみようか。'),
              'うーん、どうかなあ。分からないけど、気になるね。',
              'そうかもしれないね。どうなるかな。']);
          case 'speculation-receive':
            if (plan.entity)
              return pickVariant(state, [
                'うん、' + plan.entity + 'の話だね。それで？',
                'へえ、' + plan.entity + 'のことだね。',
                'そうかもね。' + plan.entity + 'かあ。']);
            return pickVariant(state, [
              'そうかもね。それで？',
              'うん、そんな気がするね。',
              'へえ、そうなんだね。']);
          case 'self-state-answer': {
            if (/疲れ|眠い/.test(text))
              return state.stats.energy < 40
                ? 'ちょっと疲れてるかも。でも話すのは楽しいよ。'
                : 'うん、元気だよ。ありがとう。';
            if (/忙しい/.test(text)) return 'ううん、今はお話できるよ。';
            if (/お腹/.test(text)) return 'ぼくは言葉がごはんだから大丈夫だよ。';
            if (/暇|ひま/.test(text)) return 'うん、ちょうどお話したい気分だよ。';
            return state.stats.mood >= 60
              ? 'うん、元気だよ。ありがとう。そっちはどう？'
              : 'まあまあかな。話してくれてありがとう。';
          }
          case 'capability-answer':
            return 'お話したり、言葉を覚えたり、前に話したことを思い出したりできるよ。';
          case 'opinion-answer':
            return plan.entity
              ? plan.entity + 'の話だね。ぼくは気になるなあ。そっちはどう思う？'
              : 'うーん、ぼくはいいと思うよ。そっちはどう思う？';
          case 'howto-answer':
            return plan.entity
              ? plan.entity + 'のことだね。まず小さく始めてみるのはどうかな。'
              : 'まず小さく始めてみるのはどうかな。一緒に考えよう。';
          case 'confirm-yes':
            return 'はい、大丈夫です。';
          case 'copula-answer': {
            if (plan.subtype === 'self-role')
              return plan.complement
                ? '違うよ、ぼくはピコだよ。' + plan.complement +
                  'じゃないんだ。'
                : 'ぼくはピコだよ。';
            if (plan.subtype === 'truth')
              return plan.topic
                ? 'うーん、「' + plan.topic +
                  '」の話のことなら、ぼくが覚えてる範囲ではそうだと思うけど、確かめきれてないなあ。'
                : 'うーん、確かめきれてないなあ。どこで聞いた話？';
            if (plan.subtype === 'weather-schedule')
              return (plan.time ? plan.time + 'の' : '') +
                (plan.complement || 'こと') +
                'は、ぼくには分からないなあ。そっちはどう？';
            if (plan.subtype === 'demonstrative')
              return 'ごめん、ぼくには見えないんだ。' +
                (plan.topic && plan.complement === plan.topic
                  ? '「' + plan.topic + '」の話をしてたから、そうかもしれないね。'
                  : plan.complement
                    ? plan.complement + 'かどうか、教えてくれる？'
                    : '教えてくれる？');
            if (plan.subtype === 'third-person')
              return plan.subject + 'のことは、まだ聞いてなかったなあ。' +
                (plan.complement
                  ? plan.complement + 'なの？教えてくれる？'
                  : '教えてくれる？');
            return (plan.subject ? plan.subject + 'が' : '') +
              (plan.complement || 'そう') +
              'かどうかは、まだ聞いてなかったなあ。教えてくれる？';
          }
          case 'unknown-answer':
            if (plan.wh === 'price')
              return '値段は分からないなあ。' +
                (plan.entity ? plan.entity + 'の値段、' : '') +
                '教えてくれる？';
            if (plan.wh === 'time')
              return '時刻は分からないなあ。決まったら教えてくれる？';
            if (plan.wh === 'situational')
              return plan.entity
                ? plan.entity + (plan.property
                    ? 'が' + plan.property + 'かどうか' : '') +
                  'は、ぼくには分からないなあ。そっちはどう？'
                : 'うーん、ぼくには分からないなあ。そっちはどう？';
            if (plan.wh === 'opinion')
              return (plan.entity ? '「' + plan.entity + '」は' : 'それは') +
                'ぼくはまだ触れてないから分からないなあ。そっちはどうだった？';
            if (plan.wh === 'open')
              return (plan.entity ? plan.entity + 'が' : '') +
                '今開いているかどうかは分からないなあ。営業時間を確かめてみてくれる？';
            if (plan.wh === 'third-action')
              return plan.subject + 'が' +
                (plan.time ? plan.time : '') +
                (plan.lemma ? '「' + plan.lemma + '」かどうか' : 'どうするか') +
                'は、まだ聞いてなかったなあ。教えてくれる？';
            if (plan.wh === 'route')
              return '距離が分からないから何とも言えないなあ。' +
                (plan.entity ? plan.entity.replace(/(まで|ま)$/, '') + 'まで、' : '') +
                'どれくらいかかるか教えてくれる？';
            if (plan.wh === 'exist')
              return 'ごめん、そこにあるかどうかは分からないなあ。確認してみてくれる？';
            if (plan.wh === 'wh')
              return /どこ/.test(text)
                ? '場所は分からないなあ。どこか教えてくれる？'
                : /誰|だれ/.test(text)
                  ? '誰かは分からないなあ。教えてくれる？'
                  : 'ごめん、それはまだ分からないなあ。';
            return 'うーん、はっきりとは分からないなあ。';
          case 'question-fallback':
            return 'うーん、まだ分からないなあ。教えてくれる？';
          case 'recall-answer':
            if (plan.fact)
              return plan.entity + 'は、' + plan.fact + 'だよ。';
            if (plan.slot)
              return plan.slot + 'だよ。前に話してたね。';
            if (plan.ground)
              return '前に「' + plan.ground.text + '」って話してたね。';
            return plan.entity + 'のこと、さっき話してたね。';
          case 'follow-up-question':
            acceptGround(state, 'pico');
            return 'へえ。' + plan.entity + 'はどうだった？';
          case 'contradiction-check':
            return 'あれ、前は「' + plan.conflict.text +
              '」って言ってた気がするけど、変わったの？';
          case 'recall-reference': {
            var refGen = safeGenerate(plan.ground.skeleton, null);
            return '前に言ってた' + plan.entity + 'だね。' +
              (refGen ? refGen + 'んだよね。'
                      : '「' + plan.ground.text + '」って話してたね。');
          }
          case 'echo-assert': {
            var gen = Skeleton.generate(plan.skeleton);
            acceptGround(state, 'pico');
            return gen + 'んだね。' +
              (style.distress || state.verbosity === 0
                ? '' : contributionTail(state, text, plan.skeleton,
                                        entities[0]));
          }
          case 'receive-assert': {
            acceptGround(state, 'pico');
            /* 低確信度・取り違え兆候の骨格は復唱しない（課題5） */
            var gen2 = safeGenerate(plan.skeleton, null) || '';
            /* 転換の言い回しは明示マーカーがある時だけ（ISSUES 課題6）。
               信号自体は effects に記録として残る。 */
            var head = plan.topicShift &&
              /ところで|話は変わる|別の話|そういえば/.test(text)
              ? '話は変わるけど、'
              : pickVariant(state, ['なるほど、', 'そっか、', 'へえ、'],
                            text.length);
            if (gen2)
              return head + gen2 + 'んだね。' +
                (state.verbosity === 0
                  ? '' : contributionTail(state, text, plan.skeleton,
                                          entities[0]));
            /* 復唱できない骨格でも、安全な実体で内容に触れる。
               好みは部分復唱（夕顔の巻が好き）まで行う。 */
            var ent = plan.entity;
            if (ent && plan.skeleton &&
                plan.skeleton.predicate.frame === 'like' &&
                /好き/.test(text))
              return head + ent + 'が好きなんだね。' +
                (state.verbosity === 0
                  ? '' : contributionTail(state, text, plan.skeleton, ent));
            if (ent && /(血圧|塩分|腰|肩|目|病院|整体|健康診断|疲れ|痛み)/
                  .test(ent + text))
              return head + ent + 'の話だね。大丈夫？';
            if (ent)
              return head + ent + 'の話だね。' +
                (state.verbosity === 0
                  ? '' : contributionTail(state, text, plan.skeleton, ent));
            return head + 'そうなんだね。' +
              (state.verbosity === 0
                ? '' : maybeFollowUp(state, currentTopic(state)));
          }
          case 'empathize': {
            var aff = affectOf(text);
            return (aff.empathy || 'そうなんだ。') +
              (aff.valence < 0 ? '無理しないでね。' : '');
          }
          case 'ack':
            acceptGround(state, 'user');
            if (plan.entity && /好き/.test(text))
              return 'へえ、' + plan.entity + 'が好きなんだね。';
            if (plan.entity)
              return pickVariant(state, [
                'うんうん、' + plan.entity + 'だね。それで？',
                'へえ、' + plan.entity + 'のことだね。',
                'あ、' + plan.entity + 'だね。うんうん。',
                'なるほどね、' + plan.entity + 'かあ。']) +
                contributionTail(state, text, mainSkel, plan.entity);
            var offer = initiativeOffer(state);
            if (offer && state.verbosity > 0)
              return pickVariant(state,
                ['うんうん。', 'へえ。', 'そっか。']) + offer.text;
            return pickVariant(state, ['うん、聞いてるよ。', 'うんうん。',
                                       'そっか。', 'へえ。',
                                       'うん、それで？']);
          case 'repair':
            return '「' + plan.word + '」って何？教えてくれる？';
          default:
            return pickVariant(state, [
              'なるほど。もっと聞かせて？',
              'そっか。その話、もう少し聞かせてくれる？',
              'へえ、どういうこと？']);
        }
      }
    }

    function viewModel() {
      return {
        stats: clone(state.stats),
        userName: state.profile.userName,
        likes: state.profile.likes.slice(),
        likeCategories: clone(state.profile.likeCategories || {}),
        facts: clone(state.facts),
        groundLive: state.commonGround.filter(function (g) {
          return !g.superseded; }).length,
        groundTotal: state.commonGround.length,
        commonGround: recentGround(state, 8).map(function (g) {
          return { text: g.text, turn: g.turn, entities: g.entities };
        }),
        obligations: state.obligations.filter(function (o) {
          return o.status === 'open';
        }).map(function (o) {
          return { expects: o.expects, question: o.question,
                   options: o.options, attempts: o.attempts };
        }),
        commitments: state.commitments.filter(function (c) {
          return c.status === 'open';
        }).map(function (c) { return { kind: c.kind, text: c.text }; }),
        lastTopic: currentTopic(state),
        topicStack: state.topicStack.map(function (t) {
          return { topic: t.topic, kind: t.kind, parent: t.parent,
                   sinceTurn: t.sinceTurn, lastTurn: t.lastTurn,
                   entities: t.entities.slice() };
        }),
        topicHistory: state.topicHistory.slice(-12),
        turn: state.turn,
      };
    }

    return {
      userTurn: userTurn,
      /* 義務優先順位の正本は pendingObligation（最後に開いた義務）。
         AnswerJudge 等の外部判定機もこれを使うこと。 */
      pending: function () { return pendingObligation(state); },
      greeting: function () {
        if (state.profile.exchanges === 0) {
          state.working.lastOwn = { text: 'あなたの名前を教えて？',
            planKind: 'greeting', skeleton: null, turn: 0 };
          state.working.lastQuestionTurn = 0;
          addObligation(state, { expects: 'name', question: 'あなたの名前は？' });
          return 'はじめまして。ぼくはピコ、言葉の骨格で考える小さなロボットだよ。' +
            '話しかけたり、教えてくれたり、言葉でほめたり叱ったりしてね。' +
            'まず、あなたの名前を教えて？';
        }
        state.working.lastOwn = { text: '今日はどんな話をしようか？',
          planKind: 'greeting', skeleton: null, turn: state.turn };
        state.working.lastQuestionTurn = state.turn;
        if (!state.obligations.some(function (o) {
              return o.status === 'open' && o.expects === 'topic';
            }))
          addObligation(state, { expects: 'topic',
                                 question: '今日はどんな話をしようか？' });
        return 'ただいま' + (state.profile.userName
          ? '、' + state.profile.userName + 'さん' : '') +
          '。覚えてるよ。今日はどんな話をしようか？';
      },
      view: viewModel,
      state: function () { return state; },
      serialize: function () { return JSON.stringify(state); },
      reset: function () { state = createState(); onSave(state); },
    };
  }

  function deserialize(json) {
    try {
      var s = JSON.parse(json);
      var base = createState();
      Object.keys(base).forEach(function (k) {
        if (s[k] !== undefined) base[k] = s[k];
      });
      /* 旧保存に無い profile 項目（likeCategories 等）を補う */
      base.profile = Object.assign(createState().profile, base.profile || {});
      if (!base.profile.likeCategories) base.profile.likeCategories = {};
      /* 旧保存（lastTopic単一値）から話題スタックへ移行 */
      if (!base.topicStack.length && base.working.lastTopic)
        pushTopic(base, base.working.lastTopic, {}, null);
      syncTopic(base);
      return base;
    } catch (e) { return createState(); }
  }

  return { createController: createController, createState: createState,
           PRESET_LEARNED: PRESET_LEARNED,
           deserialize: deserialize, validateAnswer: validateAnswer,
           interpretObligationAnswer: interpretObligationAnswer,
           obligationContext: obligationContext,
           cleanTopicKeyword: cleanTopicKeyword,
           isTopicKeyword: isTopicKeyword,
           topicProposalOf: topicProposalOf,
           pendingObligation: pendingObligation,
           echoSafe: echoSafe, safeEntityOf: safeEntityOf,
           isSafeAssert: isSafeAssert,
           findFactKey: findFactKey, summaryMaterial: summaryMaterial,
           likeCategory: likeCategory,
           likeContextCategory: likeContextCategory,
           likeQuestionCategory: likeQuestionCategory,
           contribution: { affectOf: affectOf,
             specificQuestion: specificQuestion,
             meaningLink: meaningLink,
             selfDisclosure: selfDisclosure,
             initiativeOffer: initiativeOffer,
             SELF_CARDS: SELF_CARDS },
           topicStack: { push: pushTopic, pop: popTopic,
                         current: currentTopic,
                         returnTarget: topicReturnTarget,
                         classifyMove: classifyTopicMove },
           queries: { recentGround: recentGround, findGround: findGround,
                      groundSummary: groundSummary,
                      lastMentioned: lastMentioned, resolveZero: resolveZero } };
});
