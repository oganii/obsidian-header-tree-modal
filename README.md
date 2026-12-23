# Header Tree Modal

Obsidian plugin that shows the headings of the current note as a folder-style tree in a modal.
現在のノートのヘッダー構成をフォルダツリー形式でモーダル表示するプラグインです。

![Header Tree Modal demo](docs/images/demo.gif)

## 機能

- ヘッダーをツリー表示(初期状態は最上位のヘッダーのみ)
- 文字列入力で絞り込み(スペース区切りの AND 検索、一致部分をハイライト)
- 選択したヘッダーのセクションをプレビュー表示(ON/OFF 切替可)
- Enter / クリックでモーダルを閉じ、そのヘッダーへジャンプ(編集モード・閲覧モード両対応)
- モーダル全体の幅、プレビュー幅をドラッグで調整(設定は保存されます)

## キー操作

| キー | 動作 |
| --- | --- |
| ↑ / ↓ | 選択移動 |
| → | 選択ヘッダーの1階層下を表示(展開済みなら最初の子へ移動) |
| ← | 折りたたみ(折りたたみ済みなら親へ移動) |
| End | 全展開 |
| Home | 全閉じ |
| Enter | ジャンプ |
| Ctrl + , | プレビューの ON/OFF |

絞り込み文字列の入力中は、← / → / Home / End は入力欄のカーソル移動に使われます。

## 使い方

コマンドパレットから「ヘッダーツリーを開く」(`Header Tree Modal: ヘッダーツリーを開く`)を実行します。ホットキーは設定 → ホットキーで割り当ててください。

## インストール(手動)

1. [Releases](https://github.com/oganii/obsidian-header-tree-modal/releases) から `main.js`、`manifest.json`、`styles.css` をダウンロードします。
2. Vault の `.obsidian/plugins/header-tree-modal/` に置きます。
3. 設定 → コミュニティプラグインで有効にします。

## 設定

設定 → Header Tree Modal でモーダルの横幅を指定できます(モーダル端のドラッグでも変更可)。

## ライセンス

MIT