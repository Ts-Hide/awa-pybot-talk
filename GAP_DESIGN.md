# GAP_DESIGN.md — 指針監査ギャップ7件の追加設計

前提：PRINCIPLE_AUDIT.md（2026-12-30、commit `6dde1f9` 時点）の
優先順位つきギャップ7件について、「それぞれに何を足すか」を
実装に直結する粒度で設計する。部品名・規約は ARCHITECTURE.md に従う
（状態所有者は1つ、理解は純関数、遷移は applyTurn のみ、
自分の発話も同じ経路、確信度を消さない、外部送信を増やさない、
台本テストが契約）。

指針（4層）：1 共通基盤を積む／2 行為に行為で応じる／
3 自分の発話に拘束される／4 壊れたら直す。

各ギャップの書式：目的（層との対応）／設計（状態変更・部品・IF・
Policy規則・生成テンプレート）／シーケンス／テスト台本／工数・依存／
リスク・非目標。

現行の足場（設計が前提にする実働部品）：
- `controller.js`：ActMapper（ANSWERABLE写像、controller.js:50-64）、
  Policy.decide（優先順位分岐）、Realizer（plan.kind→台詞＋ownActs）、
  fallbackTurn（robot.js、質問を正規表現で義務化）。
- `state.js`：obligations（expects/options/sinceTurn）、
  commonGround/ungrounded（present/accept、text のみ保持）、
  history/episodic、semantic.facts＋語グラフ（importance/
  spreadingActivation/consolidate は読み手なし）、
  self/partner/relationship（appraise/observePartner、読み手なし）、
  stats（表示用、self と二重）。
- `skeleton.js`：analyze（confidence/alternatives/needsRepair）、
  generate（骨格→文、往復一致 NUCC 97.4%/JDD 94.9%）、
  repairQuestion（alternatives から確認文を生成可能だが到達不能）、
  toStateAct。

---

## ギャップ1：積んだ共通基盤を読む（層1・3）

### 目的
層1「積む」は記録まで具体化され、利用が未着手（監査の最大所見）。
commonGround／facts／episodic／語グラフを生成の入力にし、
「前に言ってたね」と参照できるようにする。あわせて層3の
「自分の主張との一貫性」の前提（読める共通基盤）を作る。

### 設計

**状態変更（state.js）**
- `present(state, text, source, extra)` を拡張し、ungrounded/
  commonGround の要素に骨格由来の構造を持たせる：
  ```js
  { text, turn, source,
    skeleton: {frame, predicate, args:{ARG0,ARG1,ARG2}, polarity} | null,
    entities: [..], canonical: '…' }   // Skeleton.canonical() の正規形
  ```
  applyTurn は act.skeleton があれば渡す（toStateAct に skeleton を
  含める。ActMapper が付与、ownActs には Realizer が付与）。
  旧保存データの要素は skeleton:null として読み飛ばす（移行不要）。
- 読み取り専用クエリを state.js に追加（純関数、状態を変えない）：
  ```js
  recentGround(state, n)                 // 直近の受容済み命題
  findGround(state, {entity, frame})     // entity/述語で検索、最新優先
  groundSummary(state, topic)            // 話題に関する命題を最大3件
  lastMentioned(state, entity)           // 最終言及ターン（「前に」判定用）
  resolveZero(state, role)               // ゼロ指示の解決候補
  ```
  resolveZero は working.entities → topicStack 末尾 entities →
  recentGround の ARG1 の順に候補を返し、確信度付き
  `{entity, confidence}` とする。解決できなければ null
  （断定しない、規約4）。
- 受容条件の精密化（監査：ack/answer で未受容を全確定させる粗さ）：
  accept の matcher を「相手の ack/answer は、直近2ターン以内に
  提示された相手側命題だけを受容」に狭める。古い ungrounded は
  5ターンで失効させ effects `grounding-expired` を出す
  （言っただけでは共有されていない、の裏側）。

**部品・IF（controller.js）**
- ActMapper：骨格のゼロ指示（ARG が zero プレースホルダ）を
  `State.resolveZero` で解決し、`act.resolvedArgs` に
  `{ARG1:{entity, confidence, source:'zero-resolution'}}` を付ける。
  confidence < 0.6 のときは解決せず、ギャップ4の確認候補にする。
