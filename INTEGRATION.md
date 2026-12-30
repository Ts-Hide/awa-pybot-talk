# ピコ統合 — 必要なものの再集計（2026-12-30）

現在の部品を「会話AIピコ」として一本化するために必要な作業の棚卸し。
各項目はコード実測（grep・行番号・測定値）に基づく。推測は推測と書く。

## 0. 現状の配線（実測）

| 部品 | 実働している場所 | 状態 |
|---|---|---|
| parser.js（224行） | index.html:192 読込、robot.js:7,151 が使用 | **実働**。句読点・括弧・文分割のみ |
| robot.js（442行） | index.html:193,526-、`pico.reply(text)` | **実働の頭脳**。正規表現カスケード（reply内、約290行） |
| skeleton.js（868行）+ lexicon.js（394行） | skeleton-cards.html:289 のみ。index.html は読込すらしていない | **未統合**。カード表示専用 |
| state.js（401行） | どこからも読込されていない（grep: 参照は自身とtestのみ） | **未統合プロトタイプ**。冒頭コメントにも "Not yet wired into robot.js" |
| `skeleton.toStateAct()` | test/skeleton.test.js:133,138,256 のみ | 接続面はあるが**呼び手がいない** |
| awa-tts | index.html speakJa（331-） | 実働。ピコ返答を754B声で発話 |
| 音声認識 | index.html:603-、interimResults=true、連続モード | 実働（Chrome系のみ） |
| 永続化 | index.html:348 `pico-state-v1` に robot.serialize() | robot状態のみ。state/skeleton学習は保存されない |

つまり現状は「parser＋正規表現robot」が本体で、骨格層と状態機械は
単体検証済み（skeleton 297・state 44・parser 57・robot 45ターン、
全テスト通過を2026-12-30に再実行確認）だが**会話には一切使われていない**。
ハンバーグ会話の失敗（自分の質問への答えを受け取れず繰り返す）は
設計上は解消済みでも、実働ピコでは再発しうる。

状態モデルが**二重**にある点が統合の核心：
robot.js の `stats/facts/pending/lastTopic/verbosity`（robot.js:27-41）と、
state.js の `relationship/semantic/obligations/topicStack/procedural`
（state.js:30-64）が同じ概念を別々に持つ。どちらを正本にするか決めないと
統合は進まない。推奨は state.js を正本とし、robot.js は
「生成テンプレート集＋育成UI向け表示」へ痩せさせること。

工数表記：S=半日以内、M=1〜3日、L=それ以上（目安、単独作業）。
優先度：P0=MVP統合に必須、P1=品質、P2=成長・将来。

---

## 1. 配線・パイプライン

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| W1 | index.htmlへ lexicon/skeleton/state 読込 | index.html:192-193 は parser/robot のみ | script追加＋読込順（lexicon→parser→skeleton→state→robot） | S | P0 | — |
| W2 | ターン処理の一本化 `turn(text)` | robot.reply() が解析〜生成を全部やる（robot.js:149-421） | parser→skeleton.analyze→toStateAct→state.applyTurn→生成方針→表層、の単一入口。robot.reply は当面フォールバックとして残す | M | P0 | W1 |
| W3 | 自分の発話も状態へ入れる | robot は自分の質問を pending 1枠で保持（robot.js:37,118-124） | ピコ発話も toStateAct→applyTurn し義務（obligations）を生成。これが自己拘束の本体 | M | P0 | W2 |
| W4 | effects の消費 | state.applyTurn は effects を返すが呼び手なし（state.js:295-388） | obligation-discharged/unaddressed、learned、emotion を生成方針へ渡す配線 | S | P0 | W2 |
| W5 | 状態モデルの一本化と移行 | 二重モデル（上記）。robot.serialize は旧形式 | state正本化の対応表（stats→relationship/self、facts→semantic.facts、pending→obligations、verbosity→procedural）＋旧 `pico-state-v1` からの移行変換 | M | P0 | W2 |
| W6 | フォールバック判定 | なし | 骨格が needsRepair／低確信のとき旧robot経路へ落とすか修復質問にするかの分岐規則 | S | P0 | W2 |

