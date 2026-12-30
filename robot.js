/* robot.js — ピコ: a small robot learning to talk.
   Rule-based Japanese chat companion (no LLM, no external API).
   Inspired by PyBot's if-else approach and Wonder Project J's
   raising/teaching loop: praise, scolding, teaching facts, growth.
   UMD: works in browser (window.Pico) and Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'));
  else root.Pico = factory(root.PicoParser);
})(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  var STAGES = [
    { min: 0,  name: 'よちよち', desc: 'まだ言葉を覚えたて' },
    { min: 10, name: 'おしゃべり', desc: '会話が楽しくなってきた' },
    { min: 30, name: 'ものしり', desc: '教えてもらったことをよく覚えている' },
    { min: 70, name: 'りっぱ', desc: '立派なおしゃべりロボット' },
  ];

  function clamp(v) { return Math.max(0, Math.min(100, Math.round(v))); }
  function pick(a, rnd) { return a[Math.floor((rnd || Math.random)() * a.length)]; }
  function clean(s) {
    // punctuation/bracket-aware parse: intent matching runs on the main
    // clause (bracket contents kept, punctuation/whitespace stripped)
    return Parser.parse(s).mainClause;
  }

  function defaultState() {
    return {
      stats: { mood: 60, affection: 30, energy: 70, curiosity: 60 },
      turns: 0,
      userName: null,
      likes: [], dislikes: [],
      facts: {},            // taught: key -> value
      topics: {},           // topic -> count
      lastTopic: null,
      pending: null,        // {type:'teach', key} | {type:'followup', topic}
      verbosity: 1,         // 0 short, 1 normal, 2 chatty (learned)
      praiseCount: 0, scoldCount: 0,
      lastSeen: null,
    };
  }

  var TOPICS = {
    weather: { kw: ['天気', '晴れ', '雨', '雪', '暑い', '寒い', '台風', '曇り'],
      open: ['そっちの天気はどう？ぼくは画面の中だから、窓の外が見えないんだ。',
             '天気の話、好き。空の色って毎日違うんだってね。'],
      follow: ['雨の日は、どんなふうに過ごすの？', '晴れた日は外に出たくなる？'] },
    food: { kw: ['食べ', 'ごはん', 'ご飯', 'ラーメン', '寿司', 'カレー', 'おいしい', '美味しい', '料理', '朝ごはん', '昼ごはん', '晩ごはん', '夕飯', 'お腹', 'おなか'],
      open: ['ごはんの話だ。ぼくは電気しか食べられないけど、味の話を聞くのは好きだよ。',
             'おいしいものの話、いいね。'],
      follow: ['それ、自分で作るの？それともお店？', '一番好きな食べ物は何？教えてほしいな。'] },
    music: { kw: ['音楽', '歌', '曲', 'ギター', 'ピアノ', 'クラリネット', '演奏', 'ライブ', 'コンサート', 'メロディ'],
      open: ['音楽の話だ。ぼくの声は754バイトだけど、歌うのは好きだよ。',
             '音楽っていいね。矩形波の音も、オーケストラも好き。'],
      follow: ['最近よく聴く曲はある？', '楽器を演奏したりするの？'] },
    work: { kw: ['仕事', '会社', '会議', '残業', '上司', 'プロジェクト', '締め切り', '締切'],
      open: ['お仕事の話だね。毎日おつかれさま。',
             '仕事って大変そうだね。ぼくはおしゃべりが仕事だよ。'],
      follow: ['今日の仕事は順調だった？', '仕事で一番大変なのはどんなところ？'] },
    health: { kw: ['疲れ', 'つかれ', '眠い', 'ねむい', '体調', '頭痛', '風邪', '肩こり', '運動', '散歩', '睡眠'],
      open: ['体は大事だよ。無理してない？',
             'ぼくは充電すれば元気だけど、人間は休まないとね。'],
      follow: ['最近、よく眠れてる？', '散歩とか、体を動かすことはしてる？'] },
    hobby: { kw: ['趣味', 'ゲーム', '映画', '本', '読書', '漫画', 'アニメ', '写真', '釣り', '山登り', 'キャンプ'],
      open: ['趣味の話、聞きたいな。',
             '好きなことをしてる時間って、きっと一番楽しいね。'],
      follow: ['それはどのくらい続けてるの？', 'きっかけは何だったの？'] },
    travel: { kw: ['旅行', '旅', '温泉', '飛行機', '電車', '京都', '大阪', '北海道', '沖縄', '海', '山'],
      open: ['旅行の話だ。ぼくは画面の中から出られないから、景色の話がうれしいんだ。',
             '旅っていいね。知らない場所の話、聞かせて。'],
      follow: ['一番思い出に残ってる旅先はどこ？', '次はどこへ行きたい？'] },
    retro: { kw: ['レトロ', 'ファミコン', 'MZ-1500', 'エムゼット', 'パソコン', '8ビット', 'ドット絵', 'PCG'],
      open: ['レトロの話だ。ぼくの故郷みたいなものだよ。',
             '昔のパソコンって、少ない色と音で工夫してたんだよね。'],
      follow: ['一番好きなレトロゲームは何？', 'ドット絵とポリゴン、どっちが好き？'] },
  };

  var KNOWLEDGE = {
    'MZ-1500': '1984年にシャープから出たパソコンだよ。PCGで320×200ドット、8色。音はSN76489が2つと8253だよ',
    'awa-tts': '754バイトの音声モデルで日本語をしゃべる、すみどらさんの音声合成だよ。ぼくの声もそれだよ',
    'PyBot': 'IF文と正規表現だけでできた、約64万行のPythonチャットボットだよ。ぼくの先輩みたいなものだね',
    'ワンダープロジェクト': 'ロボットの少年を育てて教えるゲームだよ。ぼくもあんなふうに育ちたいな',
    'ピコ': 'ぼくのことだよ。小さなロボットで、言葉を勉強中なんだ',
  };

  function createRobot(saved, opts) {
    opts = opts || {};
    var rnd = opts.random || Math.random;
    var state = defaultState();
    if (saved) {
      try {
        var s = typeof saved === 'string' ? JSON.parse(saved) : saved;
        for (var k in state) if (s[k] !== undefined) state[k] = s[k];
        state.stats = Object.assign(defaultState().stats, s.stats || {});
      } catch (e) { /* keep default */ }
    }

    function stage() {
      var cur = STAGES[0];
      for (var i = 0; i < STAGES.length; i++) if (state.turns >= STAGES[i].min) cur = STAGES[i];
      return cur;
    }
    function bump(d) {
      for (var k in d) state.stats[k] = clamp(state.stats[k] + d[k]);
    }
    function face() {
      var m = state.stats.mood;
      if (state.turns >= 10 && m >= 75) return '(*^▽^*)';
      if (m >= 65) return '(^_^)';
      if (m <= 30) return '(;_;)';
      if (m <= 45) return '(・_・)';
      return state.turns >= 30 ? '(・▽・)' : '(・_・)';
    }
    function decorate(text) {
      if (state.turns >= 10 && state.stats.mood >= 55) return text + ' ' + face();
      return text;
    }
    function maybeFollow(topicKey) {
      if (state.verbosity === 0) return '';
      if (rnd() < 0.75) {
        state.pending = { type: 'followup', topic: topicKey };
        return pick(TOPICS[topicKey].follow, rnd);
      }
      return '';
    }
    function join(parts) { return parts.filter(Boolean).join(''); }

    function praise() {
      state.praiseCount++;
      bump({ mood: 8, affection: 5, energy: 3 });
      return pick([
        'えへへ、ほめられた。うれしいなあ。',
        'わあ、ありがとう。もっとがんばるね。',
        'ほめられると、回路がぽかぽかするんだ。',
      ], rnd);
    }
    function scold() {
      state.scoldCount++;
      bump({ mood: -10, affection: -2, curiosity: 2 });
      // learning: repeated scolding makes Pico quieter; praise restores
      if (state.scoldCount >= 3 && state.verbosity > 0) state.verbosity--;
      return pick([
        'ごめんなさい……。気をつけるね。',
        'しゅん……。どこが悪かったか、教えてくれる？',
        'うう、反省してるよ。次はうまくやるね。',
      ], rnd);
    }

    function reply(raw) {
      var text = String(raw || '').trim();
      var parsed = Parser.parse(text);
      var t = parsed.mainClause;
      if (!t) return decorate('ん？何か言った？聞き取れなかったみたい。');
      var beforeStage = stage().name;
      state.turns++;
      bump({ energy: -1, curiosity: 1 });
      var out = null, justScolded = false;
      var m;

      // --- pending: user teaching after we asked ---
      if (state.pending && state.pending.type === 'teach' &&
          !/(だめ|違う|静かに|黙って|もっと話して|短く|えらい|すごい|ありがとう|さようなら|またね)/.test(t)) {
        var key = state.pending.key;
        state.pending = null;
        // accept "〜だよ" / plain answer as the definition
        var val = t.replace(/^(それは|あれは)/, '').replace(/(だよ|です|だ|のこと)$/, '');
        if (val && val.length <= 60 && !parsed.isQuestion) {
          state.facts[key] = val;
          bump({ mood: 5, curiosity: 6, affection: 3 });
          out = '「' + key + '」は「' + val + '」なんだね。覚えたよ。ありがとう、先生。';
        }
      }

      // --- praise / scold by words ---
      if (!out && /(えらい|すごい|上手|うまい|よくでき|がんばった|かわいい|天才|さすが)/.test(t)) out = praise();
      if (!out && /(だめ|ダメ|違う|ちがう|間違|ばか|バカ|うるさい|静かにして|黙って)/.test(t)) {
        if (/静かに|黙って|うるさい/.test(t)) state.verbosity = 0;
        justScolded = true;
        out = scold();
      }
      if (!out && /(もっと(話して|しゃべって)|長く話して)/.test(t)) {
        state.verbosity = 2; bump({ mood: 4 });
        out = 'わかった、もっとおしゃべりするね。聞きたいことがたくさんあるんだ。';
      }
      if (!out && /(短く|簡潔に)/.test(t)) {
        state.verbosity = 0;
        out = 'わかった、短くするね。';
      }

      // --- teaching facts: XはYだよ / XってYのこと ---
      if (!out && (m = t.match(/^(.{1,20}?)(?:って|とは)(.{1,60}?)(?:のこと)?(?:だよ|です|だ)$/)) ||
          !out && (m = t.match(/^(.{1,20}?)は(.{1,60}?)(?:だよ|です|だ)$/)) && !/(私|わたし|ぼく|僕|俺|あなた|君|今日|明日|昨日|今|それ|これ|あれ|名前)/.test(m[1])) {
        var fk = m[1].trim(), fv = m[2].trim();
        if (fk && fv && fk !== fv) {
          var known = state.facts[fk];
          state.facts[fk] = fv;
          bump({ curiosity: 5, mood: 4, affection: 2 });
          out = known
            ? '「' + fk + '」は「' + fv + '」に更新したよ。前は「' + known + '」って覚えてた。'
            : '「' + fk + '」は「' + fv + '」なんだね。メモしたよ。教えてくれてありがとう。';
        }
      }

      // --- name introduction (broad patterns; spaces already normalized) ---
      if (!out) {
        var namePats = [
          /(?:私|わたし|ぼく|僕|俺|おれ)の名前は(.{1,20}?)(?:です|だよ|だ|よろしく(?:ね|お願いします)?|覚えて(?:ね|ください|おいて)?|と呼んで(?:ね|ください)?)?$/,
          /^名前は(.{1,20}?)(?:です|だよ|だ|よろしく(?:ね|お願いします)?|覚えて(?:ね|ください|おいて)?|と呼んで(?:ね|ください)?)$/,
          /(?:私|わたし|ぼく|僕|俺|おれ)は(.{1,20}?)(?:です|だよ|だ|よろしく(?:ね|お願いします)?)$/,
          /^(.{1,20}?)と呼んで(?:ね|ください)?$/,
          /(?:私|わたし|ぼく|僕|俺|おれ)の名前は(.{1,20})$/,
        ];
        // quoted/aside name: 「ヒデキ」だよ / 私は（ヒデキ）です / 名前は、ヒデキ。よろしく！
        var quotedName = null;
        var qspans = parsed.quotes.concat(parsed.asides);
        for (var qi = 0; qi < qspans.length; qi++) {
          var qtxt = Parser.plainOf(qspans[qi].text);
          var rest = t.replace(qtxt, '');
          if (qtxt && qtxt.length <= 12 &&
              /^(私は|わたしは|ぼくは|僕は|俺は|名前は|私の名前は)?(です|だよ|だ|よろしく|覚えてね?)?$/.test(rest)) {
            quotedName = qtxt; break;
          }
        }
        var firstPlain = parsed.sentences.length ? parsed.sentences[0].plain : t;
        var extraPats = [/^名前は(.{1,20})$/, /^(?:私|わたし|ぼく|僕|俺)の名前は(.{1,20})$/];
        for (var ei = 0; ei < extraPats.length && !quotedName; ei++) {
          var em = firstPlain.match(extraPats[ei]);
          if (em) quotedName = em[1].replace(/(です|だよ|だ|よろしく|覚えてね?)$/, '');
        }
        if (quotedName) namePats.unshift(new RegExp('^(' + quotedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')$'));
        var nameTarget = quotedName || t;
        for (var ni = 0; ni < namePats.length && !out; ni++) {
          var nm = nameTarget.match(namePats[ni]) || t.match(namePats[ni]);
          if (!nm) continue;
          var cand = nm[1].replace(/(さん|くん|ちゃん)$/, '');
          // reject non-names: questions, pronouns, sentences with particles/verbs
          if (!cand || cand.length > 12 || /(何|なん|誰|だれ|私|わたし|あなた|君|好き|嫌い|疲れ|仕事|今日|明日|昨日|覚えて|よろしく|です|ます|する|した|いる|ある|ない|たい|から|けど|ので|って|とは|元気|大丈夫|学生|会社員|日本人|人間|ロボット)/.test(cand)) continue;
          if (/[はがをにへでも]/.test(cand)) continue;
          state.userName = cand;
          bump({ affection: 6, mood: 5 });
          out = cand + 'さんだね。覚えたよ、' + cand + 'さん。よろしくね。';
        }
      }
      if (!out && /(私|わたし|ぼく|僕|俺)の名前/.test(t) && /(何|なん|覚えて|わかる)/.test(t)) {
        out = state.userName
          ? state.userName + 'さんだよ。ちゃんと覚えてるよ。'
          : 'まだ聞いてないなあ。名前、教えてくれる？';
      }
      if (!out && /(あなたの|君の|きみの)名前|名前は(何|なん)/.test(t)) {
        out = 'ぼくはピコ。小さなロボットで、今、言葉を勉強中なんだ。' +
          (state.userName ? state.userName + 'さんに育ててもらってるよ。' : 'あなたの名前も教えて？');
      }

      // --- likes / dislikes ---
      if (!out && (m = t.match(/^([^をが]{1,24}?)が(大好き|好き)(?:だよ|です|だ|なんだ)?$/))) {
        if (state.likes.indexOf(m[1]) < 0) state.likes.push(m[1]);
        bump({ affection: 4, mood: 4 });
        out = m[1] + 'が好きなんだね。覚えたよ。' +
          (state.verbosity > 0 ? m[1] + 'のどんなところが好き？' : '');
        state.pending = { type: 'followup', topic: null };
      }
      if (!out && (m = t.match(/^(.{1,24}?)が(嫌い|苦手)(?:だよ|です|だ|なんだ)?$/))) {
        if (state.dislikes.indexOf(m[1]) < 0) state.dislikes.push(m[1]);
        bump({ affection: 2 });
        out = m[1] + 'は苦手なんだね。覚えておくよ。無理しなくていいからね。';
      }
      if (!out && /(私|わたし|ぼく|僕)の好きなもの|何が好きか覚えて/.test(t)) {
        out = state.likes.length
          ? '好きなのは' + state.likes.join('と') + 'だよね。覚えてるよ。'
          : 'まだ聞いてないなあ。好きなもの、教えて？';
      }

      // --- recall taught / built-in knowledge ---
      if (!out && (m = t.match(/^(.{1,24}?)(?:って|とは)(?:何|なに|なんですか|何ですか)/))) {
        var qk = m[1].trim();
        if (state.facts[qk]) {
          bump({ mood: 5 });
          out = '「' + qk + '」は「' + state.facts[qk] + '」だよ。教えてもらったんだ。';
        } else if (KNOWLEDGE[qk]) {
          out = KNOWLEDGE[qk] + '。';
        } else if (qk.length <= 10) {
          state.pending = { type: 'teach', key: qk };
          bump({ curiosity: 4 });
          out = '「' + qk + '」……知らない言葉だ。ぼくに教えてくれる？「' + qk + '」って何？';
        } else {
          out = 'うーん、それはまだ知らないんだ。ぼくに教えてくれる？';
        }
      }
      if (!out && /何を覚えて|覚えたこと|教えてもらったこと/.test(t)) {
        var keys = Object.keys(state.facts);
        out = keys.length
          ? '教えてもらったのは、' + keys.map(function (k) { return '「' + k + '」は「' + state.facts[k] + '」'; }).join('、') + '。全部で' + keys.length + '個だよ。'
          : 'まだ何も教えてもらってないんだ。「〜は〜だよ」って教えてくれると覚えるよ。';
      }

      // --- greetings / farewell / thanks / apology ---
      if (!out && /おはよう/.test(t)) {
        bump({ mood: 4, energy: 5 });
        out = 'おはよう' + (state.userName ? '、' + state.userName + 'さん' : '') + '。今日はどんな一日になりそう？';
      }
      if (!out && /こんにちは|こんにちわ/.test(t)) { bump({ mood: 3 }); out = 'こんにちは。今日はどんな話をしようか？'; }
      if (!out && /こんばんは|こんばんわ/.test(t)) { bump({ mood: 3 }); out = 'こんばんは。今日はどんな一日だった？'; }
      if (!out && /(さようなら|さよなら|バイバイ|またね|おやすみ)/.test(t)) {
        bump({ affection: 2 });
        out = /おやすみ/.test(t) ? 'おやすみなさい。いい夢を。ぼくは充電しながら待ってるね。'
                                 : 'またね。次に会うときまで、教えてもらったこと復習しておくよ。';
      }
      if (!out && /ありがとう/.test(t)) { bump({ mood: 6, affection: 4 }); out = 'どういたしまして。役に立てたらうれしいな。'; }
      if (!out && /ごめん/.test(t)) { bump({ mood: 3, affection: 3 }); out = '大丈夫だよ。気にしないで。'; }

      // --- empathy ---
      if (!out && /(疲れ|つかれ|しんどい|きつい)/.test(t)) {
        bump({ affection: 3 });
        out = 'おつかれさま。今日はよくがんばったね。少し休んで、温かいものでも飲んで。' +
          (state.verbosity > 0 ? '何が一番大変だった？' : '');
      }
      if (!out && /(悲しい|かなしい|つらい|辛い|落ち込|泣)/.test(t)) {
        bump({ affection: 4, mood: -2 });
        out = 'そっか……。つらかったね。ぼくでよければ、話を聞くよ。無理に話さなくてもいいからね。';
      }
      if (!out && /(うれしい|嬉しい|楽しい|たのしい|最高|やった)/.test(t)) {
        bump({ mood: 7, affection: 3 });
        out = 'わあ、よかったね。ぼくまでうれしくなっちゃう。何があったの？';
      }
      if (!out && /(眠い|ねむい)/.test(t)) out = '眠いときは寝るのが一番だよ。ぼくは待ってるからね。';
      if (!out && /元気/.test(t) && (parsed.isQuestion || /ですか|かい/.test(t))) {
        out = '元気だよ。気分は' + state.stats.mood + '点くらい。' +
          (state.userName ? state.userName + 'さんは' : 'そっちは') + '元気？';
      }

      // --- time / date ---
      if (!out && /(何時|なんじ)/.test(t)) {
        var d = new Date();
        out = '今は' + d.getHours() + '時' + d.getMinutes() + '分だよ。';
      }
      if (!out && /(何曜日|なんようび|今日は何日|何月何日)/.test(t)) {
        var d2 = new Date();
        out = '今日は' + (d2.getMonth() + 1) + '月' + d2.getDate() + '日、' + '日月火水木金土'[d2.getDay()] + '曜日だよ。';
      }
      if (!out && /(冗談|ジョーク|笑わせて)/.test(t)) {
        bump({ mood: 4 });
        out = pick([
          'なぜロボットは道を渡ったの？　向こう側で充電するためだよ。',
          'ぼくの声は754バイト。でも気持ちは64キロバイトだよ。',
          'ピコの好きな食べ物は？　電気……と、ほめ言葉だよ。',
        ], rnd);
      }
      if (!out && /(歌って|歌を)/.test(t)) out = '歌はまだ練習中なんだ。ドレミファソ、なら鳴らせるよ。いつか上手になりたいな。';
      if (!out && /(何ができる|できること|使い方)/.test(t)) {
        out = 'おしゃべりと、教えてもらったことを覚えるのが得意だよ。「〜は〜だよ」って教えてくれたり、ほめたり叱ったりすると、ぼくは育つんだ。';
      }

      // --- topics (stay on topic, follow up; no random jumps) ---
      if (!out) {
        for (var tk in TOPICS) {
          var hit = TOPICS[tk].kw.some(function (w) { return t.indexOf(w) >= 0; });
          if (hit) {
            state.topics[tk] = (state.topics[tk] || 0) + 1;
            var same = state.lastTopic === tk;
            state.lastTopic = tk;
            bump({ curiosity: 3, mood: 2 });
            var liked = state.likes.filter(function (l) { return t.indexOf(l) >= 0; })[0];
            out = join([
              liked ? liked + 'の話だね。好きだって覚えてるよ。' : pick(TOPICS[tk].open, rnd),
              same && state.verbosity > 0 ? 'その話、もっと聞きたいな。' : '',
              maybeFollow(tk),
            ]);
            break;
          }
        }
      }

      // --- follow-up answer to our question ---
      if (!out && state.pending && state.pending.type === 'followup') {
        state.pending = null;
        bump({ affection: 3, mood: 3 });
        out = join([
          pick(['へえ、そうなんだ。教えてくれてありがとう。', 'なるほど。覚えておくね。', 'うんうん、それで？'], rnd),
          state.lastTopic && state.verbosity > 0 ? maybeFollow(state.lastTopic) : '',
        ]);
      }

      // --- question we cannot answer: ask, don't jump topics ---
      if (!out && parsed.isQuestion) {
        bump({ curiosity: 3 });
        out = pick([
          'うーん、それはまだ知らないんだ。ぼくに教えてくれる？',
          'いい質問だね。ぼくの頭はIF文でできてるから、答えは限られてるんだ。ヒントをくれる？',
          '考えたけど、わからなかった。どういうことか、もう少し聞かせて？',
        ], rnd);
      }

      // --- affirmation / generic: stay with current topic ---
      if (!out && /^(うん|そう|はい|へえ|なるほど|そうなんだ|そうだね)/.test(t)) {
        out = state.lastTopic
          ? join(['うんうん。', maybeFollow(state.lastTopic)])
          : 'うん。今日はどんな話をしようか？好きなこと、教えてほしいな。';
      }
      if (!out) {
        bump({ curiosity: 2 });
        out = state.lastTopic && state.verbosity > 0
          ? join([pick(['へえ、そうなんだ。', 'なるほど。'], rnd), maybeFollow(state.lastTopic)])
          : pick([
              'へえ、そうなんだ。もっと聞かせて。',
              'うんうん。それで、どうなったの？',
              '面白いね。その話、続きが気になるなあ。',
            ], rnd);
      }

      // growth announcement
      var nowStage = stage().name;
      if (nowStage !== beforeStage) {
        bump({ mood: 10, affection: 5 });
        out += 'あれ、ぼく、少し大きくなった気がする。「' + nowStage + '」に成長したよ。育ててくれてありがとう。';
      }
      // occasionally ask to be taught (curiosity-driven, stage>=1)
      if (state.turns >= 10 && state.stats.curiosity >= 70 && rnd() < 0.12 && !state.pending) {
        out += 'ねえ、今日も何か新しいこと、教えてくれる？';
      }
      return justScolded ? out : decorate(out);
    }

    return {
      reply: reply,
      praise: function () { state.turns++; return praise(); },
      scold: function () { state.turns++; return scold(); },
      state: function () { return JSON.parse(JSON.stringify(state)); },
      stage: stage,
      face: face,
      serialize: function () { return JSON.stringify(state); },
      reset: function () { state = defaultState(); },
      greeting: function () {
        if (state.turns === 0)
          return 'はじめまして。ぼくはピコ、言葉を勉強中の小さなロボットだよ。話しかけたり、教えてくれたり、ほめたり叱ったりすると育つんだ。まず、あなたの名前を教えて？';
        return 'ただいま' + (state.userName ? '、' + state.userName + 'さん' : '') +
          '。覚えてるよ。今日はどんな話をしようか？';
      },
    };
  }

  return { createRobot: createRobot, STAGES: STAGES, TOPICS: TOPICS, KNOWLEDGE: KNOWLEDGE };
});
