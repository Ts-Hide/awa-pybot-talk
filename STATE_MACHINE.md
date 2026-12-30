# ピコ状態機械 — 設計書

ピコを「入力→出力の表」ではなく、**あらゆる状態を明示的に管理する
ステートマシン**として設計し直すための設計書。記憶、自分の感情、
会話のフェーズ、相手の感情、現在の話題、過去の履歴、関係性。
LLMが大量の自然言語から暗黙に会得したものを、敢えて明示的な
システムとして書き下す試みである。

実装の核は `state.js`（UMD・依存なし、プロトタイプ）。
既存の `robot.js` / `parser.js` は壊さず、統合は段階的に行う（§10）。

---

## 1. 先行研究の棚卸し（車輪の再発明を避ける）

会話の状態管理は50年の研究史がある。各部品は既存の知見を
採用・適応し、出典を明記する。

| 部品 | 先行研究 | 採用するもの |
|---|---|---|
| 状態更新の枠組み | Information State Update（Traum 1994; Larsson & Traum, TRINDI） | 発話＝対話行為が情報状態を更新する、という全体構造。更新規則を宣言的に書く |
| 共通基盤とグラウンディング | Clark & Schaefer (1989) 貢献モデル、Clark & Brennan (1991) | 提示（presentation）→受容（acceptance）の2相。言っただけでは共通基盤に入らない。受容の証拠（相づち・適切な次の発話）で初めて入る |
| 隣接ペアと修復 | 会話分析（Sacks, Schegloff & Jefferson 1974; Schegloff et al. 1977） | 第一部分が第二部分を条件的に要請する（質問→答え）。挿入連鎖（修復・教示）は本連鎖に戻る。自己修復の優先 |
| 発話行為と計画 | Austin / Searle、Cohen & Perrault (1979) 計画ベース発話行為論 | 質問＝「相手に知らせるよう依頼する」行為。発話は相手の信念・目標への作用としてモデル化 |
| 対話状態追跡 | POMDP対話（Williams & Young 2007）、DSTC | 状態は一点推定でなく信念分布。相手感情・意図には不確実性（confidence）を必ず持つ |
| 自分の感情 | OCCモデル（Ortony, Clore & Collins 1988）、Lazarusの評価理論、FAtiMA（Dias & Paiva） | 感情は出来事×目標・行為×基準・対象×態度の評価（appraisal）変数から導出。評価→感情→行動傾向の分離 |
| 記憶の層 | Tulving (1972) エピソード／意味記憶、CoALA（Sumers et al.） | working / episodic / semantic / procedural の4層。エピソードの反復が意味記憶へ定着（consolidation） |
| 記憶の活性化 | ACT-R（Anderson & Schooler 1991） | 基礎レベル活性 B = ln(Σ t_j^-d), d=0.5。頻度と新近性、冪乗減衰 |
| 語の関係 | 意味ネットワークと拡散活性化（Collins & Loftus 1975） | 語＝ノード、関係＝重み付きリンク。活性はリンクを伝わり、次数で分割され減衰する（fan効果） |
| 重要度 | TF-IDF、PageRank系中心性 | 活性化に加え、教示ボーナスとグラフ次数を加算する軽量な顕著性スコア |
| 日本語処理 | 形態素解析（MeCab系）、格フレーム、ゼロ代名詞解析（桃内 2011ほか） | 主題「は」＞主格「が」＞同格＞話者の選好順序で省略主語を解く。格助詞から述語の項構造を読む |
| ルールベース対話 | ELIZA (1966)、AIML、RiveScript、ChatScript、PyBot | パターン照合は生成の末端でのみ使う。状態を持たない照合は話題ジャンプと繰り返しを生む（PyBotの失敗） |

出典URL（調査時に確認したもの）:

- Matheson, Traum & Poesio, Modelling Grounding and Discourse Obligations
  Using Update Rules: https://aclanthology.org/A00-2001.pdf
