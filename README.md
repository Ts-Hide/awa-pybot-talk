# ピコ育成 / AWA-PYBOT TALK

小さなロボット「ピコ」を、話しかけて・教えて・ほめて叱って育てるページ。
声は754バイトのawa-tts、頭脳はIF文だけ（LLMなし・外部APIなし）。
PyBot（IF文約64万行）を翻訳サンドイッチで使うモードも同居しています。

ピコの設計は [DESIGN.md](DESIGN.md) を参照。

**Live:** https://ts-hide.github.io/awa-pybot-talk/

## 仕組み

```
マイク/テキスト（日本語）
  → 自動翻訳 JA→EN（Chrome端末内翻訳 → Google翻訳無料EP → MyMemory）
  → PyBot（if-else・正規表現・表引きだけ約64万行のPython、Pyodideで実行）
  → 自動翻訳 EN→JA
  → awa-tts（754バイト音声モデル＋5,619バイト漢字G2P、WASM）で発話
```

モードは4つ:

- **ピコ育成**（既定）: 育つロボット。名前・好き嫌い・教えてもらったことを覚え、
  ほめ・叱りでステータスと振る舞いが変わり、会話回数で成長する。
  記憶はlocalStorageに保存。ダウンロードなしですぐ話せる
- **エムゼットくん**: 日本語ルールベース＋754Bの声。ダウンロードなしですぐ話せる
- **PyBot 日本語**: 上記の翻訳サンドイッチ
- **PyBot English**: 英語直接、ブラウザの英語音声

PyBotは読み込みボタンを押したときだけ Pyodide（約14MB）＋ PyBot本体（約13MB）を
CDNからダウンロードします。このリポジトリには同梱していません。

## 対応環境

- PC Chrome / Android Chrome: 音声認識・翻訳・PyBot・awa-tts すべて可
- iPhone Chrome / Safari: 音声認識は使えないためテキスト入力。翻訳とPyBotは動作見込み
  （PyBot読込は約27MB＋メモリ使用量に注意）

## クレジット・ライセンス

- 声: [awa-tts](https://github.com/sizumita/awa-tts) by sizumita（Apache-2.0）。
  WASMエンジンとモデルを `licenses/awa-tts-LICENSE` とともに同梱
- 頭脳: [PyBot](https://github.com/huggingface/pybot) by Hugging Face（Apache-2.0）。
  PyPI の pybot-hf wheel を実行時に取得
- Python: [Pyodide](https://pyodide.org)（MPL-2.0）をCDNから取得

このリポジトリ自体のコード（index.html 等）は MIT License です。
