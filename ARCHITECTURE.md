# ピコ全体設計 — 部品（クラス）列挙とシーケンス

オブジェクト指向による全体設計。現行コードはUMDモジュール＋ファクトリ関数
（`createRobot` 等）なので、「クラス」は原則として
**状態を所有するファクトリ生成オブジェクト**として読む。
継承は使わない。合成（composition）と単方向依存で組む。

前提文書：DESIGN.md（育成）、STATE_MACHINE.md（状態）、
SKELETON.md（意味骨格）、INTEGRATION.md（不足の棚卸し・段階計画）。
本書はそれらを部品と流れとして一枚に束ねる。実装順は INTEGRATION.md の
Phase 1（P0）→ 2（P1）→ 3（P2）に従う。

状態表記：**実働**＝会話で使われている／**単体**＝実装・テスト済みだが未配線／
**部分**＝一部のみ／**未実装**＝設計のみ。

---

## 1. レイヤ構成と依存方向

```
入力層      MicInput / TextInput / ButtonInput
              │ UtteranceEvent
調停層      TurnController（唯一の入口。配線の中心）
              │
理解層      Parser → SkeletonAnalyzer ── Lexicon
              │ Skeleton[]                 ↑
状態層      DialogueState（義務・共通基盤・記憶・感情・関係）
              │ effects
決定層      Policy（行為選択）→ Realizer（表層化）─ TemplateBook
              │ ReplyPlan { text, act, skeleton? }
出力層      Voice (awa-tts) / View (chat/status/face/cards)
横断        Store（永続化）/ Clock / Random（注入）
```

依存は上から下への一方向。理解層は状態層を知らない
（骨格は文だけから決まる）。状態層は表層文を知らない
（act と骨格だけを受ける）。生成は状態を読むが書き換えない
（書き換えは自分の発話を TurnController が状態へ戻すことで起きる）。

この分離が自己拘束の要である：ピコの発話もユーザーの発話と
同じ経路（解析→状態登録）を通るので、「自分が聞いたこと」は
自動的に義務として残る。

---

## 2. 部品列挙

### 2.1 入力層

#### MicInput
- 責務：Web Speech API（ja-JP）の開始・停止、途中結果と確定結果の区別。
- 所有状態：認識中フラグ、連続モード、途中テキスト。
- 公開IF：`start() / stop() / onInterim(cb) / onFinal(cb) / supported`
- 依存：ブラウザAPIのみ。TurnController へは確定テキストだけ渡す
  （途中結果は表示と任意の先行解析用、状態には入れない）。
- 状態：**実働**（index.html:606-、interimResults=true）。iPhone系は非対応→TextInput。

#### TextInput
- 責務：テキスト欄と送信。Enter送信。
- 公開IF：`onSubmit(cb)`、入力欄のクリア。
- 状態：**実働**（index.html:693-）。

#### ButtonInput（ほめ／叱り／リセット）
- 責務：言葉によらない育成操作をイベント化する。
- 公開IF：`onPraise(cb) / onScold(cb) / onReset(cb)`
- 状態：**実働**（robot.praise/scold 直結）。統合後は TurnController 経由にし、
  ほめ・叱りも act として状態へ入れる（§4.5）。

### 2.2 調停層

#### TurnController ★新規・統合の中心
- 責務：1ターンの全工程の順序保証。入力イベントを受け、
  理解→状態更新→行為選択→生成→自己発話の状態登録→保存→表示・発話
  を一本の手続きで回す。フォールバック判定もここ。
- 所有状態：なし（部品への参照のみ）。処理中フラグ（多重ターン防止）。
- 公開IF：
  ```js
  createTurnController({parser, analyzer, state, policy, realizer, store, voice, view, fallback})
  .userTurn(text)      // → Promise<ReplyPlan>
  .buttonTurn(kind)    // 'praise' | 'scold'
  .greeting()          // 起動時の挨拶（状態から生成）
  ```
- 依存：全層。ただし各部品の公開IFだけに触る。
- 状態：**未実装**（INTEGRATION W2）。現在は index.html の
  `handleUtterance`（564-）が robot.reply を直接呼ぶだけ。

### 2.3 理解層

#### Parser
- 責務：正規化、括弧対応、文分割、文特徴（質問・文末助詞・否定・時制ヒント）、
  主節／核／引用の分離。意味には踏み込まない。