## 2. 理解（骨格・act）

測定値（CORPUS_EVAL.md、改善後）：NUCC発話単位 needsRepair含む18.9%、
完全骨格53.2%、断片37.4%。JDD needsRepair 2.9%、act一致83/100。
骨格の意味的正誤（役割割り当て）は未評価。

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| U1 | act→対話行為の写像完成 | toStateAct は type=skel.act をそのまま渡す（skeleton.js:841）。state側は answer/repair 等を期待（state.js:310-327） | skeleton act集合（lexicon.js:14-、16種）に answer/repair がない。義務への答え判定（expects照合）と修復act生成を接続層で作る | M | P0 | W2 |
| U2 | ゼロ代名詞の指示解決 | zero:topic 等のプレースホルダ保持まで（skeleton.js:621-637）。解決は未実装 | topicStack＋拡散活性化から指示対象を埋める（STATE_MACHINE.md §9 の選好順序） | M | P1 | W3 |
| U3 | 話題判定の置換 | robot は8話題キーワード一致（robot.js:43-78,354-372） | 骨格エンティティ＋語グラフ活性化による話題推定へ。8話題テンプレートは生成側に残す | M | P1 | W2 |
| U4 | 名前・好み抽出の骨格化 | 正規表現5パターン＋引用処理（robot.js:199-250）。実バグ修正の蓄積あり | copula identity／like フレームから抽出。ただし現行の回帰テスト（名前変種）を全て通すことが条件 | M | P1 | W2 |
| U5 | 意味的正誤の評価 | needsRepairとact一致のみ。役割割り当て未評価（CORPUS_EVAL限界節） | 手作業標本に役割ラベルを追加し ARG 割り当て精度を測る | M | P1 | — |
| U6 | 残る理解ギャップ | 使役・連体修飾入れ子・並列は未対応（SKELETON.md §9）。teach 2.2%は真値より高い推定 | 頻度順に活用規則・節処理を追加。網羅は目指さない方針維持 | L | P2 | U5 |

## 3. 状態・記憶

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| M1 | state の永続化 | state.js に serialize/deserialize がない（grep 0件）。robot のみ保存 | JSON化＋バージョン＋上限（history200/episodic500は実装済み state.js:302,306。語グラフ・commonGround は無上限） | S | P0 | W5 |
| M2 | 学習の永続化 | learnFrom/registerFrame/learnWordClass はメモリ内変異のみ（skeleton.js:809-827）。再読込で消える | 教示フレーム・語クラスを state.semantic 側へ保存し起動時に再登録。toStateAct の副作用学習（skeleton.js:849）も明示化 | M | P0 | M1 |
| M3 | 共通基盤の受容判定 | present/accept はあるが accept 条件は「相手の発話なら全部」（state.js:347-352） | 相づち・復唱・訂正を区別。訂正時に ungrounded を差し替える | M | P1 | W4 |
| M4 | 定着・忘却の運用 | consolidate/importance/拡散活性化は単体テストのみ（test/state.test.js:101-127） | セッション開始時・定期に consolidate を呼ぶ運用と、想起順序への反映 | S | P1 | W2 |
| M5 | 長期記憶の上限と整理 | 語グラフ・facts・commonGround 無上限 | importance下位の剪定、facts重複・矛盾の扱い（robotは上書き申告あり robot.js:192-194、state側は無言上書き） | M | P2 | M1 |

