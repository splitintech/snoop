# garageband-mcp

[English](README.md)

![Claude Code がカフェ風の曲を作り、GarageBand で開いてミックスし、再生する様子](docs/demo.ja.gif)

<sub>実際の操作を収録したものです。ターミナルは実行ログから描き直し、待ち時間は省いています。GIF に音はありません。</sub>

AI エージェントが曲を作って GarageBand で開き、ミックス・保存・書き出しをしたり、Mac に入っている Apple Loops を検索したりするための MCP サーバです。

非公式のプロジェクトで、Apple とは無関係です。

## 動作要件

- macOS と GarageBand（一度起動して、初回のダイアログを閉じておく）
- Node.js 22.13 以降
- トラックや音色の編集には Apple のコマンドラインツール（`xcode-select --install`）。初回の実行時に小さな Swift ヘルパーをビルドする
- GarageBand の表示が **英語か日本語**（画面の部品を名前で探すため）

確認したのは macOS 15.6.1 の GarageBand 10.4.15 だけです。他の環境での結果を歓迎します。

## セットアップ

```sh
claude mcp add --transport stdio --scope user garageband -- npx -y garageband-mcp
```

ソースから入れる場合:

```sh
git clone https://github.com/yuta-ron/garageband-mcp.git
cd garageband-mcp
npm install   # ビルドも実行される
claude mcp add --transport stdio --scope user garageband -- node "$PWD/dist/src/index.js"
```

他の MCP クライアントでも `npx -y garageband-mcp` を stdio で起動できる想定です（Claude Code 以外は未確認）。

### 権限

「システム設定 > プライバシーとセキュリティ」で、サーバを動かすアプリ（通常はターミナル）を許可します。

- **アクセシビリティ**: 再生、ミックス、編集、保存、書き出し
- **オートメーション**（System Events と GarageBand）: 初回に確認される

### 作業中のキーボードとマウス

再生、ミックス、テンポ、音色、トラックの追加と削除、録音は、GarageBand が背面のまま、キー入力やマウス操作を送らずに行います。その間も他のアプリで作業できます。ただし次の点に注意してください。

- 操作中に GarageBand のウィンドウ自体を触ると、失敗したり結果が変わったりする
- ノート付きの `add_track` の実行中は、MIDI キーボードの演奏も一緒に録音される
- 保存と書き出し（`save_project`、`close_project`、`export_song`）は GarageBand が前面に出てキー入力を使う。終わるまで操作を控える

## ツール

| ツール | 内容 | GarageBand |
|---|---|---|
| `create_bgm` | コード進行とドラムパターンから 4/4 の伴奏を MIDI にする | 不要 |
| `create_midi` | ノート指定で MIDI ファイルを作る | 不要 |
| `open_in_garageband` | MIDI を新規プロジェクトとして開く。別のプロジェクトが開いていると実行しない | 必要 |
| `garageband_status` | 起動状態と開いているプロジェクトを返す | 不要 |
| `play` / `stop` | 最初から再生 / 停止 | 必要 |
| `set_mix` | トラックの音量と左右の位置 | 必要 |
| `set_song` | テンポとマスター音量 | 必要 |
| `list_sounds` / `set_sound` | ライブラリの音色を一覧し、トラックに適用する | 必要 |
| `add_track` | ソフトウェア音源トラックを追加する。音色とノートも指定できる | 必要 |
| `delete_track` | トラックを削除する（取り違え防止に名前の指定が必要） | 必要 |
| `save_project` | `~/Music/GarageBand/` に保存（初回は名前が必要） | 必要 |
| `close_project` | 保存して閉じる。一度も保存していないものは閉じない | 必要 |
| `export_song` | wav / m4a / mp3 / aiff に書き出す | 必要 |
| `list_loop_categories` / `search_loops` | Apple Loops と効果音の検索 | 不要 |
| `export_loops` | ループを 48kHz WAV と `assets.json` で書き出す | 不要 |

MIDI と音声は `~/Music/garageband-mcp/` に保存します（`GARAGEBAND_MCP_DIR` で変更可）。ループのデータベースの場所は `GARAGEBAND_LOOP_DB` で指定できます。

GarageBand はウィンドウもプロジェクトも 1 つです。操作するツールは排他制御をしているので、2 つ目のエージェントにはエラーが返ります。ループの検索と書き出しはいつでも実行できます。

## 開いている曲を言葉で編集する

曲を開いたまま、次のように頼めます。

- 「テンポを 96 にして、ベースを少し大きく」
- 「このトラックをキラキラした音にして」「もっと柔らかい音に」
- 「鉄琴でメロディのトラックを足して」「ドラムのトラックを消して」

音の印象は、エージェントがライブラリの音色名から合いそうなものを選びます。サーバは音を聴けないので、再生して確かめてください。

`add_track` のノートは、仮想 MIDI キーボードから曲の先頭に向けて実時間で録音します。曲の長さと同じだけ時間がかかり（上限 180 秒）、位置は数十ミリ秒ずれることがあります。既存トラックのノートは書き換えられないので、削除して追加し直します。

## Apple Loops のライセンス

Apple Loops は自分の音楽・映像・音声作品の中で使う分にはロイヤリティフリーです。ループ単体の配布と、サンプル・効果音・BGM 素材としての再パッケージは禁止です（[Apple サポート](https://support.apple.com/en-us/102034)）。書き出した素材はリポジトリにコミットしないでください。本プロジェクトの MIT ライセンスはコードだけが対象で、Apple のコンテンツには及びません。

## GarageBand の挙動についてのメモ

- AppleScript の辞書は標準コマンドだけなので、再生・保存・書き出しはアクセシビリティ経由で操作する
- `.mid` を開くとトラック、テンポ、GM 楽器が反映されるが、音量（CC7）と左右の位置（CC10）は無視される
- ベースは取り込み後に「+12 semitones」と表示されるが、音の高さは指定どおり
- 名前を付けていないプロジェクトは未変更と報告されるのに、閉じると中身が削除される。このサーバは保存済みとして扱わない

## 開発

```sh
npm test   # 単体テスト。GarageBand は不要
```

## ライセンス

[MIT](LICENSE)
