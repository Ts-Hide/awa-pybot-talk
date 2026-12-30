# ピコ意味骨格層 — 設計書

自然文を「言葉を把握するための必要十分な骨格」に変換し、骨格から
自然文へ戻す層の設計。`parser.js`（表層構造）と `state.js`（対話
状態）の間に置く。実装は `skeleton.js`（UMD・依存なし）、
テストは `test/skeleton.test.js`。

主張はこうである。会話の文は、述語フレーム＋役割＋修飾＋
極性・時制・モダリティ＋発話行為の包み＋指示対象＋確信度、という
骨格に落とせば、意図判定・記憶・生成をすべて骨格の上で統一できる。
文の意味だけでは会話には不十分で（質問か依頼か、誰の話か、
どれだけ確かかが要る）、その不足分を骨格の外側の包みとして明示する。

---

## 1. 先行研究の統合（採否と理由）

| 知見 | 出典 | 採否 |
|---|---|---|
| AMR（抽象意味表現） | Banarescu et al. 2013 | **採用（縮小）**。文を概念と関係のグラフにし、言い回しの違いを吸収する思想と、述語フレーム＋ARG0..ARGn の役割表記を借りる。ただし AMR は英語偏重で時制・発話行為を持たず、約100関係は小さなロボットには過剰。関係は日本語の格に対応する少数に絞り、時制・極性・発話行為を明示的に足す |
| PropBank / FrameNet | Kingsbury & Palmer 2002; Baker et al. 1998 | **採用**。述語ごとに「開く役割の集合」が決まるというフレーム辞書の考え方。ピコの述語表（作る・食べる・知る…）は各々 ARG の格対応を持つ小さなフレーム辞書である。FrameNet の場面単位の役割名（Cook, Food…）は語彙が増えたら検討、今は ARG 番号＋格で足りる |
| 日本語述語項構造・格フレーム | 河原・黒橋 2005（格フレーム辞書の漸次的自動構築）、KNP/JUMAN、京都大学テキストコーパス、NAIST テキストコーパス | **採用（中核）**。日本語では格助詞（ガ・ヲ・ニ・デ・カラ・ヘ・ト）が役割の明示マーカーであり、骨格化は格フレームへの当てはめに帰着する。KNP 本体（形態素解析＋係り受け）はブラウザ同梱には重いので、格助詞分割＋述語表の軽量版で代替し、限界を明記する。格フレームをコーパスから漸次構築する発想は「教わって語彙を育てる」学習機構（§6）の原型 |
| UCCA | Abend & Rappoport 2013 | **適応**。「場面（scene）＝述語項構造＋修飾」という単位の切り方と、言語普遍を目指す粗い役割集合を参考にする。木構造のアノテーション形式自体は採らない |
| DRS / 談話表示理論 | Kamp & Reyle 1993 | **適応**。指示対象（referent）に ID を振り、文を越えて同一対象を指せるようにする点だけ借りる。論理式としての DRS 全体は会話ロボットには過剰 |
| Universal Dependencies | de Marneffe et al. 2021 | **不採用（将来候補）**。統語依存は骨格の前段としては有用だが、形態素解析なしでは安定しない。将来 MeCab 系を同梱できたら parser と skeleton の間に挿す |
| 中間言語（interlingua）機械翻訳 | Hutchins & Somers 1992 ほか | **採用（思想）**。解析と生成が同じ中間表現を共有する双方向設計。ピコでは「骨格パターン表を解析規則と生成テンプレートで共有する」形で実現する（§4） |
| ゼロ代名詞・主題「は」/主格「が」 | 桃内 2011 ほか（STATE_MACHINE.md 参照） | **採用**。省略された主語・目的語は「無い」のではなく指示対象として骨格に残す（zero フラグ）。主題「は」は ARG0 候補だが常に主格ではない（存在文の場所主題など）ため、フレーム依存で解釈する |
| モダリティ・否定・相 | 益岡 2007 ほか日本語モダリティ研究 | **採用**。否定（ない/じゃない）、過去（た）、結果相（知ってる＝知る＋ている）、可能（食べられる）、願望（食べたい）、文末助詞（ね/よ/か）を骨格の独立フィールドにする。AMR が捨てる情報だが会話では本質的 |
| 発話行為 | Austin 1962; Searle 1969; Cohen & Perrault 1979 | **採用（包み）**。骨格は命題内容、発話行為（主張・質問・依頼・ほめ・叱り）はその外側の包み。質問は疑問の焦点（focus）と型（yes/no・wh・選択）を持つ |
| 意味解析サーベイ | Abend & Rappoport 2017; Sadeddine et al. 2024（意味表現サーベイ） | **参照**。浅い表現（意味役割）と深い表現（AMR/DRS）の軸で、ピコは「浅い＋発話行為＋確信度」に位置づく。深さより会話での使えるさ（義務・記憶・修復への接続）を優先する |