- Clark & Brennan, Grounding in Communication:
  http://www.psychology.stonybrook.edu/sbrennan-/papers/old_clarkbrennan.pdf
- Traum, Computational Models of Grounding in Collaborative Systems:
  http://www.aaai.org/Papers/Symposia/Fall/1999/FS-99-03/FS99-03-018.pdf
- Cohen & Perrault (1979), Elements of a Plan-Based Theory of Speech Acts:
  https://www.cs.virginia.edu/~rmw7my/Courses/577autumn2007/elements_of_plan_based_theory_speech_acts_cohen.pdf
- Williams & Young (2007), POMDPs for spoken dialog systems:
  https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/williams2007csl.pdf
- Collins & Loftus (1975), A Spreading-Activation Theory of Semantic Processing:
  https://bpb-us-e2.wpmucdn.com/faculty.sites.uci.edu/dist/c/571/files/2024/08/CollinsLoftus_PsychReview_75.pdf
- ACT-Rチュートリアル（基礎レベル学習）:
  https://nbviewer.org/github/justingeeslin/act-r-container/blob/develop-cloud/actr7.x/tutorial/unit4/unit4.pdf
- OCCモデルの形式化（Adam et al. 2009）:
  https://cs.uky.edu/~sgware/reading/papers/adam2009logical.pdf
- FAtiMA Modular（Dias, Mascarenhas & Paiva）:
  https://www.researchgate.net/publication/265033357_FAtiMA_Modular_Towards_an_Agent_Architecture_with_a_Generic_Appraisal_Framework
- 桃内佳雄（2011）日本語文章におけるゼロ代名詞解析:
  https://hokuga.repo.nii.ac.jp/record/2003588/files/1413_1.pdf
- チャットボット技術概観（ELIZA/AIML/RiveScript/ChatScript）:
  https://pmc.ncbi.nlm.nih.gov/articles/PMC7256567/

---

## 2. 状態スキーマ全体

```js
state = {
  turn, phase, phaseReturn,        // 会話フェーズ（§4）
  topicStack: [{topic, sinceTurn, entities}],   // 話題スタック（§5）
  obligations: [{id, kind, askedBy, owedBy, question, expects, options}],
                                     // 隣接ペアの未完義務（§3）
  commonGround: [...], ungrounded: [...],       // 共通基盤台帳（§3）
  history: [...],                    // 全ターンの記録（上限200）
  working:  { entities, lastAct },   // 作業記憶
  episodic: [{turn, summary, affect}],          // エピソード記憶
  semantic: { facts: {}, words: {語: ノード} }, // 意味記憶＋語グラフ
  procedural: { verbosity, praiseSensitivity }, // 手続き記憶（振る舞い）
  self: { mood, affect:{pleasure,arousal,dominance},
          emotion, emotionIntensity, goals },   // 自分の感情（§6）
  partner: { valence, arousal, confidence, label }, // 相手感情の推定
  relationship: { affection, trust, familiarity,
                  praiseCount, scoldCount },    // 関係性
}
```

設計原則：

1. **状態が先、台詞は後。** 生成は状態からの読み出しであり、
   台詞の選択が状態を決めるのではない。
2. **自分の発話に拘束される。** ピコが質問したら義務が生じ、
   次の相手の発話はまず「その答え」として解釈する。
3. **不確実性を消さない。** 相手の感情・意図は confidence 付き。
   低ければ断定せず聞き返す（修復へ）。
4. **言っただけでは共有されていない。** 共通基盤への登録は
   受容の証拠を待つ。

---

## 3. 対話構造：義務と共通基盤

### 隣接ペアと義務（obligations）