- 所有状態：なし（純関数）。
- 公開IF：`parse(text) → {sentences[], mainClause, coreClause, quotedText, isQuestion, ...}`
  ／ `normalize(text)`
- 状態：**実働**（parser.js 224行、テスト57）。

#### Lexicon
- 責務：プリセット知識の正本。act 16種、述語フレーム196種
  （動詞195・形容詞82・コピュラ）、活用形の規則生成（9,778形）、
  名詞15クラス・種名詞374語、定型表現、口語正規化表。
- 所有状態：静的表（起動時に構築）。教示で増えた分は持たない
  （それは DialogueState.semantic が所有し、起動時に再登録する）。
- 公開IF：`ACTS / FRAMES / formsOf(lemma) / nounClass(word) / lookupForm(surface)`
- 状態：**単体**（lexicon.js 394行。カードページのみ使用）。

#### SkeletonAnalyzer
- 責務：文→意味骨格。節分割、述語同定、格割り当て（ARG0/1/2＋修飾）、
  極性・時制・相・モダリティ、act判定、確信度と次点候補、
  未知述語・曖昧格の修復要求（needsRepair）。
  ゼロ代名詞は解決せずプレースホルダで保持する。
- 所有状態：なし（Lexicon 参照のみ）。教示学習の副作用は持たせない
  （現行 `toStateAct` の副作用学習は明示化する。INTEGRATION M2）。
- 公開IF：
  ```js
  analyze(text, parseResult?) → Skeleton[]
  // Skeleton = {act, frame, predicate, args:{ARG0,ARG1,ARG2}, modifiers,
  //             polarity, tense, aspect, modality, confidence, alternatives?, needsRepair?}
  toStateAct(skeleton, speaker) → DialogueAct   // 状態層への射影
  ```
- 状態：**単体**（skeleton.js 868行、テスト297。JDDカバレッジ91.3%→
  改善後 needsRepair 1.8%節単位、NUCC 9.4%。CORPUS_EVAL.md）。

#### ActMapper ★新規（SkeletonAnalyzer の後段）
- 責務：骨格act→対話行為の完成。骨格act集合にない `answer` / `repair` を、
  状態の未完義務との照合で作る（選択質問への答え、expects照合）。
  理解層で唯一状態を読む部品（読み取り専用）。
- 公開IF：`map(skeletons, state.pendingFor('user')) → DialogueAct[]`
- 状態：**未実装**（INTEGRATION U1）。これがないと義務への答え判定が作れない。

### 2.4 状態層

#### DialogueState ★正本（旧 robot 状態と一本化）
- 責務：会話の全状態の所有と遷移。発話actを受けるたびに
  義務・共通基盤・話題・記憶・感情・関係を更新し、effects を返す。
  表層文・台詞は知らない。
- 所有状態（state.js:30-64）：
  ```
  turn, phase/phaseReturn        // opening/topic/teaching/repair/closing
  topicStack                     // 話題と指示対象
  obligations[]                  // 未完義務 {id,kind,askedBy,owedBy,question,expects,options}
  commonGround[] / ungrounded[]  // 提示→受容の2相（言っただけでは共有でない）
  history[]（上限200）
  working / episodic（上限500）/ semantic{facts, 語グラフ} / procedural{verbosity等}
  self{mood, affect, emotion, goals}
  partner{valence, arousal, confidence, label}   // 推定＋不確実性
  relationship{affection, trust, familiarity, praiseCount, scoldCount}
  ```
- 公開IF：
  ```js
  createState() / applyTurn(state, act) → {state, effects}
  pendingFor(state, speaker) / currentTopic(state)
  appraise(state, appraisal) / observePartner(state, obs)
  consolidate(state)                       // 定着・忘却（セッション開始時）
  serialize(state) → string / deserialize(json) → state   // ★追加要
  ```
- 状態：**単体**（state.js 401行、テスト44）。serialize 未実装（M1）、
  appraise/observePartner の入力生成者がいない（A1/A2）。

#### Memory（DialogueState の内部部品として分離可能な単位）
- 責務：4層記憶（working/episodic/semantic/procedural）、語グラフ
  （共起・関係・定義リンク）、重要度 B=ln(Σt^-0.5)＋教示ボーナス、
  拡散活性化による想起、定着（エピソード→意味）。
