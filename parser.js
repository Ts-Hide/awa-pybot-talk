/* parser.js — Japanese punctuation/bracket-aware text parser for Pico.
   No morphological analysis: this layer only judges structure —
   normalization, sentence segmentation respecting bracket nesting,
   quoted spans / parenthetical asides, sentence-final particles,
   negation and tense hints. Intent matching lives in robot.js and
   runs on the parsed main clause instead of raw text.
   UMD: browser (window.PicoParser) and Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicoParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Bracket pairs. kind: 'quote' = speech/quotation, 'aside' = parenthetical. */
  var PAIRS = {
    '「': { close: '」', kind: 'quote' },
    '『': { close: '』', kind: 'quote' },
    '“': { close: '”', kind: 'quote' },
    '"': { close: '"', kind: 'quote' },
    "'": { close: "'", kind: 'quote' },
    '（': { close: '）', kind: 'aside' },
    '(': { close: ')', kind: 'aside' },
    '【': { close: '】', kind: 'aside' },
    '[': { close: ']', kind: 'aside' },
    '〈': { close: '〉', kind: 'aside' },
    '《': { close: '》', kind: 'aside' },
    '〔': { close: '〕', kind: 'aside' },
  };
  var CLOSERS = {};
  for (var o in PAIRS) CLOSERS[PAIRS[o].close] = o;

  /* Sentence terminators (only count at bracket depth 0). */
  var TERMINATORS = '。．.!！?？';
  var SOFT_TERMINATORS = '…‥'; // ellipsis: ends a sentence only at end / before space

  /* Sentence-final particles / modality, longest first. */
  var FINAL_PARTICLES = [
    'だよね', 'ですよね', 'だよな', 'じゃないか', 'ではないか',
    'だよ', 'ですよ', 'ますよ', 'だね', 'ですよね', 'よね', 'かな', 'かしら',
    'なあ', 'だな', 'です', 'ます', 'だった', 'でした', 'ました',
    'だ', 'ね', 'よ', 'か', 'な', 'わ', 'ぞ', 'ぜ', 'さ', 'の', 'もん', 'っけ',
  ];

  function normalize(text) {
    var s = String(text == null ? '' : text);
    /* NFKC: full-width ASCII -> half-width, half-width kana -> full-width,
       full-width space -> space, compatibility chars folded.
       Prolonged sound mark ー and iteration marks 々ゝゞヽヾ are kept as-is
       (they carry meaning: ずっと vs ずつと; 時々). Wave dash 〜/～ -> ~. */
    /* protect ellipsis: NFKC would expand … to ... and fake sentence ends */
    s = s.replace(/…/g, '\uE000').replace(/‥/g, '\uE001');
    if (s.normalize) s = s.normalize('NFKC');
    s = s.replace(/\uE000/g, '…').replace(/\uE001/g, '‥');
    s = s.replace(/[〜～]/g, '~')
         .replace(/[‐‑‒–—―]/g, '-')
         .replace(/\r\n?/g, '\n')
         .replace(/[ \t　]+/g, ' ')
         .replace(/ *\n */g, '\n')
         .trim();
    return s;
  }

  /* Scan brackets with a stack. Returns spans (incl. nesting depth)
     and a depth map per character index. Unmatched closers are literal;
     unclosed openers span to end of text and are flagged. */
  function scanBrackets(s) {
    var spans = [], stack = [], depthAt = new Array(s.length).fill(0);
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      depthAt[i] = stack.length;
      if (PAIRS[ch] && ch !== PAIRS[ch].close) {
        stack.push({ open: ch, close: PAIRS[ch].close, kind: PAIRS[ch].kind, start: i, depth: stack.length + 1 });
        depthAt[i] = stack.length;
      } else if (PAIRS[ch] && ch === PAIRS[ch].close) {
        /* symmetric quotes (" '): toggle */
        var top = stack[stack.length - 1];
        if (top && top.open === ch) {
          stack.pop();
          spans.push({ text: s.slice(top.start + 1, i), kind: top.kind, depth: top.depth, start: top.start, end: i + 1, open: ch, close: ch });
        } else {
          stack.push({ open: ch, close: ch, kind: PAIRS[ch].kind, start: i, depth: stack.length + 1 });
          depthAt[i] = stack.length;
        }
      } else if (CLOSERS[ch]) {
        /* find matching opener in stack (tolerate mismatched nesting) */
        for (var j = stack.length - 1; j >= 0; j--) {
          if (stack[j].close === ch) {
            var matched = stack[j];
            stack.length = j; // drop matched and anything unclosed inside it
            spans.push({ text: s.slice(matched.start + 1, i), kind: matched.kind, depth: matched.depth, start: matched.start, end: i + 1, open: matched.open, close: ch });
            break;
          }
        }
        /* no match: literal closer, ignore */
      }
    }
    var unbalanced = stack.length > 0;
    while (stack.length) {
      var un = stack.pop();
      spans.push({ text: s.slice(un.start + 1), kind: un.kind, depth: un.depth, start: un.start, end: s.length, open: un.open, close: null, unclosed: true });
    }
    spans.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    return { spans: spans, depthAt: depthAt, unbalanced: unbalanced };
  }

  function stripPunct(s) {
    return s.replace(/[\s、。．,.!！?？…‥・:：;；~〜\-—]+/g, '');
  }

  /* Plain text: bracket characters removed, contents kept,
     punctuation and whitespace removed. This is what intent regexes see. */
  function plainOf(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (PAIRS[ch] || CLOSERS[ch]) continue;
      out += ch;
    }
    return stripPunct(out);
  }

  /* Core text: quoted/aside contents removed entirely (the outer clause). */
  function coreOf(s, spans, base) {
    var drop = new Array(s.length).fill(false);
    spans.forEach(function (sp) {
      for (var i = Math.max(0, sp.start - base); i < Math.min(s.length, sp.end - base); i++) drop[i] = true;
    });
    var out = '';
    for (var i = 0; i < s.length; i++) if (!drop[i]) out += s[i];
    return stripPunct(out);
  }

  function finalParticleOf(plain) {
    for (var i = 0; i < FINAL_PARTICLES.length; i++) {
      var p = FINAL_PARTICLES[i];
      if (plain.length > p.length && plain.slice(-p.length) === p) return p;
    }
    return null;
  }

  function parse(text) {
    var raw = String(text == null ? '' : text);
    var normalized = normalize(raw);
    var scan = scanBrackets(normalized);
    var spans = scan.spans;

    /* Sentence segmentation: terminators count only at depth 0,
       so 「本当？」と言った。 is one sentence, not two. */
    var bounds = [], start = 0;
    for (var i = 0; i < normalized.length; i++) {
      var ch = normalized[i];
      if (scan.depthAt[i] > 0) continue;
      var isTerm = TERMINATORS.indexOf(ch) >= 0;
      var isSoft = SOFT_TERMINATORS.indexOf(ch) >= 0 &&
        (i === normalized.length - 1 || normalized[i + 1] === ' ' || normalized[i + 1] === '\n');
      if (ch === '\n' || isTerm || isSoft) {
        /* absorb runs of terminators (！？, 。。, ...) into one ending */
        var end = i + 1;
        while (end < normalized.length && scan.depthAt[end] === 0 &&
               (TERMINATORS.indexOf(normalized[end]) >= 0 || SOFT_TERMINATORS.indexOf(normalized[end]) >= 0)) end++;
        bounds.push({ start: start, end: end });
        start = end;
        i = end - 1;
      }
    }
    if (start < normalized.length) bounds.push({ start: start, end: normalized.length });

    var sentences = [];
    bounds.forEach(function (b) {
      var text = normalized.slice(b.start, b.end).trim();
      if (!text) return;
      var lead = normalized.slice(b.start, b.end).indexOf(text);
      var sStart = b.start + lead, sEnd = sStart + text.length;
      var inSpans = spans.filter(function (sp) { return sp.start >= sStart && sp.start < sEnd; });
      var plain = plainOf(text);
      if (!plain) return; // punctuation-only fragment is not a sentence
      var ending = text.replace(/[\s」』）)\]】〉》”"']+$/, '');
      var lastCh = ending.slice(-1);
      var fp = finalParticleOf(plain);
      var type = 'statement';
      if (lastCh === '?' || lastCh === '？' || fp === 'か' || fp === 'かな' || fp === 'かしら' || fp === 'っけ') type = 'question';
      else if (lastCh === '!' || lastCh === '！') type = 'exclaim';
      sentences.push({
        text: text,
        plain: plain,
        core: coreOf(normalized.slice(sStart, sEnd), inSpans, sStart),
        type: type,
        quotes: inSpans.filter(function (sp) { return sp.kind === 'quote'; }),
        asides: inSpans.filter(function (sp) { return sp.kind === 'aside'; }),
        finalParticle: fp,
        modality: fp === 'ね' || fp === 'だね' || fp === 'よね' ? 'agreement'
          : fp === 'よ' || fp === 'だよ' || fp === 'ですよ' ? 'assertion'
          : type === 'question' ? 'question' : 'plain',
        negation: /(ない|ません|なかった|じゃない|ではない|じゃありません|ぬ)$/.test(plain) ||
                  /(ない|ません)(ね|よ|か|なあ)?$/.test(plain),
        tense: /(だった|ました|でした|た)(ね|よ|なあ)?$/.test(plain) ? 'past' : 'present',
        start: sStart, end: sEnd,
      });
    });

    var plainAll = sentences.map(function (s) { return s.plain; }).join('');
    var firstQuote = spans.filter(function (sp) { return sp.kind === 'quote'; })[0];
    return {
      raw: raw,
      normalized: normalized,
      sentences: sentences,
      spans: spans,
      quotes: spans.filter(function (sp) { return sp.kind === 'quote'; }),
      asides: spans.filter(function (sp) { return sp.kind === 'aside'; }),
      unbalanced: scan.unbalanced,
      /* mainClause: intent matching target — all sentences, brackets
         removed but contents kept, punctuation/whitespace stripped. */
      mainClause: plainAll,
      plain: plainAll,
      coreClause: sentences.map(function (s) { return s.core; }).join(''),
      quotedText: firstQuote ? firstQuote.text : null,
      isQuestion: sentences.some(function (s) { return s.type === 'question'; }),
      isExclaim: sentences.some(function (s) { return s.type === 'exclaim'; }),
      finalParticle: sentences.length ? sentences[sentences.length - 1].finalParticle : null,
    };
  }

  return { parse: parse, normalize: normalize, plainOf: plainOf, scanBrackets: scanBrackets };
});
