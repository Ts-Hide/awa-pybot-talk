# 小さな判定機アンサンブル（JUDGES）

自然言語→カードの汎用性は、純粋なプログラム（規則）だけでは難しい。
言い回しは無限にあり、規則は「〜と申します」「〜いたしましょうか」
のような丁寧・古風形で破れる（咲琴ラリーで実測）。
かといって会話全体をLLMに渡すと、共通基盤・義務・自己拘束という
明示的状態機械の強み（見える・消せる・直せる記憶）が失われる。

そこで中間案：**判定だけを小さな判定機に分け、投票でカードを決める。**
状態管理と応答選択は従来どおり明示的状態機械（foundation.js）が担う。

## 判定機の列挙

各判定機は小さく交換可能。共通IF：
`judge(text, ctx) -> {judge, label, confidence, alternatives, detail}`

| 判定機 | 判定対象 | 実装 |
|---|---|---|
| RuleActJudge | 発話行為 act | 既存 skeleton.js |
| EmbeddingActJudge | 発話行為 act | 小モデル埋め込み＋プロトタイプ例文の最近傍 |
| PredicateJudge | 述語フレーム／未知か | skeleton.js |
| SlotJudge | スロット充填・曖昧さ | skeleton.js の roles/alternatives |
| AnswerJudge | 義務への答えか | foundation.validateAnswer |
| RuleTopicJudge / EmbeddingTopicJudge | 話題・実体 | 実体抽出／埋め込み |
| RepairJudge | 聞き返しが要るか | 低確信・未知検出 |

## アンサンブル

- act判定機（Rule/Embedding）の重み付き投票でカードのactを決める。
- 判定機が不一致なら隠さず表示し、marginが小さい場合は
  「曖昧→修復候補」カードにする。不一致自体が情報である。
- 投票で規則actが覆れば、カードに修正前actを併記する。

## 小モデル（LLMの置き場所）

- ブラウザ内 Transformers.js ＋
  `Xenova/paraphrase-multilingual-MiniLM-L12-v2`（量子化、約120MB）。
  ボタン押下時のみ遅延読込。推論は端末内、入力文は外部送信しない。
  モデルファイルのダウンロードのみが外部通信。
- これは生成LLMではなく埋め込み判定機。プロトタイプ例文は
  actごとに2〜4文で足り、新しい言い回しは例文追加で教えられる。
- 将来、生成系の小LLMを足すなら置き場所は同じ判定機IFの内側
  （例：言い直し生成、スロット補完）で、状態機械の外には出さない。

## 実測

- act判定サンプル26文（judges.js `ACT_SAMPLES`）：
  規則のみ **22/26（85%）**。誤りは「咲琴と申します→assert」
  「もう一度言って→fragment」「今度お茶でもどうですか→question」
  「明日写真を見せてあげるね→assert」。
- 埋め込み併用の精度は、開発VMからCDNへ到達できず**未検証**。
  ページの「act判定を評価」ボタンで、モデル読込後にその場で比較できる。
- 埋め込み判定機のIFと投票・不一致表示は、モック埋め込みの
  ユニットテスト（test/judges.test.js）で検証済み。

## 限界

- ~~アンサンブルのカードは表示と評価用~~ → 2026-12-30 配線済み：
  投票カードを `foundation.userTurn(text,{injected})` へ注入し、
  応答は投票結果で決まる（内部再解析なし）。義務優先順位は
  foundation の `pendingObligation`（最後に開いた義務）が正本で
  AnswerJudge も同じ義務を見る。RepairJudge 発火時は義務を
  mismatch に数えず聞き返し（repair-clarify）へ回し、判定機の
  不一致で margin が小さい場合は act 確認（judge-clarify）。
  act 投票者が1人のとき margin は null（全員一致に見せない）。
  咲琴25ターン再実行：返答差分はターン4〜6の3件
  （`sakikoto_judges_rally_v2.txt`、`test/sakikoto-judges-rally.js`）。
- 義務優先の解釈（2026-12-30）：義務発生中、相手はその義務に
  答えてくれているかもしれない。その前提で、独立解析の前に
  義務への答えとしての解析を試みる
  （`foundation.interpretObligationAnswer`）。名前義務中の
  「咲琴と申します」は 咲琴＋と申します と分解して名前と推測し、
  話題義務中の「源氏物語の話をいたしましょうか」は
  源氏物語＋の話をいたしましょうか と分解して、話題「源氏物語」
  への答えとして読む（一般規則化ではなく、義務優先解釈が本筋）。
  choice/yesno/confirm/definition/free も同様にキーワード・
  丁寧な言い回しを答えとして読む。社交行為（ほめ・感謝など）
  だけでは義務は解消しない。強い義務解釈は判定機の不一致・
  修復信号より先に立つ。咲琴25ターン再実行（v3）：返答差分は
  ターン1・2・3・11の4件（`sakikoto_judges_rally_v3.txt`）。
- 埋め込みは意味の近さであって文法構造ではない。スロットの
  正しさ（ARGの入れ替わり）は判定できない。
- プロトタイプ例文の選び方で判定が寄る。例文は教師であり、
  偏りはそのまま判定の偏りになる。
- モデル約120MBはスマホには重い。規則のみでも会話は成立する
  設計を維持する（モデルは任意の強化）。

## ファイル

- `judges.html` / `judges.js`：プロトタイプページと判定機群
- `test/judges.test.js`：テスト＋評価ハーネス