- Policy に新 plan を追加（優先順位は accept の直後）：
  - `recall-reference`：相手の発話 entity が findGround に当たり、
    lastMentioned が3ターン以上前 → 「前に言ってた{entity}だね」
    ＋当時の命題の復唱。
  - `echo-assert`：assert 受領時、confidence ≥ 0.75 なら
    SkeletonGenerator で骨格から文を組み立てて復唱する
    （「{生成文}んだね」）。テンプレート復唱より
    「理解した内容」が相手に見える＝修復の材料（層4にも効く）。
  - `summary`：相手が「何話してたっけ」「まとめると」等
    （正規表現で検出）→ groundSummary を列挙。
    closing 時にも1件だけ添える（「今日は{entity}の話が楽しかった」）。
  - `contradiction-check`：相手の assert の canonical が
    既存 commonGround と frame・ARG 一致で polarity だけ反転、
    または facts と食い違う場合 → 断定せず確認
    「あれ、前は{旧}って言ってた気がするけど、変わったの？」
    義務 expects:'confirm' を立てる（ギャップ2の検証に乗る）。
- フォローアップ質問の材料に語グラフを使う：
  followup(topic) の候補が尽きたら、spreadingActivation
  （種＝直近 entity、2ホップ）上位の未出語で
  「{語}も気になるなあ。どんな感じ？」を生成する。
  importance は候補の順位付けに使う（読み手の付与）。
- greeting()：episodic/history から前回話題を1件参照する
  （「この前は{topic}の話をしたね」）。lastSeen が別日なら必須、
  同日なら省略。

**生成テンプレート（Realizer）**
- recall-reference：「前に言ってた{entity}だね。{復唱文}」
- echo-assert：「{生成文}んだね。」＋既存 followup
- summary：「うん、{命題1}。それから{命題2}。」命題は
  generate(skeleton) で表層化、skeleton:null の旧要素は text を使う。
- contradiction-check：上記の通り。相手が「変わった」なら
  commonGround の旧命題を superseded:true にして新命題を積む
  （削除しない。履歴として残す）。

### シーケンス
```
U: 昨日、京都に行ったんだ        → assert 提示→ungrounded
P: 京都に行ったんだね。どうだった？（echo-assert＋質問＝義務）
U: 楽しかった                    → answer→命題が commonGround へ
   …数ターン後…
U: 京都の写真、見せたいな
P: 前に言ってた京都だね。昨日行ったんだよね。（recall-reference）
```

### テスト台本（test/integration.test.js 追加）
1. assert→echo-assert で生成文が含まれる／命題が受容後に
   commonGround に skeleton 付きで入る。
2. 3ターン以上後の再言及で recall-reference が出る／
   直後の再言及では出ない。
3. 「何話してたっけ」で summary が直近命題を含む。
4. 矛盾 assert で contradiction-check が出て、義務が立つ／
   「変わった」で旧命題 superseded、新命題が積まれる。
5. ゼロ指示「それ、好き」→ resolveZero で直近 entity に解決／
   候補なしでは解決しない（断定しない）。
6. 旧形式保存（skeleton なし要素）の deserialize→summary が壊れない。

### 工数・依存
工数 M。依存：なし（単独で着手可）。contradiction-check の
確認義務はギャップ2の expects:'confirm' 検証があると堅くなる
（無くても free として動く）。

### リスク・非目標
- 復唱の誤りが「分かってない」印象を強めるリスク：
  confidence 閾値で抑え、誤復唱はギャップ3の訂正で直せる形にする。
- 非目標：命題の真偽判定、長期要約の自動生成（LLMなし）、
  相手知識モデルの完全化（know-answer の「知ってるよ」固定は
  facts 照合に置き換える範囲まで：facts に無い thing は
  「知らないなあ、教えて？」に変える。これだけ本ギャップに含める）。

---

## ギャップ2：答えの妥当性と未応答処理（層3）

### 目的
層3の核「自分の質問に拘束される」を、答えの型照合まで深める。
現行は何を言っても義務が果たされ、未応答（obligation-unaddressed）
は Policy が読まず、義務に期限がない。

### 設計

**状態変更（state.js）**
- obligation に `attempts: 0`、`expiresTurn: sinceTurn + 6` を追加。
  applyTurn 冒頭で期限切れを掃除し effects
  `obligation-expired` を出す（自分の質問が古くなったら
  なかったことにする。ただし teach 義務は期限なし＝
  教えてもらう約束は残す。expects:'definition' は除外）。