質問・挨拶・依頼などの第一部分（FPP）は、第二部分（SPP）を
条件的に要請する。実装では `question` 行為が相手側への義務を
生成し、`answer / assert / ack` がそれを果たす（discharge）。
義務が果たされずに別の行為が来たら `obligation-unaddressed`
として記録する——これは「答えが来なかった」こと自体が意味を
持つという会話分析の知見の実装である。無視された義務は、
次の生成で「さっきの質問、まだ聞いてもいい？」のような
修復・再提示の材料になる。

義務には `expects`（期待する答えの型：choice / name / yesno /
free）と `options`（選択肢）を持たせ、答えの解釈を拘束する。
「自分で作るの？それともお店？」への「自分で作る」は、
選択肢への一致として読める。

### 共通基盤台帳（common ground ledger）

Clarkの貢献モデルに従い、主張（assert/teach）はまず
`ungrounded`（提示済み・未受容）に置く。相手の相づち・答え・
適切な次の発話が受容の証拠となり、`commonGround` へ移る。
ピコが「覚えたよ」と言うのは受容行為であり、ユーザーの教示を
共通基盤に入れる宣言である。逆に、ピコの主張にユーザーが
「違うよ」と返したら、それは受容拒否であり修復連鎖が始まる。

---

## 4. 会話フェーズ機械

```
idle ──挨拶──> opening ──> topic <──> teaching（挿入）
                  │           │  └────> repair（挿入）
                  │           └───────> closing ──> idle
                  └───────────────────> closing
```

- `opening`：挨拶・自己紹介。名前が未登録ならここで聞く。
- `topic`：本編。話題スタックの最上段が現在の話題。
- `teaching` / `repair`：**挿入連鎖**。入る前のフェーズを
  `phaseReturn` に保存し、答え・受容で自動復帰する。
  「○○って何？」→教示→元の話題へ、が自然に書ける。
- `closing`：別れの挨拶。ここから `topic` へ直接は戻れない
  （再開は opening 経由）。遷移の合法性は表で管理し、
  不正遷移は拒否する。

---

## 5. 話題スタック

話題は単一変数でなくスタックで持つ。脱線（挿入話題）は積み、
終われば降ろして元の話題に戻る。各話題は開始ターンと
関連エンティティを持つ。同じ話題の再言及は新規に積まず
エンティティを併合する。深さ上限5（古いものから落とす）。

話題の継続判定は、入力エンティティと現在話題のエンティティの
重なり＋語グラフの拡散活性化（§8）で行う。活性が閾値未満なら
話題転換候補として扱い、急に飛ばず「ところで」等の
転換標識を生成側で付ける。

---

## 6. 感情：自分の感情と相手の感情

### 自分（OCC評価）

感情は直接いじらない。出来事を評価変数で受け取り、導出する。

- `desirability`（出来事×目標）：実現済みなら joy / distress、
  未実現なら likelihood と組み合わせて hope / fear
- `praiseworthiness`（行為×基準）：admiration / reproach
  （ほめられる／叱られるはここ）
- `liking`（対象×態度）：love / hate

強度は評価変数の絶対値。`mood` は valence の遅い指数平均
（係数0.1）、`affect`（PADの pleasure/arousal）は速い成分で
毎ターン mood へ緩和する。目標（beUnderstood / learn /
beLiked）が評価の基準になるため、同じ出来事でも目標の重みで
感情が変わる——これがFAtiMAの「主観的評価」の要点。

### 相手（推定＋不確実性）

相手感情は観測（語彙・文末・感嘆符・音声の抑揚など）からの
推定であり、真値ではない。valence/arousal を観測で平滑化し、
confidence は一致する証拠で増え、証拠がなければ減衰する。
confidence が低い間はラベルを `unknown` とし、生成は断定を
避ける（「元気そうだね」ではなく「今日はどんな気分？」）。
POMDP対話の信念状態の考え方を、分布ではなく
「推定値＋確信度」に圧縮したものである。

---

## 7. 記憶の4層と定着