- 公開IF：`rememberWord / linkWords / importance / spreadingActivation / consolidate`
- 状態：**単体**（state.js 内に実装済み）。当面は DialogueState 内に留め、
  肥大したら切り出す。

#### Affect（同上、内部部品）
- 責務：自分の感情（OCC評価：出来事×目標・行為×基準・対象×態度→
  joy/hope/fear/admiration等、moodは遅い平均）と相手感情の推定。
- 公開IF：`appraise / observePartner`
- 状態：**部分**（評価器はあるが入力写像がない。A1/A2）。

### 2.5 決定・生成層

#### Policy（行為選択）★新規・統合最大の部品
- 責務：状態と effects から「次に何をするか」を1つ選ぶ。台詞は作らない。
  優先順位（STATE_MACHINE.md §10）：
  義務応答 ＞ 修復 ＞ 受容（相づち・復唱） ＞ 共感 ＞ 深掘り質問 ＞ 学習ねだり ＞ 雑談。
- 所有状態：直近に選んだ行為・質問の履歴（同じ質問の繰り返し防止）。
- 公開IF：
  ```js
  createPolicy({random}) .decide(state, effects, lastActs) → ActionPlan
  // ActionPlan = {kind:'answer'|'repair'|'accept'|'empathize'|'followup'|
  //               'learn'|'chat'|'greet', topic?, obligationId?, skeleton?}
  ```
- 状態：**未実装**（INTEGRATION G1）。

#### Realizer（表層化）
- 責務：ActionPlan＋状態→表層文。3経路を持つ：
  (a) TemplateBook から行為×条件で台詞を引く、
  (b) SkeletonGenerator で骨格から文を組み立てる（復唱・確認・要約）、
  (c) 修復質問文の生成（未知語・曖昧格）。
  verbosity・成長段階・mood による文体調整、直近台詞の回避。
- 公開IF：`realize(plan, state) → {text, act, skeleton?}`
  （act/skeleton を返すのは、自分の発話を状態へ戻すため）
- 状態：**部分**。台詞資産は robot.js 内に散在（G2で再編）、
  generate はカード往復表示のみ（G3）。

#### TemplateBook
- 責務：台詞表の正本。話題open/follow（8話題）、共感、冗談、挨拶、
  安全側定型応答（S3）等を、行為×条件で引ける形で保持。
- 公開IF：`pick(kind, conditions, random) → string`
- 状態：**部分**（robot.js の TOPICS 等。分離が G2）。

#### SkeletonGenerator
- 責務：骨格→表層文。解析とパターン表を共有する双方向設計
  （述語1つ追加で両方向増える。SKELETON.md §4）。
- 公開IF：`generate(skeleton, style?) → string`
- 状態：**単体**（skeleton.js:729-、往復一致 NUCC97.4%/JDD94.9%）。

#### FallbackResponder（旧 robot 経路）
- 責務：骨格が needsRepair／低確信のときの旧正規表現応答。
  移行期間の安全網。Phase 2 で縮小、最終的には定型応答のみ残す。
- 公開IF：`reply(text) → string`（現行 robot.reply）
- 状態：**実働**（robot.js 442行、45ターン台本）。統合後は従属部品。

### 2.6 出力層

#### Voice（awa-tts）
- 責務：テキスト→読み（G2P、漢字対応5,619B）→音声合成（754Bモデル既定、
  252B/2,016B切替）→再生。再生中フラグと停止。
- 所有状態：WASM・モデル、AudioContext、再生状態。
- 公開IF：`init() / speak(text) → Promise / stop() / speaking`
- 状態：**実働**（index.html:226-343）。割り込み（barge-in）は未対応（V2）。

#### View
- 責務：表示のみ。会話バブル、ステータスバー4本（きげん/なつき/げんき/
  こうきしん）、顔・口パク、成長段階、骨格カード（任意表示 V1）。
  状態は所有せず、描画用の写像を受け取る。
- 公開IF：`addBubble(who,text) / renderStatus(viewModel) / renderFace(face) /
  renderCards(skeletons)`
- 状態：**実働**（index.html:530-、skeleton-cards.html）。
  表示値は現在 robot.stats 直結。統合後は DialogueState からの
  写像（A3）に差し替える。

### 2.7 横断

#### Store
- 責務：永続化。保存形式の版管理（v1→v2移行）、壊れた保存への防御、
  サイズ監視と剪定、エクスポート／リセット。