- discharge 条件を変更：act.type==='answer' でも
  `act.answerVerdict === 'mismatch'` のときは discharge せず、
  attempts++、effects `obligation-mismatch` を出す。
  verdict が無い旧経路（fallback の ack 等）は従来通り discharge
  （後方互換）。
- 未応答の記録：obligation-unaddressed に `streak`（連続未応答数）
  を付け、obligation 側にも `unaddressed: n` を持たせる。

**部品・IF（controller.js ActMapper）**
- `validateAnswer(pending, skeletons, text)` を新設（純関数）：
  ```js
  // → {verdict:'match'|'partial'|'mismatch'|'unaddressed',
  //    matchedOption?, reason}
  ```
  expects 別の照合規則：
  | expects | match | partial | mismatch |
  |---|---|---|---|
  | choice | options のいずれかを含む（語幹一致含む） | 両方含む／関連語のみ | どちらも含まない assert |
  | yesno | はい/うん/そう/いいえ/違う 等 | 曖昧な ack | 無関係な assert |
  | definition | 定義抽出成功（現行 teachWord 経路） | 長い説明のみ | 「知らない」「分からない」 |
  | name | extractProfile.name あり | — | 名前でない assert |
  | repair/confirm | はい/うん/そう/違う/いいえ | ack のみ | 無関係 |
  | free | assert/fragment/emotion いずれか | ack のみ | （mismatch にしない） |
  - 「分からない／知らない」は全 expects で
    verdict:'declined' とし、義務は果たされたものとして
    discharge する（答えられない、も正当な第二部）。
  - 質問返し（act=question）・greeting・farewell は
    verdict:'unaddressed'（答えとして写像しない。
    現行 ANSWERABLE に含まれないものは元々そうだが、
    明示して effects に残す）。
- ActMapper.map は pending があるとき validateAnswer を呼び、
  verdict を act に付ける。mismatch の act は type を 'answer' に
  せず元の type のまま（主張として共通基盤には積む）。

**Policy規則**
- `obligation-mismatch` effect かつ attempts < 2 →
  plan `re-ask`：「ごめん、聞き方が悪かったかな。
  {元の質問}」選択肢があれば再掲。義務は残る（自己拘束の維持）。
- attempts ≥ 2 → plan `drop-obligation`：「無理に答えなくて
  大丈夫だよ」＋義務を discharge（諦めも責任の取り方）。
  effects ではなく Policy が state の discharge を呼ぶのではなく、
  ownActs に `{type:'ack', discharges: obligationId}` を載せ、
  applyTurn が処理する（遷移は applyTurn のみ、規約2）。
- `obligation-unaddressed`：streak=1 は通常処理を優先
  （話題転換を許す）、streak≥2 で plan `gentle-remind` を
  返答の末尾に添える（「ところで、{質問}ってどう？」）。
  義務が expiresTurn に達したら黙って落とす（蒸し返さない）。
- declined → plan `accept-declined`：「そっか、分からなくても
  大丈夫」＋必要なら learn-ask への切替（definition の場合）。

### シーケンス
```
P: それ、自分で作るの？それともお店？（義務 choice）
U: 今日は暑いね
   validateAnswer → mismatch（options 不含）
P: ごめん、聞き方が悪かったかな。ハンバーグは自分で作る派？お店派？
U: お店かな
   validateAnswer → match（matchedOption=お店）→ discharge
P: お店なんだね。（accept-answer、復唱は matchedOption 由来）
```

### テスト台本
1. choice に無関係 assert → re-ask、義務残存／次に正答で discharge。
2. mismatch 2回 → drop-obligation、義務消滅、同じ質問を繰り返さない。
3. 「分からない」→ declined、discharge、accept-declined。
4. 質問返し2回 → gentle-remind が添う／1回では添わない。
5. 6ターン放置 → obligation-expired、蒸し返しなし。
   definition 義務は期限切れしない。
6. free 義務は従来通り何でも discharge（回帰防止）。
7. ハンバーグ既存台本が全て通る（match 判定で壊れない）。

### 工数・依存
工数 M。依存：なし。ギャップ1・3・4の確認義務
（expects:'confirm'）が本設計の検証表に乗るため、
先に入れると後続が楽になる。

### リスク・非目標
- 照合が厳しすぎて会話が尋問になるリスク：free は緩く、
  re-ask は最大1回＋言い訳付き、attempts 上限で必ず解放する。
- 非目標：答えの意味的正誤判定（事実照合はギャップ1の
  contradiction-check の範囲まで）、複数義務の同時処理
  （pendingFor 最新1件のまま。挿入連鎖は phaseReturn 1段のまま）。