| 層 | 中身 | 寿命 | 書き込み |
|---|---|---|---|
| working | 直前の行為、現在のエンティティ | 1ターン | 毎ターン上書き |
| episodic | ターン要約＋感情価 | 上限500件 | 追記のみ |
| semantic | 事実（facts）と語グラフ | 永続 | 教示・定着で更新、矛盾は上書き申告 |
| procedural | verbosity等の振る舞いパラメータ | 永続 | ほめ・叱り・指示で少しずつ変化 |

**定着（consolidation）**：エピソードで繰り返し共起した語の組は、
意味記憶の事実候補へ昇格する（`consolidate()`）。教示された
事実は即時定着（taught フラグ）。逆に、長く使われない語は
活性化が減衰し想起候補から外れるが、削除はしない——
「忘れた」のではなく「思い出しにくい」状態を表す。

---

## 8. 言葉の関係性と重要性

### 語グラフ

覚えた言葉はノードになり、関係は重み付きリンクになる。

- **共起リンク**：同じ発話に現れた語同士（重み+1）
- **関係リンク**：格フレームから読めた関係
  （`好き:ラーメン`、`作る:ハンバーグ` のような型付き）
- **定義リンク**：教示「XはYだよ」の X—Y

### 重要度（顕著性スコア）

```
importance(w) = B(w) + 0.5·taught(w) + 0.1·ln(1 + degree(w))
B(w) = ln( Σ_j (age_j + 1)^-0.5 )    … ACT-R基礎レベル、ageはターン数
```

頻度（アクセス回数）と新近性（冪乗減衰）で「思い出しやすさ」を、
教示ボーナスで「教えてもらった大切さ」を、次数で
「話題の中心性」を表す。想起・話題提案・復習（「前に○○って
教えてくれたね」）はこのスコア順に行う。

### 拡散活性化

現在の話題語を種に活性を2ホップまで広げる。活性は
リンク重みに比例して分割され（fan効果：リンクが多い語ほど
1本あたりは薄い）、ホップごとに半減する。得られた活性分布が
「いま関連している語」の集合であり、ゼロ代名詞の指示対象候補、
話題継続判定、連想的な返答（「ハンバーグかあ。お店の味も
いいよね」）の材料になる。

---

## 9. 文法処理パイプライン

```
入力テキスト
  → parser.js        正規化・文分割・括弧・文末助詞・否定・時制
  → 節・格フレーム    述語と項（は/が/を/に/で/と/から/まで）
  → 対話行為判定      question/answer/assert/teach/praise/scold/
                      repair/greeting/closing/ack（+expects, options）
  → 状態更新          applyTurn()（義務・フェーズ・話題・記憶・感情）
  → 生成方針          状態から次の行為を選ぶ（§10）
  → 表層生成          テンプレート＋状態の埋め込み（awa-ttsで発話）
```

日本語固有の要点：

- **主題「は」と主格「が」**：「は」は共通基盤に既にある対象
  （話題）、「が」は新規・焦点。新しいエンティティの登録は
  「が」格から、話題継続は「は」格から読む。
- **ゼロ代名詞**：主語・目的語の省略は常態。指示対象は
  主題＞主格＞同格＞話者の選好順序（桃内2011）で、
  話題スタックと拡散活性化の候補から解く。
  「自分で作る。」の主語は話者、目的語は話題のハンバーグ。
- **文末助詞**：「ね」は同意要請（受容の証拠を弱く求める）、
  「よ」は新規情報の提示、「か/かな」は質問、「なあ」は独白的
  評価。対話行為判定の強い手がかり。
- **格助詞**：「Xを好き」「Xが好き」の揺れ、「Xに会う」
  「Xで食べる」など、述語ごとの項の型を表で持つ。
  形態素解析器なしでは活用の例外を拾いきれないため、
  判定は信頼度付きとし、低信頼では聞き返す。

---

## 10. 生成方針と robot.js への統合計画

生成は状態からの行為選択である。優先順位：