- 公開IF：`load() → state|null / save(state) / clear() / export() / import(json)`
- 状態：**部分**（index.html:529、`pico-state-v1` に robot 状態のみ。P1/M1）。

#### Clock / Random
- 責務：時刻（挨拶・曜日）と乱数の注入。テストの決定性のため
  部品は直接 `Date` / `Math.random` を呼ばない。
- 状態：**部分**（robot は random 注入済み。時刻は各所で直接参照）。

---

## 3. クラス図とデータフロー

```mermaid
classDiagram
    class TurnController {
        +userTurn(text) ReplyPlan
        +buttonTurn(kind) ReplyPlan
        +greeting() ReplyPlan
    }
    class MicInput { +start() +stop() +onFinal(cb) }
    class TextInput { +onSubmit(cb) }
    class ButtonInput { +onPraise(cb) +onScold(cb) }
    class Parser { +parse(text) ParseResult }
    class Lexicon { +ACTS +FRAMES +nounClass(word) }
    class SkeletonAnalyzer {
        +analyze(text, parse) Skeleton[]
        +toStateAct(skel, speaker) DialogueAct
    }
    class ActMapper { +map(skels, pending) DialogueAct[] }
    class DialogueState {
        +applyTurn(act) effects
        +pendingFor(speaker)
        +serialize() +deserialize(json)
    }
    class Memory { +rememberWord() +importance() +consolidate() }
    class Affect { +appraise() +observePartner() }
    class Policy { +decide(state, effects) ActionPlan }
    class Realizer { +realize(plan, state) ReplyPlan }
    class TemplateBook { +pick(kind, cond) string }
    class SkeletonGenerator { +generate(skel) string }
    class FallbackResponder { +reply(text) string }
    class Voice { +speak(text) +stop() }
    class View { +addBubble() +renderStatus() +renderCards() }
    class Store { +load() +save(state) +clear() }

    MicInput --> TurnController : 確定テキスト
    TextInput --> TurnController
    ButtonInput --> TurnController
    TurnController --> Parser
    TurnController --> SkeletonAnalyzer
    TurnController --> ActMapper
    TurnController --> DialogueState
    TurnController --> Policy
    TurnController --> Realizer
    TurnController --> FallbackResponder : 低確信時
    TurnController --> Voice
    TurnController --> View
    TurnController --> Store
    SkeletonAnalyzer --> Lexicon
    SkeletonGenerator --> Lexicon
    DialogueState *-- Memory
    DialogueState *-- Affect
    Realizer --> TemplateBook
    Realizer --> SkeletonGenerator
    ActMapper ..> DialogueState : 義務を参照（読取専用）
    Policy ..> DialogueState : 読取専用
```

データの形（部品間の契約）：

| データ | 作る部品 | 受ける部品 | 中身 |
|---|---|---|---|
| ParseResult | Parser | SkeletonAnalyzer | 文・主節・引用・質問判定 |
| Skeleton[] | SkeletonAnalyzer | ActMapper / View(カード) | act・述語・ARG・修飾・確信度 |
| DialogueAct | ActMapper / Realizer | DialogueState | type・話者・骨格・expects/options |
| effects | DialogueState | Policy | 義務完了/未達・学習・感情変化 |
| ActionPlan | Policy | Realizer | 行為種別・話題・対象義務 |
| ReplyPlan | Realizer | TurnController→Voice/View/State | text・act・skeleton |

---

## 4. シーケンス

### 4.1 通常ターン

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant TC as TurnController
    participant P as Parser
    participant SA as SkeletonAnalyzer
    participant AM as ActMapper
    participant DS as DialogueState
    participant PO as Policy
    participant RE as Realizer
    participant V as Voice/View
    participant ST as Store
    U->>TC: userTurn("今日は仕事で疲れた")
    TC->>P: parse(text)
    P-->>TC: ParseResult
    TC->>SA: analyze(text, parse)
    SA-->>TC: Skeleton[assert 疲れる cause=仕事]
    TC->>AM: map(skeletons, DS.pendingFor(user))
    AM-->>TC: DialogueAct[assert]
    TC->>DS: applyTurn(act)
    DS-->>TC: effects[受容待ち, 感情推定更新]
    TC->>PO: decide(state, effects)
    PO-->>TC: ActionPlan[empathize + followup]
    TC->>RE: realize(plan, state)
    RE-->>TC: ReplyPlan{text:"おつかれさま。…", act:question}
    TC->>DS: applyTurn(自分の発話act)  %% 自己拘束：義務生成
    TC->>ST: save(state)
    TC->>V: addBubble + speak(text)