---

## ギャップ3：相手発の修復と自己訂正（層4）

### 目的
修復を双方向にする。現行はピコ発の聞き返しのみで、
「どういう意味？」への言い直しと「違う」での訂正受容がない。
層4「壊れたら直す」は、相手が壊れを申告したときに
直せることで初めて成立する。

### 設計

**act 追加（ActMapper 前段、skeleton act には足さない）**
骨格act集合は文の意味、修復申告は対話行為なので ActMapper で作る
（answer/repair と同じ位置づけ）。ANSWERABLE 写像より前に判定する
（「違う」が choice 義務の答えに化けるのを防ぐ。
ただし pending が yesno/confirm のときの「違う」は答えが正しいので、
その場合は修復申告にしない）。
```js
{ type:'repair-request', target:'last-own' }   // どういう意味？/え？/もう一回言って/何て言った？
{ type:'correction', corrected: <骨格 or text> } // 違う、そうじゃなくてX／XじゃなくてY
```
検出は正規表現表（controller.js 内 REPAIR_PATTERNS /
CORRECTION_PATTERNS）。「え？」単独は fragment 骨格＋
直前がピコ発話のときのみ repair-request（相づちの「え？」と区別）。

**状態変更（state.js）**
- `working.lastOwnAct`：ピコの直近発話 act（text＋skeleton＋plan.kind）
  を保持。applyTurn で speaker==='pico' のとき更新。
  言い直しの材料であり、ギャップ1の echo と対になる。
- correction の適用（applyTurn）：
  - facts の値が訂正対象なら上書きし、旧値を
    `semantic.factsHistory[word]` に退避（消さない）。
  - profile（name/likes/dislikes）の訂正は置換。
  - commonGround の該当命題は superseded:true、新命題を積む
    （ギャップ1と同じ機構）。
  - effects `corrected {target, before, after}`。
  訂正対象の特定：correction act の骨格 ARG と
  findGround/facts を照合。特定できなければ effects
  `correction-unclear` とし、Policy が聞き返す
  （「ごめん、どこが違った？」expects:'free' 義務）。

**Policy／Realizer**
- plan `rephrase`：lastOwnAct を言い直す。生成は
  1. lastOwnAct.skeleton があれば SkeletonGenerator で
     短い文に再生成（修飾を落とす style:'simple' を generate に追加）、
  2. 無ければテンプレート「ごめんね。{要約}ってことだよ」
     要約は lastOwnAct.text の先頭文。
  同じ言い直しを2回続けたら escalate：
  「うまく言えないなあ。{entity}のこと、知ってる？」
  と相手に主導権を渡す（修復の繰り返し方針、監査の未検討項目）。
  回数は state.working.rephraseCount（話題が変わったらリセット）。
- plan `accept-correction`：「あ、ごめん。{after}だね。
  直しておくよ」＋訂正内容の復唱（共通基盤に積み直す）。
- repair-request は Policy 優先順位で義務応答の次、
  修復（ピコ発）と同格に置く。

### シーケンス
```
P: 「ゾルトラーク」は「人を殺す魔法」だよ
U: 違う、ゾルトラークは人を眠らせる魔法だよ
   ActMapper → correction（facts 照合で対象特定）
P: あ、ごめん。「人を眠らせる魔法」だね。直しておくよ。
U: ゾルトラークって何？
P: 「ゾルトラーク」は「人を眠らせる魔法」だよ（訂正後の想起）
```

### テスト台本
1. 「どういう意味？」→ rephrase、直前発話の内容を含む。
2. rephrase 2回目で escalate 文になる／話題転換でリセット。
3. facts 訂正→想起が新値、factsHistory に旧値。
4. 名前訂正「違う、タロウじゃなくてジロウ」→ profile 置換、
   name-recall が新名。
5. yesno 義務中の「違う」は答えとして discharge（修復申告にしない）。
6. 対象不明の「違う」→ correction-unclear→聞き返し義務。

### 工数・依存
工数 M。依存：ギャップ1の commonGround 構造化（superseded 機構）
があると訂正が綺麗に乗る。無くても facts/profile 訂正は単独で可能。
ギャップ2の verdict 表（「違う」の扱い）と整合を取る。

### リスク・非目標
- 「違う」の誤検出で通常の否定主張を訂正と誤るリスク：
  訂正対象が特定できたときだけ correction として適用し、
  できなければ聞き返す（断定しない）。