## 4. 生成

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| G1 | 生成方針（行為選択）の実装 | STATE_MACHINE.md §10 に優先順位の設計のみ。コードなし | 義務応答＞修復＞受容＞共感＞深掘り＞学習ねだり、の選択器を新規実装。**統合の最大の新規部品** | L | P0 | W4,U1 |
| G2 | テンプレートの再編 | robot.js 内に台詞が散在（話題open/follow、共感、冗談等） | 行為×状態条件で引ける台詞表へ分離。既存台詞は資産として移す | M | P0 | G1 |
| G3 | 骨格→表層生成の会話利用 | skeleton.generate はカード往復表示のみ（skeleton-cards.html:293）。往復一致 NUCC97.4%/JDD94.9% | 復唱・確認・要約（「ハンバーグを自分で作るんだね」）に generate を使う。断片生成のactずれに注意 | M | P1 | G1 |
| G4 | 質問の生成と義務登録 | robot は follow 質問を pending に入れるだけ（robot.js:118-124）。同じ質問の繰り返し防止なし | 生成した質問を義務化し、果たされたら再質問しない。選択質問は options 付き | M | P0 | W3,G1 |
| G5 | 修復発話 | repairQuestion はカード表示用（skeleton-cards.html:265） | 低確信・未知語・役割曖昧（場所？道具？）を聞き返し、答えで骨格を補完して元の話題へ復帰 | M | P1 | U1 |
| G6 | 言い回しの多様化・反復回避 | pick() のランダム選択のみ（robot.js:20） | 直近使用台詞の回避、verbosity・成長段階・mood による文体変化 | S | P2 | G2 |

## 5. 感情・関係性

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| A1 | appraisal 入力の生成 | appraise() はあるが appraisal を作るコードがどこにもない（grep: state.js内のみ） | act・出来事→OCC変数（desirability等）への写像表 | M | P1 | W2 |
| A2 | 相手感情の推定入力 | observePartner() への partnerAffect も生成者なし（state.js:372） | 感情語彙・act（emotion/praise/scold）からの推定＋confidence。低confidenceでは断定しない | M | P1 | W2 |
| A3 | stats表示との接続 | UIは robot.stats 4バー＋顔（index.html:351-358、robot.js:106-117） | state.self/relationship から表示値を導出する写像。育成感（ほめ・叱りボタン含む）を壊さない | S | P0 | W5 |
| A4 | 成長段階の再定義 | turns数だけで4段階（robot.js:12-17,98-102） | 語彙数・教示数・関係性を含む成長条件へ。既存ユーザーの段階が下がらない移行 | S | P2 | W5 |

## 6. 音声・UI

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| V1 | 骨格カードの会話内表示 | カードは別ページ（skeleton-cards.html）。会話画面に骨格表示なし | 会話中に直近発話のカードを小さく出す任意表示（理解の可視化＝育成の手応え） | M | P2 | W1 |
| V2 | 発話の割り込み・停止 | 連続モードと停止ボタンはある（index.html:546-、686-）。再生中の割り込み（barge-in）なし | 再生停止と認識再開の競合整理。長文返答の分割発話 | M | P2 | — |
| V3 | 認識途中結果の活用 | interim はステータス表示のみ（index.html:613-619） | 途中結果で骨格を先行解析し相づちタイミングを早める（任意） | M | P2 | W2 |
| V4 | iPhone系の代替 | 音声認識不可でテキスト入力（index.html注記）。awa-ttsは動作 | 現状維持でよい。UIに明示済み | — | — | — |

## 7. 永続化・運用

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| P1 | 保存形式の版管理 | `pico-state-v1` 固定キー、移行なし（index.html:348） | v2キー＋v1移行＋壊れた保存への防御（robot側は try/catch 済み robot.js:91-96） | S | P0 | W5,M1 |
| P2 | エクスポート／リセット | リセットのみ。書き出しなし | 記憶の書き出し・読み込み（機種変更・共有用）。個人情報含む旨の明示 | S | P2 | M1 |
| P3 | サイズ監視 | localStorage 上限への配慮なし | 保存失敗時の剪定（M5と連動） | S | P1 | M5 |

## 8. 評価

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| E1 | 会話台本テストの拡充 | robot 45ターン台本（test/robot.test.js）。骨格・状態は単体のみ | 統合経路の台本（ハンバーグ会話、教示→想起、修復→復帰、選択質問への答え）を追加し、旧台本も通し続ける | M | P0 | W2 |
| E2 | 会話品質指標 | STATE_MACHINE.md §12 に計画のみ（隣接ペア完了率等） | 台本から自動集計する評価スクリプト | M | P1 | E1 |
| E3 | コーパス回帰 | CORPUS_EVAL の数値は手作業集計 | 測定スクリプトをリポジトリに置き（コーパス本文は置かない）、変更ごとに再測定可能に | S | P1 | — |
| E4 | 実会話ログの還流 | なし | 壊れた入力を台本へ追加する運用（名前認識・ハンバーグの前例を手順化） | S | P1 | E1 |