```

要点：最後の `applyTurn(自分の発話)` が現行にない工程。
これでピコの質問が義務として残り、次ターンの答えを受け取れる。

### 4.2 質問→答え（義務、ハンバーグ会話）

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant TC as TurnController
    participant DS as DialogueState
    participant AM as ActMapper
    participant PO as Policy
    U->>TC: "ハンバーグ知ってる？"
    TC->>DS: applyTurn(question 知る ARG1=ハンバーグ)
    Note over DS: 義務A: ピコが答える番
    TC->>PO: decide → answer + followup(選択質問)
    TC->>DS: applyTurn(自分のquestion options=[自分で作る, お店])
    Note over DS: 義務A完了／義務B: ユーザーが答える番
    U->>TC: "自分で作る。お店でも食べられる。"
    TC->>AM: map(骨格, pendingFor(user)=義務B)
    AM-->>TC: DialogueAct[answer → 義務B]
    TC->>DS: applyTurn(answer)
    DS-->>TC: effects[obligation-discharged B]
    TC->>PO: decide → accept（復唱）+ 深掘り
    Note over PO: 義務Bは完了済みなので<br/>同じ選択質問は再生成されない
```

現行 robot は pending 1枠で答えの照合をしないため同じ質問を繰り返した。
義務＋ActMapper で構造的に起きなくなる。

### 4.3 未知語の教示（挿入連鎖と復帰）

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant TC as TurnController
    participant SA as SkeletonAnalyzer
    participant DS as DialogueState
    participant PO as Policy
    U->>TC: "ゾルトラークは人を殺す魔法だよ"
    TC->>SA: analyze
    SA-->>TC: Skeleton[teach 定義 ARG0=ゾルトラーク]
    TC->>DS: applyTurn(teach)
    Note over DS: semantic.facts＋語グラフ辺を登録<br/>phase: topic→teaching（phaseReturn保持）
    TC->>PO: decide → accept + 想起確認
    TC->>DS: applyTurn(自分のaccept)
    Note over DS: phase: teaching→topic へ自動復帰
    U->>TC: （後日）"ゾルトラークって何だっけ"
    TC->>DS: applyTurn(question)
    TC->>PO: decide → answer（factsから）
```

未知語を聞き返す場合も同じ挿入連鎖：
`needsRepair → Policy[learn] → 「教えてくれる？」義務生成 →
ユーザーの定義が answer として義務を果たし、元の話題へ復帰`。

### 4.4 修復（聞き返し）

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant TC as TurnController
    participant SA as SkeletonAnalyzer
    participant DS as DialogueState
    participant PO as Policy
    participant RE as Realizer
    U->>TC: "スマホで見た"（で＝道具/場所が曖昧）
    TC->>SA: analyze
    SA-->>TC: Skeleton[confidence低, alternatives, needsRepair]
    TC->>DS: applyTurn(低確信act、ungroundedに保持)
    TC->>PO: decide → repair（義務応答の次に優先）
    TC->>RE: realize(repair)
    RE-->>TC: "スマホで、っていうのは道具の意味？"
    TC->>DS: applyTurn(自分のrepair質問) %% 義務生成、phase=repair
    U->>TC: "うん、道具"
    TC->>DS: applyTurn(answer) → 骨格補完、commonGroundへ
    Note over DS: phase: repair→topic 復帰
```

修復に失敗し続けたら FallbackResponder へ落とすか、
「分からない、教えて」と学習ねだりに切り替える（W6の分岐規則）。

### 4.5 ほめ／叱り（自然言語のみ、ボタン廃止 2026-12-30）

ユーザー決定によりボタンは廃止。「すごいね」等の自然文からほめカードが
生まれてピコに届き、状態が変わる。以下のシーケンスの入口は
ButtonInputではなく通常のuserTurn（act=praise/scold）である。

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant BI as ButtonInput
    participant TC as TurnController
    participant DS as DialogueState
    participant PO as Policy
    U->>BI: ほめるボタン
    BI->>TC: buttonTurn('praise')
    TC->>DS: applyTurn(act=praise, speaker=user)
    Note over DS: relationship.praiseCount++<br/>appraise→joy、mood上昇<br/>procedural: 振る舞い学習の入力
    TC->>PO: decide → accept（喜び表明）
    TC-->>U: 表情・ステータス更新＋発話