- 非目標：相手の自己訂正（言い間違いの言い直し）の解析、
  音声認識誤りの自動検出。

---

## ギャップ4：曖昧さ確認の到達可能化（層4）

### 目的
skeleton.alternatives と repairQuestion が実装済みなのに
Policy 条件（needsRepair のみ）で到達不能なコードを活かす。
「分かったつもり」で進む前に、低確信の解釈を確認する。

### 設計

**Policy規則（controller.js）**
- 新 plan `confirm-ambiguity`。発火条件（全て満たすとき）：
  1. skeleton.alternatives.length ≥ 1 かつ confidence < 0.65
  2. act が assert/teach/request（取り違えの害がある行為。
     ack/fragment/emotion では確認しない）
  3. 直近3ターン以内に confirm-ambiguity を出していない
     （state.working.lastConfirmTurn、確認の連打防止）
  4. verbosity > 0（静かに、と言われたら確認も控える）
  5. pending 義務への答えでない（答えの確認はギャップ2の担当）
- 優先順位：repair（needsRepair）の直後、praise/scold の前。
  ただし learned/name 等の確定情報があるターンはそちら優先
  （確認で流れを止めすぎない）。

**状態・義務**
- 確認質問は ownActs の question として義務化：
  expects:'confirm'、meta:{confirmOf:{skeleton, alternative,
  surface}}。骨格は JSON 化可能な形で meta に入れる
  （alternatives は骨格オブジェクトなのでそのまま入る）。
- 答えの処理（ActMapper＋Policy）：
  - 肯定（はい/うん/そう）→ 本解釈で commonGround へ
    （act に confirmChoice:'main' を付け、applyTurn が
    meta.confirmOf.skeleton を命題として present→accept）。
  - 否定・次点の語を含む → 次点解釈で同様に積む。
  - それ以外 → ギャップ2の mismatch 扱い（re-ask はせず、
    「そっか、じゃあそのまま聞くね」で解放。確認は1回限り）。
- plan `confirm-accepted`：「ありがとう、{解釈の復唱}だね」
  復唱は generate(選択された骨格)。

**生成**
- 質問文は既存 Skeleton.repairQuestion(skeleton) を使う
  （「スマホで、っていうのは道具の意味？」型）。
  repairQuestion が null の場合は発火しない（条件6として追加）。

### シーケンス
```
U: スマホで見た        （で＝道具/場所、alternatives あり、conf 0.6）
P: スマホで、っていうのは道具の意味？（confirm-ambiguity、義務 confirm）
U: うん、道具
P: ありがとう、スマホで見たんだね。（confirm-accepted、命題確定）
```

### テスト台本
1. alternatives あり低確信 assert → confirm-ambiguity、
   義務 expects:'confirm'。
2. 肯定→本解釈が commonGround、否定→次点解釈が入る。
3. 高確信（≥0.65）／ack／verbosity=0／直近確認済みでは発火しない。
4. 答えが無関係でも義務が解放され、確認を繰り返さない。
5. needsRepair 文は従来通り repair（confirm と競合しない）。

### 工数・依存
工数 S。依存：ギャップ2の expects:'confirm' 検証があると
答え判定が表に乗る（無くても ActMapper 内で完結可能）。
ギャップ1の命題構造化があると確定命題が骨格付きで積める。

### リスク・非目標
- 確認過多で会話が止まるリスク：条件3・4と act 限定で抑える。
  発火率はギャップ6の指標で監視する。
- 非目標：alternatives の生成精度改善（skeleton.js 側の課題）、
  3候補以上の確認（次点1つまで）。

---

## ギャップ5：誘い・約束・申し出・一般依頼の第二部（層2）

### 目的
act 判定済み（invitation/promise/offer/request）の隣接ペア第二部を
Policy に足す。判定できているのにフォールバック行き、という
監査の「受け皿なし」を解消する。

### 設計

**状態変更（state.js）**
- `commitments: []` を追加。約束・申し出・誘いの受諾を記録：
  ```js
  { id, kind:'promise'|'offer'|'invitation', by:'user'|'pico',
    text, skeleton, dueTurn:null|n, status:'open'|'done'|'dropped',
    sinceTurn }
  ```
  applyTurn が act.type==='promise' 等で登録し、effects
  `commitment-added` を出す。履行・破棄は act
  `{type:'commitment-done', commitmentId}` で遷移（applyTurn のみ）。