## 9. 安全・プライバシー

| # | 項目 | 現状（根拠） | 不足 | 工数 | 優先 | 依存 |
|---|---|---|---|---|---|---|
| S1 | 外部送信の明示 | 音声認識はChromeでGoogle処理、PyBotモードは翻訳外部送信。注記はある（index.html冒頭） | ピコモード自体は端末内完結であることの明示を維持。統合で新たな外部送信を増やさない | S | P0 | W2 |
| S2 | 記憶内容の可視化・削除 | 「何を覚えてる？」で facts 一覧（robot.js:289-295）。個別削除なし | 覚えたことの一覧UIと個別削除（名前・好み・教示）。誤学習の訂正手段 | M | P1 | M1 |
| S3 | 有害・不適切入力への応答 | 叱り語彙への反応のみ。安全側の応答方針なし | 暴言・個人情報要求・医療等の相談への定型応答と話題転換。育成キャラとしての境界 | M | P1 | G2 |
| S4 | 教示の汚染対策 | 教示は無条件に facts へ（robot.js:185-196）。誤った定義も覚える | 矛盾・上書き時の確認、出典（誰に教わったか）の保持 | S | P2 | M3 |

---

## 段階計画

### Phase 1 — MVP統合（P0のみ）【実装済み 2026-12-30】
controller.js（TurnController/ActMapper/Policy）を新設し、index.htmlの
ピコモードを parser→骨格→DialogueState→Policy→Realizer に配線。
自分の発話も状態へ戻す自己拘束、状態一本化（pico-state-v2、v1移行）、
教示の永続化、統合台本 test/integration.test.js（49アサーション）。
ほめ・叱りボタンは廃止し、自然言語のactカードで駆動する（ユーザー決定）。
robot.jsはフォールバック＋台詞資産として存続。
W1→W2→W3/W4→U1→G1/G2/G4→W5/M1/M2/P1→A3→E1、並行してS1確認。
完了条件：ハンバーグ会話が実働ピコで正しく進む（自分の選択質問への
答えを受け取り、同じ質問を繰り返さない）。旧45ターン台本＋新規統合
台本が全通過。旧保存データが移行され、名前・教示・ステータスが残る。
この段階では robot の正規表現経路をフォールバックとして残し、
骨格経路が失敗したら旧経路で答える（W6）。

### Phase 2 — 品質（P1）
U2/U3/U4（理解の骨格化）、M3/M4、G3/G5、A1/A2、E2/E3/E4、S2/S3、P3。
完了条件：話題判定と名前・好み抽出が骨格経由になり、正規表現は
フォールバック専用。修復連鎖（聞き返し→答え→復帰）が台本で検証済み。
会話品質指標（隣接ペア完了率・修復成功率）が数値で出る。

### Phase 3 — 成長（P2）
U6、M5、G6、A4、V1/V2/V3、P2、S4。
語彙・フレームの教示学習が永続し、使えば使うほど理解範囲が広がる
状態を、コーパス再測定と実会話台本で確認する。

## 明示的な非目標

- **LLM・外部APIの導入**：IF文・規則ベースで育てるのが本企画の核。
  翻訳・PyBotモードの外部送信をピコ本体へ持ち込まない。
- **名詞・述語の網羅**：辞書方針（SKELETON.md §10）どおり、
  開いた集合は教示で育てる。コーパスカバレッジ100%は目指さない。
- **形態素解析器の導入**：当面なし。表層判定＋確信度＋聞き返しで緩和。
  導入する場合は別途判断（サイズ・ライセンス・iPhone動作）。
- **実会話の完全理解**：NUCC完全骨格53.2%が現実。断片・相づちを
  正常な会話単位として受ける設計を維持し、理解できないことを
  正直に言って教えてもらう振る舞いを正とする。
- **マルチユーザー・クラウド同期**：localStorage単一プロフィールのまま。
- **PyBot／エムゼットくんモードの統合**：別モードとして維持し、
  ピコの状態・記憶と混ぜない。