出典 URL（調査時に確認）:

- Banarescu et al. 2013, Abstract Meaning Representation for Sembanking:
  https://aclanthology.org/W13-2322.pdf
- Sadeddine et al. 2024, A Survey of Meaning Representations:
  https://aclanthology.org/2024.naacl-long.159v2.pdf
- 河原・黒橋 2005, 格フレーム辞書の漸次的自動構築:
  https://nlp.ist.i.kyoto-u.ac.jp/member/kawahara/paper/NLP-CaseFrame2.pdf
- 京都大学格フレーム／KNP・JUMAN・京都大学テキストコーパス、
  NAIST テキストコーパスについては国立国語研究所の資源概観:
  https://repository.ninjal.ac.jp/record/531/files/papers0701.pdf
- UCCA: https://universalconceptualcognitiveannotation.github.io/
- Universal Dependencies: https://universaldependencies.org/
- PropBank: https://propbank.github.io/
- FrameNet: https://framenet.icsi.berkeley.edu/

---

## 2. 骨格スキーマ

```js
skeleton = {
  act: 'assert'|'question'|'request'|'praise'|'scold',
  qtype: null|'yesno'|'wh'|'choice',
  focus: null|'ARG0'|'ARG1'|'ARG2',   // 疑問の焦点
  subtype: null|'identity'|'name'|'definition', // コピュラの下位型
  predicate: { lemma, frame, surface },  // 例: 知る/know/しってる
  patternId: 'know:知る',
  roles: { ARG0: referent, ARG1: referent, ARG2: referent },
  modifiers: { time, place, instrument, cause, manner,
               comitative, source, goal, topic },
  options: [...],                     // 選択質問のみ
  polarity: 'affirmative'|'negative',
  tense: 'present'|'past',
  aspect: null|'resultative',         // 知ってる、疲れてる
  modality: null|'potential'|'desire',
  polite: bool, finalParticle: 'ね'|'よ'|...|null,
  confidence: 0..1,
  alternatives: [skeleton...],        // 曖昧な場合の次点候補
  needsRepair: bool,                  // 未知述語など
  surface: '元の文',
}
referent = { text, id: 'speaker'|'addressee'|'x:語'|'zero:topic'|'wh',
             case: 'は'|'が'|'を'|..., zero: bool, class?: 'place'|... }
```

設計原則：

1. **役割は ARG 番号、格は表層の証拠。** ARG0＝行為者・経験者、
   ARG1＝対象・主題、ARG2＝相手・到達点（PropBank 式）。
   日本語の格との対応はフレームごとに表で持つ
   （例：好き は ARG0「は」ARG1「が」、知る は ARG0「は」ARG1「を」、
   会う は ARG2「に」、存在 は ARG1「が」ARG2「に」）。
   「は」は主題であって主格ではないので、存在文では場所主題として
   modifiers.place に回すなど、フレーム依存で解釈する。
2. **省略は欠落ではなくゼロ指示。** 主語が無ければ
   `zero:true` の指示対象を置く。文が主張なら話者、質問なら
   話者／相手の両候補を alternatives に残す（§7）。
3. **命題と行為を分ける。** 同じ骨格でも act が違えば
   state.js への作用が違う（主張は共通基盤候補、質問は義務生成）。
4. **確信度を消さない。** 曖昧な格（未知語の「で」）やゼロ代名詞は
   confidence を下げ、次点候補を保持して修復質問の材料にする。

## 3. 解析パイプライン

```
自然文
 → parser.js（正規化・文分割・かっこ・文末助詞）
 → 選択質問／依頼・叱り／ほめ の表層行為判定
 → wh コピュラ（Xって何？）
 → 述語同定（述語表の活用形を文末で最長一致）
 → 前置部を格助詞で分割（は・が・を・に・で・から・へ・と・も）
 → フレームの役割表へ当てはめ（で/に は名詞クラスで曖昧性解消）
 → ゼロ指示の補完、疑問焦点、極性・時制・相・モダリティ
 → 骨格（＋alternatives、confidence）
```

述語表に無い述語は推測せず `frame:'unknown', needsRepair:true`
として返す。分からないことを分からないと言うのが修復の入口である。

## 4. パターン表の双方向共有（中間言語方式）

述語表の各エントリは、解析側では活用形→素性（時制・極性・丁寧・
相・モダリティ）の辞書として、生成側では素性→活用形の逆引きとして
使われる。役割→格の対応表も共有され、生成は
「時間修飾＋ARG0＋格＋ARG2＋格＋ARG1＋格＋修飾＋述語形＋？」の
順で組み立てる。解析と生成が同じ表を見るので、表に述語を1つ
足せば両方向が同時に増える。これが PyBot 式「入力→出力の表」との
決定的な違いで、往復テスト（§8）がその保証になる。