- 自分の約束（ピコ発 promise）は ownActs 経由で同じ経路に入る
  （自己拘束の拡張：言った約束を覚えている）。

**Policy／Realizer（plan 追加）**
- `invitation`（誘い）：stats.energy と mood で受諾判定。
  energy ≥ 30 → 受諾「いいね、行こう！{entity}楽しみ」
  ＋commitment 登録。低ければ婉曲辞退
  「今日は充電が少なくて……また誘って？」
  （辞退にも理由と代替を付ける＝第二部の作法）。
- `promise`（相手の約束）：受容「約束だね。覚えておくよ」
  ＋commitment 登録。期限表現（明日/今度）が骨格修飾にあれば
  dueTurn に換算（明日＝次セッション、数値化は粗くてよい）。
- `offer`（申し出）：受諾＋感謝「ありがとう、お願いしてもいい？」
  ただし内容が能力外（物理行為）なら下記 capability で辞退。
- `request`（一般依頼）：capability 表で三分類する。
  ```js
  var CAPABILITY = [
    {match:/静か|黙って/, plan:'quiet'},        // 既存
    {match:/もっと話して|長く/, plan:'chatty'}, // 既存
    {match:/短く|簡潔/, plan:'brief'},          // 既存
    {match:/教えて|説明して/, plan:'explain'},  // facts/KNOWLEDGE 参照、無ければ learn-ask
    {match:/覚えて/, plan:'memorize'},          // 直前命題を facts 化して受容
    {match:/歌って|数えて|しりとり/, plan:'play'}, // 定型の遊び（最小実装）
  ];
  ```
  表に無い依頼は plan `request-decline`：
  「ごめん、それはまだできないんだ。{できること}ならできるよ」
  と代替提示（できない理由＋代替が第二部の作法）。
  フォールバック（robot.js）に落とす前に必ずここを通す。
- 約束の想起：greeting() と話題転換時に open な commitment が
  あれば1件だけ触れる（「そういえば、{text}って約束、どうなった？」）。
  相手が履行を報告したら commitment-done。
  ピコ自身の約束は dueTurn 到達で自ら履行を試みる
  （explain 型なら facts を話す。できなければ謝罪＋再約束）。

### シーケンス
```
U: 明日、写真見せてあげるね      （promise）
P: 約束だね。覚えておくよ。（commitment 登録）
   …次セッション…
P: ただいま。そういえば、写真見せてくれるって約束、どうなった？
U: あ、忘れてた。今度こそ
P: うん、楽しみにしてるね。（commitment 更新、責めない）
```

### テスト台本
1. invitation→受諾＋commitment／energy 低→辞退＋代替。
2. promise→登録→greeting で想起→履行報告で done。
3. offer→受諾＋感謝。能力外 offer→辞退＋代替。
4. request：capability 各行／表外→request-decline（fallback に行かない）。
5. ピコ発 promise が commitments に入り、期限で履行を試みる。

### 工数・依存
工数 M（play の中身を広げると L。最小実装に留める）。
依存：なし。約束想起はギャップ1の greeting 参照と合流する。

### リスク・非目標
- 約束を蒸し返して詰問になるリスク：想起はセッションに1回、
  責める言い回しをテンプレートから排除する。
- 非目標：日時の正確な管理（カレンダー連携なし）、
  物理行為の実行、遊びの拡充（しりとり等は別企画）。

---

## ギャップ6：会話品質指標（横断）

### 目的
指針が効いているかを数値で見る。理解側の測定
（コーパス、CORPUS_EVAL.md）はあるが、対話としての成立
（ペア完了・修復成功・共通基盤の積み上がり）を測る指標がない。

### 設計

**計測基盤（test/dialogue-metrics.js 新規、製品コードには入れない）**
- 台本会話集 `test/scenarios.js`：各シナリオは
  `{name, turns:[userText...], expect:[{planKind?, textIncludes?,
  stateCheck?}]}`。既存 integration 台本を移行＋各ギャップの
  テスト台本をここに集約する（台本テストが契約、規約6）。
