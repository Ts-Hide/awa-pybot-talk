/* state.js — Pico dialogue state machine core (canonical state, Phase 1).
   Information-state update approach (Traum; Larsson & Traum TRINDI):
   every turn is a dialogue act that updates an explicit state.
   Memory: working / episodic / semantic / procedural (Tulving; CoALA).
   Emotion: appraisal variables (OCC) -> PAD-like affect + mood.
   Word importance: ACT-R base-level activation (recency+frequency,
   power-law decay) + spreading activation over a co-occurrence graph
   (Collins & Loftus). UMD, no dependencies. Wired into the live
   conversation via controller.js (TurnController); robot.js is the
   fallback/template asset. See ARCHITECTURE.md / INTEGRATION.md. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicoState = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PHASES = ['opening', 'topic', 'teaching', 'repair', 'closing', 'idle'];
  /* Legal phase transitions; repair/teaching are insertion sequences
     that return to the phase they interrupted (adjacency-pair theory). */
  var TRANSITIONS = {
    idle:    ['opening', 'topic', 'teaching', 'repair', 'closing'],
    opening: ['topic', 'teaching', 'repair', 'closing'],
    topic:   ['topic', 'teaching', 'repair', 'closing', 'opening'],
    teaching:['topic', 'teaching', 'repair', 'closing'],
    repair:  ['topic', 'teaching', 'repair', 'closing', 'opening'],
    closing: ['idle', 'opening'],
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function createState() {
    return {
      version: 2,
      turn: 0,
      phase: 'idle',
      phaseReturn: null,          // phase to resume after repair/teaching
      /* --- dialogue structure --- */
      topicStack: [],             // [{topic, sinceTurn, entities:[]}]
      obligations: [],            // pending adjacency-pair second parts
                                  // {id, kind:'answer'|'accept', askedBy,
                                  //  question, expects, options, sinceTurn}
      commonGround: [],           // grounded propositions {text, turn, source}
      ungrounded: [],             // presented, awaiting acceptance (Clark)
      history: [],                // episodic log of acts (bounded)
      /* --- memory layers --- */
      working: { entities: [], lastAct: null },
      episodic: [],               // {turn, summary, affect}
      semantic: { facts: {}, words: {} }, // words: graph nodes, see below
      procedural: { verbosity: 1, praiseSensitivity: 1 },
      /* --- own emotion (appraisal-derived) --- */
      self: {
        mood: 0,                  // slow valence -1..1
        affect: { pleasure: 0, arousal: 0.2, dominance: 0 }, // PAD
        emotion: 'neutral',       // OCC label of strongest current emotion
        emotionIntensity: 0,
        goals: { beUnderstood: 0.8, learn: 0.7, beLiked: 0.6 },
      },
      /* --- partner emotion estimate (belief, with uncertainty) --- */
      partner: { valence: 0, arousal: 0, confidence: 0, label: 'unknown' },
      /* --- relationship --- */
      relationship: { affection: 30, trust: 30, familiarity: 0,
                      praiseCount: 0, scoldCount: 0 },
      /* --- Pico raising profile (unified from legacy robot.js state;
             DialogueState is the single owner, ARCHITECTURE.md §6.1) --- */
      stats: { mood: 60, affection: 30, energy: 70, curiosity: 60 },
      profile: { userName: null, likes: [], dislikes: [], exchanges: 0 },
      topicsCount: {},
      learned: { frames: [], wordClasses: {} }, // taught lexicon, persisted
      lastSeen: null,
    };
  }

  /* ---------- word graph: relations & importance ---------- */
  function wordNode(state, word) {
    var w = state.semantic.words[word];
    if (!w) {
      w = state.semantic.words[word] = {
        word: word, count: 0, firstTurn: state.turn, lastTurn: state.turn,
        accesses: [],             // turn numbers, for ACT-R base level
        links: {},                // co-occurrence / relation -> weight
        taught: false, definition: null,
      };
    }
    return w;
  }

  function rememberWord(state, word, opts) {
    opts = opts || {};
    var w = wordNode(state, word);
    w.count++; w.lastTurn = state.turn; w.accesses.push(state.turn);
    if (opts.definition) { w.definition = opts.definition; w.taught = true; }
    if (w.accesses.length > 64) w.accesses = w.accesses.slice(-64);
    return w;
  }

  function linkWords(state, a, b, weight, relation) {
    if (a === b) return;
    var wa = wordNode(state, a), wb = wordNode(state, b);
    var key = relation ? relation + ':' + b : b;
    var keyR = relation ? relation + ':' + a : a;
    wa.links[key] = (wa.links[key] || 0) + (weight || 1);
    wb.links[keyR] = (wb.links[keyR] || 0) + (weight || 1);
  }

  /* ACT-R base-level activation: B = ln( sum_j (age_j + 1)^-d ), d=0.5.
     Age measured in turns (+1 avoids the singularity at age 0). */
  function baseLevel(state, word) {
    var w = state.semantic.words[word];
    if (!w || !w.accesses.length) return -Infinity;
    var sum = 0;
    for (var i = 0; i < w.accesses.length; i++) {
      var age = Math.max(0, state.turn - w.accesses[i]);
      sum += Math.pow(age + 1, -0.5);
    }
    return Math.log(sum);
  }

  /* Salience = base level + taught bonus + graph centrality (degree),
     a PageRank-flavoured static term kept cheap. */
  function importance(state, word) {
    var w = state.semantic.words[word];
    if (!w) return -Infinity;
    var degree = 0;
    for (var k in w.links) degree += w.links[k];
    return baseLevel(state, word) + (w.taught ? 0.5 : 0) +
           0.1 * Math.log(1 + degree);
  }

  /* Spreading activation (Collins & Loftus): activation decays by
     factor per hop and is split across outgoing links (fan effect). */
  function spreadingActivation(state, seeds, hops) {
    hops = hops == null ? 2 : hops;
    var act = {}, frontier = {};
    seeds.forEach(function (s) { act[s] = (act[s] || 0) + 1; frontier[s] = 1; });
    for (var h = 0; h < hops; h++) {
      var next = {};
      for (var word in frontier) {
        var node = state.semantic.words[word];
        if (!node) continue;
        var keys = Object.keys(node.links);
        var total = 0;
        keys.forEach(function (k) { total += node.links[k]; });
        if (!total) continue;
        keys.forEach(function (k) {
          var target = k.indexOf(':') >= 0 ? k.split(':').slice(1).join(':') : k;
          var flow = frontier[word] * 0.5 * (node.links[k] / total);
          next[target] = (next[target] || 0) + flow;
          act[target] = (act[target] || 0) + flow;
        });
      }
      frontier = next;
    }
    return act;
  }

  /* Consolidation: frequently co-occurring episodic words become a
     semantic fact candidate; stale untaught words fade from working set. */
  function consolidate(state) {
    var promoted = [];
    for (var word in state.semantic.words) {
      var w = state.semantic.words[word];
      if (!w.taught && w.count >= 3 && !state.semantic.facts[word]) {
        var best = null, bestW = 0;
        for (var k in w.links) if (w.links[k] > bestW) { bestW = w.links[k]; best = k; }
        if (best && bestW >= 3) {
          state.semantic.facts[word] = 'よく「' + best.replace(/^[^:]*:/, '') + '」と一緒に出てくる';
          promoted.push(word);
        }
      }
    }
    return promoted;
  }

  /* ---------- emotion: appraisal (OCC) ---------- */
  /* appraisal: {desirability:-1..1 (event vs goals),
                 praiseworthiness:-1..1 (agent action vs standards),
                 liking:-1..1 (object vs attitudes),
                 likelihood:0..1, realized:bool} */
  function appraise(state, appraisal) {
    var a = appraisal || {};
    var des = a.desirability || 0, pra = a.praiseworthiness || 0,
        lik = a.liking || 0;
    var emotion = 'neutral', intensity = 0;
    function consider(label, value) {
      if (Math.abs(value) > intensity) { emotion = label; intensity = Math.abs(value); }
    }
    if (a.realized === false) {           // prospect-based
      consider('hope', des * (a.likelihood == null ? 0.5 : a.likelihood));
      consider('fear', -des * (1 - (a.likelihood == null ? 0.5 : a.likelihood)));
    } else {
      consider(des >= 0 ? 'joy' : 'distress', des);
    }
    consider(pra >= 0 ? 'admiration' : 'reproach', pra);
    consider(lik >= 0 ? 'love' : 'hate', lik * 0.8);
    var valence = clamp(0.6 * des + 0.3 * pra + 0.3 * lik, -1, 1);
    state.self.emotion = intensity < 0.05 ? 'neutral' : emotion;
    state.self.emotionIntensity = clamp(intensity, 0, 1);
    /* mood: slow exponential average; affect: faster, decays to mood */
    state.self.mood = clamp(state.self.mood * 0.9 + valence * 0.1, -1, 1);
    state.self.affect.pleasure = clamp(
      state.self.affect.pleasure * 0.6 + valence * 0.4, -1, 1);
    state.self.affect.arousal = clamp(
      state.self.affect.arousal * 0.7 + Math.abs(valence) * 0.3, 0, 1);
    return { emotion: state.self.emotion, intensity: state.self.emotionIntensity,
             valence: valence };
  }

  /* Partner emotion: Bayesian-flavoured smoothing of observations;
     confidence grows with consistent evidence, decays without it. */
  function observePartner(state, obs) {
    if (!obs) { state.partner.confidence *= 0.95; return state.partner; }
    var w = clamp(obs.confidence == null ? 0.5 : obs.confidence, 0, 1);
    var p = state.partner;
    p.valence = clamp(p.valence * (1 - w) + (obs.valence || 0) * w, -1, 1);
    p.arousal = clamp(p.arousal * (1 - w) + (obs.arousal || 0) * w, 0, 1);
    p.confidence = clamp(p.confidence + w * 0.3, 0, 1);
    p.label = p.confidence < 0.2 ? 'unknown'
      : p.valence > 0.3 ? (p.arousal > 0.5 ? 'joyful' : 'content')
      : p.valence < -0.3 ? (p.arousal > 0.5 ? 'upset' : 'sad')
      : 'neutral';
    return p;
  }

  /* ---------- phase & topic stack ---------- */
  function setPhase(state, phase) {
    if (PHASES.indexOf(phase) < 0) return false;
    if (state.phase === phase) return true;
    if (TRANSITIONS[state.phase].indexOf(phase) < 0) return false;
    if ((phase === 'repair' || phase === 'teaching') &&
        state.phase !== 'repair' && state.phase !== 'teaching') {
      state.phaseReturn = state.phase;
    }
    state.phase = phase;
    return true;
  }
  function resumePhase(state) {
    var back = state.phaseReturn || 'topic';
    state.phaseReturn = null;
    return setPhase(state, back === 'idle' ? 'topic' : back);
  }
  function pushTopic(state, topic, entities) {
    var top = state.topicStack[state.topicStack.length - 1];
    if (top && top.topic === topic) {
      (entities || []).forEach(function (e) {
        if (top.entities.indexOf(e) < 0) top.entities.push(e);
      });
      return top;
    }
    var entry = { topic: topic, sinceTurn: state.turn, entities: (entities || []).slice() };
    state.topicStack.push(entry);
    if (state.topicStack.length > 5) state.topicStack.shift();
    return entry;
  }
  function popTopic(state) { return state.topicStack.pop() || null; }
  function currentTopic(state) {
    var t = state.topicStack[state.topicStack.length - 1];
    return t ? t.topic : null;
  }

  /* ---------- obligations: adjacency pairs ---------- */
  var obligationSeq = 0;
  function addObligation(state, ob) {
    ob.id = ++obligationSeq;
    ob.sinceTurn = state.turn;
    state.obligations.push(ob);
    return ob;
  }
  /* A question from either side creates an obligation for the other.
     The next act from the obligated speaker is interpreted as the
     second pair part first (conditional relevance). */
  function pendingFor(state, speaker) {
    for (var i = state.obligations.length - 1; i >= 0; i--) {
      if (state.obligations[i].owedBy === speaker) return state.obligations[i];
    }
    return null;
  }
  function discharge(state, id) {
    state.obligations = state.obligations.filter(function (o) { return o.id !== id; });
  }

  /* ---------- grounding (Clark): presentation -> acceptance ---------- */
  function present(state, text, source) {
    var du = { text: text, turn: state.turn, source: source };
    state.ungrounded.push(du);
    return du;
  }
  function accept(state, matcher) {
    var kept = [], accepted = [];
    state.ungrounded.forEach(function (du) {
      if (!matcher || matcher(du)) accepted.push(du); else kept.push(du);
    });
    state.ungrounded = kept;
    accepted.forEach(function (du) { state.commonGround.push(du); });
    return accepted;
  }

  /* ---------- the turn update (information state update) ---------- */
  /* act: {speaker:'user'|'pico', type:'question'|'answer'|'assert'|
           'greeting'|'praise'|'scold'|'teach'|'repair'|'closing'|'ack',
           text, topic, entities:[], appraisal, partnerAffect,
           expects, options, definition:{word,meaning}} */
  function applyTurn(state, act) {
    var effects = [];
    state.turn++;
    state.working.lastAct = act;
    state.history.push({ turn: state.turn, speaker: act.speaker,
                         type: act.type, text: act.text || '' });
    if (state.history.length > 200) state.history = state.history.slice(-200);
    state.episodic.push({ turn: state.turn,
      summary: act.speaker + ':' + act.type + (act.topic ? '/' + act.topic : ''),
      affect: act.appraisal ? (act.appraisal.desirability || 0) : 0 });
    if (state.episodic.length > 500) state.episodic = state.episodic.slice(-500);

    /* 1. discharge obligation if this act is the expected second part */
    var pending = pendingFor(state, act.speaker);
    if (pending && (act.type === 'answer' ||
                    act.type === 'ack' || act.answersObligation)) {
      discharge(state, pending.id);
      effects.push({ kind: 'obligation-discharged', obligation: pending,
                     answer: act.text || '' });
      if (pending.topic) pushTopic(state, pending.topic, act.entities);
    } else if (pending && act.type !== 'repair') {
      effects.push({ kind: 'obligation-unaddressed', obligation: pending });
    }

    /* 2. phase transitions from act type */
    if (act.type === 'greeting' && state.phase === 'idle') setPhase(state, 'opening');
    else if (act.type === 'closing') setPhase(state, 'closing');
    else if (act.type === 'repair') setPhase(state, 'repair');
    else if (act.type === 'teach') setPhase(state, 'teaching');
    else if (state.phase === 'opening' || state.phase === 'idle') setPhase(state, 'topic');
    if ((act.type === 'answer' || act.type === 'ack') &&
        (state.phase === 'repair' || state.phase === 'teaching')) {
      resumePhase(state);
      effects.push({ kind: 'phase-resumed', phase: state.phase });
    }

    /* 3. topic stack */
    if (act.topic) pushTopic(state, act.topic, act.entities);

    /* 4. question -> obligation for the other speaker */
    if (act.type === 'question') {
      var ob = addObligation(state, {
        kind: 'answer', askedBy: act.speaker,
        owedBy: act.speaker === 'user' ? 'pico' : 'user',
        question: act.text || '', expects: act.expects || null,
        options: act.options || null, topic: act.topic || currentTopic(state),
        meta: act.meta || null,
      });
      effects.push({ kind: 'obligation-created', obligation: ob });
    }

    /* 5. grounding: assertions are presented; ack/answer accepts prior */
    if (act.type === 'assert' || act.type === 'teach') {
      present(state, act.text || '', act.speaker);
    }
    if (act.type === 'ack' || act.type === 'answer') {
      var acc = accept(state, function (du) { return du.source !== act.speaker; });
      if (acc.length) effects.push({ kind: 'grounded', count: acc.length });
    }

    /* 6. memory: entities become word nodes, co-occurrence links */
    var ents = act.entities || [];
    ents.forEach(function (e) { rememberWord(state, e); });
    for (var i = 0; i < ents.length; i++)
      for (var j = i + 1; j < ents.length; j++)
        linkWords(state, ents[i], ents[j], 1);
    if (act.definition) {
      rememberWord(state, act.definition.word,
                   { definition: act.definition.meaning });
      state.semantic.facts[act.definition.word] = act.definition.meaning;
      effects.push({ kind: 'learned', word: act.definition.word });
    }
    state.working.entities = ents.slice();

    /* 7. emotion appraisal + partner estimate + relationship */
    if (act.appraisal) {
      var r = appraise(state, act.appraisal);
      effects.push({ kind: 'emotion', emotion: r.emotion, intensity: r.intensity });
    }
    if (act.speaker === 'user') observePartner(state, act.partnerAffect);
    if (act.type === 'praise') {
      state.relationship.praiseCount++;
      state.relationship.affection = clamp(state.relationship.affection + 4, 0, 100);
      state.relationship.trust = clamp(state.relationship.trust + 2, 0, 100);
      bumpStats(state, { mood: 8, affection: 5, energy: 3 });
    }
    if (act.type === 'scold') {
      state.relationship.scoldCount++;
      state.relationship.affection = clamp(state.relationship.affection - 3, 0, 100);
      bumpStats(state, { mood: -10, affection: -2, curiosity: 2 });
      /* behaviour learning: repeated scolding makes Pico quieter */
      if (state.relationship.scoldCount >= 3 && state.procedural.verbosity > 0)
        state.procedural.verbosity--;
    }
    state.relationship.familiarity = clamp(
      state.relationship.familiarity + 0.5, 0, 100);

    /* 8. affect decay toward mood each turn */
    state.self.affect.pleasure += (state.self.mood - state.self.affect.pleasure) * 0.1;

    return { state: state, effects: effects };
  }

  /* ---------- raising stats / persistence / migration ---------- */
  function bumpStats(state, d) {
    for (var k in d) if (state.stats[k] != null)
      state.stats[k] = clamp(state.stats[k] + d[k], 0, 100);
    return state.stats;
  }
  function serialize(state) {
    var copy = JSON.parse(JSON.stringify(state));
    copy.history = (copy.history || []).slice(-200);
    copy.episodic = (copy.episodic || []).slice(-500);
    copy.commonGround = (copy.commonGround || []).slice(-200);
    copy.ungrounded = (copy.ungrounded || []).slice(-50);
    return JSON.stringify(copy);
  }
  function deserialize(json) {
    var state = createState();
    if (!json) return state;
    try {
      var s = typeof json === 'string' ? JSON.parse(json) : json;
      for (var k in state) if (s[k] !== undefined) state[k] = s[k];
      var d = createState();
      state.stats = Object.assign(d.stats, s.stats || {});
      state.profile = Object.assign(d.profile, s.profile || {});
      state.semantic = Object.assign(d.semantic, s.semantic || {});
      state.procedural = Object.assign(d.procedural, s.procedural || {});
      state.relationship = Object.assign(d.relationship, s.relationship || {});
      state.learned = Object.assign(d.learned, s.learned || {});
      state.version = 2;
    } catch (e) { /* corrupted save: fresh state */ }
    return state;
  }
  /* Migrate legacy robot.js state (localStorage pico-state-v1) into
     the canonical DialogueState. Nothing the user taught is lost:
     name, likes/dislikes, facts, stats, counts, verbosity, topics. */
  function migrateLegacy(legacy) {
    var state = createState();
    if (!legacy) return state;
    var s;
    try { s = typeof legacy === 'string' ? JSON.parse(legacy) : legacy; }
    catch (e) { return state; }
    if (s.stats) state.stats = Object.assign(state.stats, s.stats);
    state.profile.userName = s.userName || null;
    state.profile.likes = (s.likes || []).slice();
    state.profile.dislikes = (s.dislikes || []).slice();
    state.profile.exchanges = s.turns || 0;
    state.semantic.facts = Object.assign({}, s.facts || {});
    for (var w in state.semantic.facts)
      rememberWord(state, w, { definition: state.semantic.facts[w] });
    state.topicsCount = Object.assign({}, s.topics || {});
    if (s.lastTopic) pushTopic(state, s.lastTopic, []);
    state.procedural.verbosity = s.verbosity == null ? 1 : s.verbosity;
    state.relationship.praiseCount = s.praiseCount || 0;
    state.relationship.scoldCount = s.scoldCount || 0;
    state.relationship.affection = state.stats.affection;
    state.lastSeen = s.lastSeen || null;
    if (s.pending && s.pending.type === 'teach' && s.pending.key) {
      addObligation(state, { kind: 'answer', askedBy: 'pico', owedBy: 'user',
        question: '「' + s.pending.key + '」って何？', expects: 'definition',
        options: null, topic: s.lastTopic || null,
        meta: { teachWord: s.pending.key } });
    }
    return state;
  }

  return {
    PHASES: PHASES, createState: createState, applyTurn: applyTurn,
    bumpStats: bumpStats, serialize: serialize, deserialize: deserialize,
    migrateLegacy: migrateLegacy,
    setPhase: setPhase, resumePhase: resumePhase,
    pushTopic: pushTopic, popTopic: popTopic, currentTopic: currentTopic,
    pendingFor: pendingFor, present: present, accept: accept,
    rememberWord: rememberWord, linkWords: linkWords,
    baseLevel: baseLevel, importance: importance,
    spreadingActivation: spreadingActivation, consolidate: consolidate,
    appraise: appraise, observePartner: observePartner,
  };
});