1. 未完義務への応答（質問に答える／答えを受け取る）
2. 修復（理解できなかった点の聞き返し）
3. 受容の表明（相づち・復唱・「覚えたよ」）
4. 相手感情への配慮（confidence が高く valence が低いとき共感）
5. 話題の深掘り（拡散活性化の上位語への質問）
6. 学習のねだり（好奇心が高く、未知語があるとき教示要請）
7. 汎用相づち（話題を変えない）

統合は段階的に：(1) robot.js の `pending` を obligations に
置換、(2) 話題判定を topicStack＋拡散活性化へ、(3) stats を
appraisal 経由へ、(4) facts を語グラフへ移行し importance で
想起順序を決める。各段階で既存テスト（45ターン＋57アサーション）
を通し続ける。`state.js` はその受け皿として単体で検証済み。

---

## 11. 作業例：ハンバーグの会話を状態機械で追う

スクリーンショットの失敗会話を、正しい状態遷移で再生する。

| ターン | 発話 | 行為 | 状態変化 |
|---|---|---|---|
| 1 | あなた「あなたは、ハンバーグ しってる？」 | question（expects: yesno+説明） | phase: topic、topicStack=[food]、義務（owedBy: pico）生成、語「ハンバーグ」登録 |
| 2 | ピコ「知ってるよ。お肉をこねて焼くやつだね。それ、自分で作るの？それともお店？」 | answer＋question（expects: choice, options:[自分で作る, お店]） | 義務1を果たす、義務2（owedBy: user）生成。主張は ungrounded へ |
| 3 | あなた「自分で作る。お店でも食べられる。」 | answer（義務2への第二部分） | 義務2を果たす。ゼロ目的語＝ハンバーグと解釈。リンク ハンバーグ—お店 強化。ピコの主張が受容され commonGround へ |
| 4 | ピコ「自分で作るんだ。すごいね。お店の味と、どっちが好き？」 | ack＋question | 受容表明＋話題深掘り。同じ質問の繰り返しは起きない（義務は果たし済み） |

旧実装の失敗は、ターン1の質問を事実として登録し（行為の
取り違え）、ターン3を義務への答えとして読まなかった
（自己拘束の欠如）こと。状態機械では両方とも構造で防がれる。

---

## 12. 評価計画

台本テスト（`test/state.test.js`、現在44アサーション）に加え、
会話品質を次の指標で測る。

- **隣接ペア完了率**：生成された義務のうち、次ターンで
  正しく果たされた割合。未完義務の放置・二重質問は減点。
- **修復成功率**：修復連鎖に入った後、元のフェーズ・話題へ
  復帰できた割合。
- **話題一貫性**：話題転換に転換標識（「ところで」等）が
  伴った割合。無標識ジャンプは PyBot 型失敗として数える。
- **想起正確性**：教示した事実・名前・好みを、間隔を空けて
  聞かれたときに答えられる割合。importance 減衰との関係を見る。
- **感情の妥当性**：ほめ・叱り・共感場面で emotion ラベルと
  mood の方向が期待通りか。
- **回帰**：ユーザーの実会話で壊れた入力は、必ず台本テストに
  追加してから直す（名前認識・ハンバーグの前例）。

---

## 13. 正直な限界

- 形態素解析なしの表層判定であり、活用・慣用表現・皮肉には弱い。
  信頼度と聞き返しで緩和するが、理解しているわけではない。
- 語グラフは共起と教示から育つため、初期の知識は内蔵表の範囲。
  LLMの世界知識には遠く及ばない。代わりに、知らないことを
  知らないと言い、教えてもらう設計である。
- 相手感情の推定は語彙ベースで、文脈依存の感情（冗談の悪口等）を
  誤る。confidence が低いとき断定しないことが防御線。
- 状態機械は会話の「型」を保証するが、内容の面白さは
  テンプレートと話題知識の質に依存する。型が正しくても
  退屈にはなりうる。