- ランナーは TurnController を決定論的 random で回し、
  effects と plan を全ターン収集して指標を計算する：
  | 指標 | 定義 | 目標（初期） |
  |---|---|---|
  | 隣接ペア完了率 | discharge された義務 / 生成された義務 | ≥ 0.9 |
  | 修復成功率 | repair/confirm 義務が2ターン以内に discharge / 発生数 | ≥ 0.8 |
  | 質問繰り返し率 | 同一質問文の再生成 / 質問総数 | 0 |
  | 共通基盤成長 | セッションあたり commonGround 増加数 | > 0 |
  | フォールバック率 | plan.kind==='fallback' / 総ターン | 逓減を監視 |
  | 確認発火率 | confirm-ambiguity / 総ターン | ≤ 0.1 |
  | act 第二部カバー率 | invitation/promise/offer/request で fallback でない割合 | 1.0 |
- 出力は表形式で標準出力＋ `METRICS.md` に履歴追記
  （日付・commit・指標値）。閾値割れは終了コード非0
  （回帰検知。ただし目標値は初期値であり、実測で調整する）。
- 実会話ログへの適用（任意、Phase 後半）：NUCC/JDD の
  ユーザー側発話だけを流し、ピコ応答の plan 分布と
  フォールバック率を測る（コーパス本文はリポジトリ外、
  集計のみ記録。CORPUS_EVAL.md と同じ扱い）。

**製品側の最小変更**
- userTurn の戻り値に effects/plan が既に含まれるため、
  計測はテスト側だけで完結する。製品コード変更なし。
  ただし obligation 生成・discharge の effects が
  自分の発話分も含むかを確認し、不足すれば
  ownActs の applyTurn effects も戻り値に含める
  （controller.js:463-467 の戻り値を捨てている箇所）。

### シーケンス
```
$ node test/dialogue-metrics.js
シナリオ 24件 / ターン 118
隣接ペア完了率 0.94  修復成功率 0.85  質問繰り返し 0
共通基盤成長 +31     フォールバック率 0.12  確認発火率 0.04
→ METRICS.md に追記、閾値内なら exit 0
```

### テスト台本
指標自体の検証：意図的に義務を放置するシナリオで
完了率が下がること、質問繰り返しシナリオ
（旧 robot 経路の再現）で繰り返し率 > 0 になること。

### 工数・依存
工数 S〜M。依存：なし。むしろ他ギャップの前後比較の
物差しになるため、最初に入れる（Phase 0）。

### リスク・非目標
- 指標に最適化して会話が痩せるリスク（Goodhart）：
  指標は回帰検知用と明記し、台本の質（人間の目視）を
  合格条件に残す。
- 非目標：人間評価・満足度測定、LLM による自動採点。

---

## ギャップ7：感情・関係性の生成反映（横断）

### 目的
self（OCC/mood）・partner・relationship を台詞選択の入力にし、
stats との二重系統を整理する。感情が「表示だけ」から
「振る舞いを変える」ものになる。

### 設計

**二重系統の整理（state.js、規約1：所有者は1つ）**
- 正本を self/relationship に寄せ、stats は導出値にする：
  ```js
  deriveStats(state) → {
    mood:      round(50 + 50 * self.mood blended with affect.pleasure),
    affection: relationship.affection,
    energy:    state.energy（新規、ターンで減りセッションで回復）,
    curiosity: round(50 + 50 * self.goals.learn)  // 暫定
  }
  ```
  viewModel は deriveStats を使う。bumpStats の呼び出し
  （controller.js Realizer 内に散在）は appraisal 入力への
  置換に段階移行する：
  - praise/scold/thanks/apology：既存 appraisal を維持し、
    bumpStats を削除（appraise が mood を動かす）。
  - learned/recall 成功：`{desirability:+0.4}`（目標 learn 達成）。
  - repair 発生：`{desirability:-0.2}`、repair-accepted：
    `{desirability:+0.3}`。
  - empathize（相手の疲れ）：partner 観測のみ、自分は
    `{liking:+0.2}`（寄り添い）。
  移行期間は stats を保存形式に残し、deserialize 時に
  self.mood が未設定なら stats.mood から初期化する
  （既存ユーザーの育成状態を壊さない）。
- relationship.affection と stats.affection の二重更新を廃止し、
  affection は relationship のみが持つ。

**生成への反映（Policy/Realizer）**
- 文体パラメータ `styleOf(state)` を Realizer 入口で計算：
  ```js
  { warmth: relationship.affection/100,       // 呼びかけ・絵文字的表現の有無
    energy: deriveStats(state).energy,        // 返答長・followup 率
    moodLabel: self.emotion,                  // joy/distress/neutral…
    partnerCaution: partner.confidence > 0.5 && partner.valence < -0.3 }
  ```