## 5. state.js への接続

`toStateAct(skeleton, speaker)` が骨格を対話行為に射影する：

- 質問 → 義務生成。qtype が `expects`（yesno/free/choice）に、
  選択肢が `options` になる。ピコの質問への答えは義務の履行として
  読まれ、同じ質問の繰り返しが構造的に起きない。
- 主張 → 共通基盤の候補命題（ungrounded）。骨格そのものが
  命題の正規形なので、言い回しが違っても同一命題として照合できる。
- 定義コピュラ → teach 行為＋ definition。語グラフには
  ARG0—ARG1 の関係辺（relation＝フレーム名）が張られ、
  拡散活性化と重要度（ACT-R）の材料になる。
- ほめ・叱り → 感情評価（OCC）と関係性更新の入力。

## 6. 学習：新しい言葉とフレーム

- **定義の教示**：「ゾルトラークは人を殺す魔法だよ」は
  subtype=definition の骨格になり、`learnFrom()` が
  {word, definition} を取り出す。意味記憶への登録は state.js 側。
- **名詞クラスの学習**：「お店は場所だよ」のような教示や使用文脈から
  `learnWordClass(word, 'place')` で「で」の曖昧性解消表を育てる
  （格フレーム漸次構築の最小版）。
- **述語フレームの登録**：`registerFrame({lemma, frame, roles, forms})`
  で述語表に足すと解析・生成の両方が使えるようになる。
  将来は「泳ぐって何？」への教示から活用形を推定して登録する。

## 7. 曖昧性と修復

候補を1つに潰さず、confidence と alternatives を持つ：

- 未知語の「で」：場所（既定、0.6）と道具（0.35）の2候補。
  修復質問「『謎の道具で』は、場所？それとも道具？」を生成できる。
- 質問文のゼロ主語：「しってる？」は話者／相手の2候補。
  修復質問「それは、あなたのこと？それとも、ぼくのこと？」。
- 未知述語：needsRepair。修復質問「どういう意味？教えてくれる？」。

確信度が高いときは聞き返さず、低いときだけ修復に入る。
これは会話分析の「自己修復の優先」と、POMDP 対話の信念状態の
圧縮版である（STATE_MACHINE.md §1）。

## 8. 往復テストと worked examples

`test/skeleton.test.js`（83 アサーション）：表面→骨格→表面→骨格の
正規形一致（文字列一致ではなく意味一致）を、ハンバーグ会話・
名前紹介の変種・教示・疲れ／仕事・ほめ／叱り・中核フレーム
（作る・食べる・買う・行く・来る・会う・教える・習う・知る・
好き／嫌い・存在・感情／状態形容詞）・質問3型・否定・過去で確認。
曖昧性・確信度・修復質問・新規フレーム登録・state 射影も含む。

例：

```
あなたは、ハンバーグ しってる？
→ act=question qtype=yesno frame=know
  ARG0=あなた(addressee) ARG1=ハンバーグ aspect=resultative
→ 生成: あなたはハンバーグを知っている？（往復一致）

自分で作る。お店でも食べられる。
→ make: ARG0=私(zero) ARG1=zero:topic manner=自分
  eat:  ARG0=私(zero) ARG1=zero:topic place=お店 modality=potential

ゾルトラークは人を殺す魔法だよ
→ copula subtype=definition ARG0=ゾルトラーク ARG1=人を殺す魔法
→ learnFrom: {word:ゾルトラーク, definition:人を殺す魔法}

今日は仕事で疲れた
→ tired: time=今日 cause=仕事 tense=past ARG0=私(zero)
```

## 9. 正直な限界

- 形態素解析がない。述語同定は表の活用形の文末一致、格分割は
  助詞文字の走査なので、助詞と同形の文字を含む名詞、連体修飾の
  入れ子、並列構造、受身・使役・授受（てあげる等）は扱えない。
- 述語表は日常会話の中核約20フレーム。未知述語は修復に回る設計
  なので壊れはしないが、語彙の広さは教示と登録で育てる前提。
- 名詞クラス表は小さい。「で」「に」の曖昧性解消は表に無い語では
  候補提示＋修復質問になる。
- 指示対象の同一性は表層文字列ベース（x:語）。代名詞・指示詞の
  照応解決は state.js の話題スタックとの統合が今後の課題。
- robot.js 本体への統合は段階計画（STATE_MACHINE.md §10 と同じ）。
  現時点では骨格層は単体プロトタイプとして検証済みで、
  `toStateAct()` が接続面である。
