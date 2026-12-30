# 貢献層 — 会話品質の骨格とLLM差し替え契約

目的: 強固な骨格があれば、中の部品を軽量LLMに総入れ替えしても
質の高い会話が得られる。そのための骨格側の設計。

評価（EVALUATION.md / CORPUS_EVALUATION.md）の弱みは理解の正確さでなく、
反復＋汎用質問、自己開示ゼロ、定型共感、意味接続なし、主導権なし。
これらを「台詞の工夫」でなく状態と判定機の骨格として実装した。

## 部品と契約

すべての部品は ContributionCard を返す純関数に近い判定機である。

```
Card = { kind: 'empathy'|'link'|'disclosure'|'question'|'phatic'|'initiative',
         text: string,            // 表層候補（Realizerが連結・Lint）
         entity: string|null,     // 根拠となった実体（必須の説明責任）
         valence?: number,        // 感情価 -1..1
         confidence: number,      // 0..1
         source: 'rule'|'llm' }   // 出自。差し替え後も記録する
```

| 部品 | 入力 | 出力 | 規則版 | LLM差し替え時の制約 |
|---|---|---|---|---|
| AffectJudge `affectOf` | 発話文 | {valence,label,empathy} | 感情語彙表 | valence符号を変えない |
| SpecificQuestion `specificQuestion` | 状態・文・骨格・実体 | question Card | 時制/述語/カテゴリ規則 | 未来に過去質問を付けない。実体か話題に言及する |
| MeaningLink `meaningLink` | 状態・文・実体 | link Card | 好み/事実/カテゴリ/話題スタック照合 | 状態に無い記憶を主張しない |
| SelfDisclosure `selfDisclosure` | 状態・文・実体 | disclosure Card | 自己開示カード列 | 経験の捏造禁止。好み・想像・意見として述べる |
| Initiative `initiativeOffer` | 状態 | initiative Card | 好み/事実/話題から差し出し | 共通基盤にある話題のみ |
| Phatic | 文脈 | 相づち候補 | ローテーション | 短く、内容主張をしない |

## 貢献バランス（状態）

- `working.partnerStreak`: 相手が内容を供給し続けたターン数。
  3以上かつ前回自己開示から4ターン以上で自己開示カードを差し出し、
  streakをリセットする。対等さは台詞でなく状態遷移で担保する。
- 質問予算: 深掘り質問は2ターン空ける（既存）。具体質問も同じ予算内。
- 優先順位: 共感 ＞ 自己開示 ＞ 意味接続 ＞ 具体質問 ＞ 汎用質問。
  1返答に足す貢献は原則1つ（共感のみ併記可）。

## 骨格が握り続けるもの（LLMに渡さない）

義務（質問への責任）、話題スタック、共通基盤、記憶の取り込み条件、
訂正・supersede、約束、貢献バランス、質問予算。
LLMは「何を言うか」の候補生成と表層化を担い、
「言ったことの責任」は骨格が状態として引き受ける。

## Realizer契約

入力: plan（行為）＋ ContributionCard列 ＋ 状態の要約。
出力: 1〜3文。疑問文は最大1つ。Lint通過必須。
LLM Realizerは plan.kind と Card の意味を変えてはならない
（質問を平叙に変える、共感を否定に変える等は検証で弾く）。