```

言葉のほめ・叱りも同じ act に合流する。ボタンと言葉で
状態遷移が分かれないことが要点（現行はボタンが robot 直結）。

### 4.6 音声入力（途中→確定）

```mermaid
sequenceDiagram
    actor U as ユーザー
    participant MI as MicInput
    participant V as View
    participant TC as TurnController
    U->>MI: 発話開始
    loop 途中結果
        MI-->>V: onInterim("きょうは…")  %% 表示のみ、状態に入れない
        opt 先行解析（V3、任意）
            MI-->>TC: 骨格を先行計算（相づち準備）
        end
    end
    MI->>TC: onFinal("今日は仕事で疲れた")
    TC->>TC: userTurn（§4.1）
    TC-->>MI: 発話中は認識停止、終了後に連続モード再開
```

### 4.7 起動・復元

```mermaid
sequenceDiagram
    participant ST as Store
    participant DS as DialogueState
    participant LX as Lexicon
    participant TC as TurnController
    participant V as Voice/View
    ST->>ST: load()（v1形式なら v2 へ移行変換）
    ST-->>DS: deserialize(json)
    DS->>LX: 教示フレーム・語クラスを再登録（M2）
    DS->>DS: consolidate()（定着・忘却、M4）
    TC->>TC: greeting()（名前・前回話題・時刻から生成）
    TC->>V: ステータス・顔を描画、挨拶を発話
```

---

## 5. 設計クラス → 現行ファイル → ギャップ

| 設計クラス | 現行ファイル | 状態 | ギャップ（INTEGRATION番号） |
|---|---|---|---|
| MicInput / TextInput / ButtonInput | index.html 内 | 実働 | TurnController 経由化 |
| TurnController | なし（handleUtterance が代行） | 未実装 | W2/W3/W4/W6 |
| Parser | parser.js | 実働 | — |
| Lexicon | lexicon.js | 単体 | index.html 読込（W1）、教示分の再登録（M2） |
| SkeletonAnalyzer | skeleton.js analyze | 単体 | 配線（W2）、副作用学習の明示化（M2） |
| ActMapper | なし（toStateAct のみ） | 未実装 | U1 |
| DialogueState | state.js | 単体 | 正本化・移行（W5）、serialize（M1） |
| Memory / Affect | state.js 内 | 部分 | 入力写像（A1/A2）、運用（M4） |
| Policy | なし（設計のみ） | 未実装 | G1 |
| Realizer | robot.js 内に散在 | 部分 | 台詞再編（G2）、generate利用（G3） |
| TemplateBook | robot.js TOPICS等 | 部分 | 分離（G2）、安全定型（S3） |
| SkeletonGenerator | skeleton.js generate | 単体 | 会話利用（G3/G5） |
| FallbackResponder | robot.js reply | 実働 | 従属化、段階的縮小 |
| Voice | index.html awa-tts部 | 実働 | 割り込み（V2） |
| View | index.html / skeleton-cards.html | 実働 | 状態写像（A3）、カード統合（V1） |
| Store | index.html savePico | 部分 | 版管理・移行（P1）、剪定（P3） |
| Clock / Random | 各所 | 部分 | 注入の徹底 |

---

## 6. 実装規約（部品を増やすときの約束）

1. **状態の所有者は1つ**。同じ概念を2部品が持たない
   （二重状態モデルが統合を止めた教訓）。表示値は写像で導出する。
2. **理解は純関数、状態遷移は applyTurn のみ**。
   解析部品が記憶を書き換えない。学習は act として状態へ入る。
3. **自分の発話も同じ経路**。Realizer は text だけでなく act を返し、
   TurnController が必ず状態へ戻す。
4. **確信度を消さない**。低確信・次点候補は修復か聞き返しに使い、
   断定しない（相手感情の推定も同様）。
5. **外部送信を増やさない**。ピコ本体は端末内完結（S1）。
   音声認識の外部処理は注記を維持する。
6. **台本テストが契約**。部品のIF変更は統合台本
   （ハンバーグ・教示→想起・修復→復帰・選択質問）を壊さないこと（E1）。