- 反映規則（テンプレート選択の条件として実装）：
  - affection ≥ 60：名前呼び＋「〜だね」の共感形を優先。
    < 30：丁寧めの距離感（「〜です」混じりは現行の口調と
    衝突するため、呼びかけ頻度と自己開示量で差を付ける）。
  - moodLabel='joy'：praise 応答・greeting に喜び表現を追加。
    'distress'（叱られた直後）：followup 質問を控え、短く。
  - partnerCaution（相手が不機嫌そう、確信度付き）：
    followup を止め、empathize 系を優先。確信度 < 0.5 では
    発動しない（断定しない、規約4）。
  - energy < 30：verbosity を実効的に1段下げ、
    「少し充電したいなあ」を closing 候補にする。
  - familiarity ≥ 50：自己開示テンプレート
    （「ぼく、{好きな話題}の話が好きなんだ」）を chat に混ぜる。
- 顔（faceOf）は stats.mood ではなく self.emotion＋mood から導出。
- partner 観測の入力拡充：emotion act の骨格
  （形容詞フレームの valence 表を lexicon に追加：
  うれしい+0.8/悲しい-0.7/疲れた-0.4 等）から
  partnerAffect を生成する（現行は praise/scold/tired の固定値のみ）。

### シーケンス
```
U: すごいね！            → praise、appraise(joy)、mood 上昇
P: えへへ、ほめられた。うれしいなあ。今日は調子がいいや。
U: だめだよ              → scold、appraise(distress)
P: ごめんなさい……。気をつけるね。（followup なし、短い）
U: 今日は疲れた          → partner valence 負・confidence 上昇
P: おつかれさま。無理しないでね。（質問で追わない）
```

### テスト台本
1. praise 後 deriveStats.mood が上がり、joy 表現が台詞に含まれる。
2. scold 直後の返答に followup 質問が含まれない。
3. partnerCaution 条件で empathize 優先／confidence 低では発動しない。
4. 旧保存（stats のみ）deserialize→deriveStats が旧 mood 近傍。
5. affection 段階で呼びかけ頻度が変わる（決定論的 random で検証）。
6. 既存 integration 台本（ステータス変化の assert）を
   deriveStats 経由に更新して全通過。

### 工数・依存
工数 M。依存：ギャップ5の invitation 受諾判定が energy を使うため、
deriveStats の energy 定義は先に決める。ギャップ1・2とは独立。

### リスク・非目標
- 感情表現が大げさで不自然になるリスク：反映は
  「質問を控える」「短くする」等の抑制方向を主とし、
  増幅方向は joy の一言追加までに留める。
- 非目標：音声の韻律制御（awa-tts 側の課題）、
  相手感情の精密推定（語彙表ベースの粗い推定のまま）。

---

## 実装フェーズ（順序と理由）

| Phase | 内容 | 理由 |
|---|---|---|
| 0 | ギャップ6（指標基盤） | 他の全変更の前後比較の物差し。製品コード変更ほぼなしで即入る |
| 1 | ギャップ2（答え検証・未応答・期限）＋ギャップ4（曖昧さ確認） | 層3・4の核。expects:'confirm' の検証表を先に作ると、ギャップ1・3の確認義務がその上に乗る。4は S 工数で到達不能コードが活きる |
| 2 | ギャップ1（共通基盤を読む）＋ギャップ3（相手発修復・訂正） | 最大の伸びしろ。命題構造化（1）が訂正の superseded 機構（3）の土台になるため同フェーズ |
| 3 | ギャップ5（誘い・約束・申し出・依頼） | act 判定済みで独立性が高い。commitments は 1 の greeting 参照と合流 |
| 4 | ギャップ7（感情・関係性の生成反映） | 二重系統整理は既存テストの assert 更新を伴うため、会話の骨格が固まってから。energy 定義だけ Phase 3 前に先行決定 |

各フェーズの完了条件：当該ギャップのテスト台本が
test/scenarios.js に入り、dialogue-metrics の閾値を割り込まず、
既存5スイート（parser 57／skeleton 297／state 44／
robot 45ターン／integration 49）が全通過すること。

## 全体の非目標

- LLM 導入、形態素解析器導入、名詞の網羅（INTEGRATION.md の
  非目標を継承）。
- 複数義務の同時処理・挿入連鎖の多段化（pendingFor 最新1件、
  phaseReturn 1段のまま。必要性が指標で見えてから再検討）。
- 相手知識モデルの完全化、命題の真偽判定。
- 音声韻律・割り込み（barge-in）等の音声側課題。
