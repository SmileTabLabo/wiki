# SmileTabLabo Wiki デザインシステム

UI/UX 全面再設計の正本。根拠は Wikimedia Codex（実トークンを一次確認済み）、Vector 2022、Minerva Neue、および監査文書 `~/workspace/ui-redesign/AUDIT-UIUX.md` §2。
トークンは Codex のパッケージを読み込まず、名前と値を自前 CSS に定義する（ライセンス方針は EDITOR_SPEC 12章。アイコンは MIT のため利用可）。

## 1. トークン（検証済み）

Codex 実値（`codex-tokens` の tokens.css で確認、2026-11-29）。監査案の推測値と異なるものは実値に差し替えた:
progressive--hover #3056a9 / --active #233566、destructive・error #bf3c2c、success #177860、warning #886425、progressive-subtle 背景 #e8eeff。

### 色
- 文字: `--color-base` #202122 / `--color-emphasized` #101418 / `--color-subtle` #54595d / `--color-placeholder` #72777d / `--color-disabled` #a2a9b1 / `--color-inverted` #fff
- リンク・主要操作: `--color-progressive` #36c / `--hover` #3056a9 / `--active` #233566、訪問済み `--color-visited` #6a60b0、赤リンク `--color-destructive` #bf3c2c 系
- 状態: error #bf3c2c、warning #886425、success #177860、notice #404244
- 背景: base #fff / neutral #eaecf0 / neutral-subtle #f8f9fa / interactive #eaecf0（hover #dadde3、active #c8ccd1）/ interactive-subtle #f8f9fa / progressive-subtle #e8eeff / destructive-subtle #ffe9e5 / error-subtle・warning-subtle・success-subtle は Codex の subtle 系を使う
- 罫線: `--border-color-base` #a2a9b1 / `--border-color-subtle` #c8ccd1 / `--border-color-muted` #dadde3 / `--border-color-interactive` #72777d
- 差分: `--color-content-added` #006400 / `--color-content-removed` #8b0000（背景は各 subtle）

### 間隔（Codex spacing）
0 / 1px(-6) / 2px(-12) / 4px(-25) / 5px(-30、入力欄の縦 padding 専用) / 6px(-35) / 8px(-50) / 10px(-65) / 12px(-75) / 16px(-100) / 20px(-125) / 24px(-150) / 32px(-200) / 40px(-250) / 48px(-300) / 64px(-400)。px 直書き禁止、このスケール以外使わない。

### 形・影・大きさ
- 角丸: `--border-radius-base` 2px / sharp 0 / pill は Chip のみ
- 影: 原則なし。フォーカスの inset リングと浮動要素（ドロップダウン等）の outset のみ Codex の box-shadow トークンを使う。グラデーション禁止
- 操作対象: `--min-size-interactive-pointer` 32px / `--min-size-interactive-touch` 44px（pointer: coarse で切替）
- ブレークポイント: tablet 640px / desktop 1120px / desktop-wide 1680px（CSS 変数は media query で使えないため直書き＋トークン名コメント）
- フォーカス: `:focus-visible` に inset 0 0 0 1px + border-color を progressive--focus #36c。リンクは outline 2px

### 独自トークン
日本語向け調整など Codex に無い値は `--stl-*` 接頭辞で分ける（行間など。下記タイポグラフィ参照）。

## 2. タイポグラフィ

フォント（Web フォントなし）:
- sans: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", Meiryo, sans-serif`
- serif（記事 H1/H2 のみ）: `"Linux Libertine", Georgia, Times, "Hiragino Mincho ProN", "Noto Serif JP", "Yu Mincho", serif`
- mono: `Menlo, Consolas, "Liberation Mono", "Courier New", monospace`
- 日本語に斜体を使わない（`em` は太字で表現）

9つの正準スタイル（1つのテキストに1スタイルを丸ごと当てる。要素ではなくクラスで定義し、記事内は要素セレクタで同じ値を当てる）:

| スタイル | 書体 | サイズ/行間/太さ | 主な割り当て |
|---|---|---|---|
| Heading 1 | serif | 28px / 38px / normal、下罫1px | 記事タイトル、特殊ページのタイトル |
| Heading 2 | serif | 24px / 34px / normal、下罫1px | 記事の節見出し |
| Heading 3 | sans | 20px / 30px / bold | 記事 h3、編集画面の画面タイトル |
| Heading 4 | sans | 18px / 28px / bold | 記事 h4、Infobox 見出し、項目グループ名、ダイアログ見出し |
| Body | sans | 16px / 行間は Q3 で決定 / normal | 本文、入力値、Message 本文 |
| Small | sans | 14px / 22px | メニュー、タブ、表、メタ情報、補助文、エラー文 |
| Figure caption | sans | 14px / 22px、subtle 色 | figcaption、表 caption |
| Block quote | serif | 16px / 26px | blockquote |
| Cite | sans | 14px / 22px | 脚注・出典リスト、検索結果の付随情報 |

コードは mono 14px（9スタイルの外）。部品内の文字は Codex の部品仕様に従う（ボタンのラベルは 16px bold 等）。

## 3. 共通コンポーネント

監査 §2-4 の表を正とする。要点のみ再掲:
- Button（default/progressive/destructive × normal/primary/quiet、高さ最小32px・タッチ44px、角丸2px、処理中は aria-busy＋ラベル変更）
- Field（ラベル Small bold、必須は「（必須）」と文字で、補助文とエラーは aria-describedby 連携）
- TextInput/TextArea、SearchInput（ヘッダーと検索ページで同一部品）、TypeaheadSearch（APG Combobox、候補最大8件、末尾に全文検索導線）
- Lookup（関連ピッカー）、ChipInput（文字列配列）
- Tabs（APG、quiet 下線式。記事上部の「ページ/編集/履歴」はタブではなく nav リンクで見た目だけ揃える）
- MDライブエディタ（本文編集。**ブロックエディタは廃止**し、ソース/プレビューの切替も持たない。2026-11-29 ユーザー決定）: Typora/Obsidian 方式のインライン描画。Markdown を打ちながら公開サイトのタイポグラフィでその場に描画される。`#` と打てばカーソル行が即 Heading の大きさになる。記法記号は編集中の行でのみ subtle 色で控えめに表示。本文文字は sans/serif の各スタイルで描き、等幅はコードブロック内のみ。項目（インフォボックス）と合成した全体確認はプレビュータブの役割
- Message（notice/warning/error/success、アイコン＋subtle 背景＋1px 枠。**左端アクセント帯は使わない**）
- Dialog（ネイティブ dialog、用途は確認・要約入力・改名・削除に限定）
- Accordion（details/summary）、Disclosure 見出し（モバイル節開閉）
- DataTable（編集側一覧・履歴）、wikitable/Infobox（公開側。プレビューと共用する content.css に置く）
- InfoChip（LLM・検証・状態バッジ。色だけでなく文字で示す）、ProgressBar（数値と「n / N」併記）、Pagination、Diff（3か所共用、640px 未満は統合表示）

配置: 正本は `wiki/src/styles/` の tokens.css / base.css / components.css / layout.css / content.css。編集側へはビルド時にコピーし、一致をテストで検査する。

## 4. レイアウト

公開側は単一 HTML を CSS で3段階に出し分ける:
- デスクトップ（1120px〜、Vector 2022）: ヘッダー（メニュー＋ロゴ、中央に検索、右にログイン導線）、左カラムにメインメニュー＋sticky 目次、本文カラム最大 1040px（Q4）。右カラムは廃止し「ツール」はタブ列右端の MenuButton へ
- タブレット（640〜1119px）: 左カラムなし（メニューはドロワー）、目次はタイトル横ボタンから、Infobox は右フロート維持
- スマホ（640px 未満、Minerva）: 圧縮ヘッダー、タイトル下に操作列、**リードは常時表示し Infobox はリードの後**（監査案は SPEC 記述により「前」としていたが、現行実装へのユーザー指摘と本文中心の方針により「後」に改める。Q として確認する）、節は Disclosure（初期閉、アンカー節は開）、開閉アニメーションなし

余白リズム: p は上下 8px、h2 上 24px/下 4px、h3 上 16px/下 4px、リスト字下げ 32px、部品間 8px または 12px、節間 24px、ページ外周 16px（スマホ 12px）。

編集側: 最大幅 1040px、上部 sticky ツールバー（影なし、下罫1px）、640px 未満は副次操作を「その他」へ集約しフォーム1カラム。

## 5. 判断事項（Q1〜Q9、推奨案）

監査 §4 の Q への推奨。モックは推奨案で描いてある。

- Q1 保存ボタン列: **下部固定バーに統一**（承認済みモックの配置。スマホでも同位置）
- Q2 見出し書体: **H1/H2 は serif＋和文明朝、他は sans**（Vector 2022 / ja.wikipedia に一致）
- Q3 本文行間: **1.7（--stl-line-height-body）**。Codex の content は 1.625 だが、日本語の長文可読性を優先する調整として独自トークンで持つ
- Q4 本文最大幅: **1040px を維持**（SPEC 値。Infobox 横で和文約40字、下で約64字）
- Q5 メインメニューの開閉状態の localStorage 保存: **保存しない**（節の開閉を保存しない SPEC の方針と揃える）
- Q6 固定リンク: **版固定の GitHub URL へ直す**（実在の版を指すため）
- Q7 履歴差分 API の追加: **追加する**（差分表示は必須機能。版内容の取得 API が要る）
- Q8 フッターライセンス表示: **置かない**（足し算禁止。指示があれば追加）
- Q9 本文リンクの下線: **本文内リンクのみ下線あり**（WCAG 1.4.1 の色だけに頼らない要件を満たす。UI 部分のリンクは下線なし）
- Q10（追加）モバイルの Infobox 位置: **リードの後**（§4 のとおり）

## 6. 実装記録（2026-11-29 本番実装）

- 公開側: styles を tokens/base/components/layout/content へ分割し、本書のトークンと
  9 規範スタイル（`.stl-text-*`）を実装。記事・検索・カテゴリ・最近の更新・トップを
  Codex 部品で再構成（コミット 8b4a25e / 9b4a4e7）。
- 編集側: 共有 CSS 4 ファイルを `scripts/copy-editor-css.mjs` で editor へコピーし、
  部品ライブラリ `admin/src/ui/` を新設。本文編集はブロックエディタを廃止し、
  MD ライブエディタ（CodeMirror 6）へ移行（ユーザー決定 2026-11-29）。
- サイトアイコンはユーザーが指定した画像（`public/logo.png` / `favicon.png`）。
- 検証: 公開側 vitest 170 件、編集側 vitest 366 件が全合格。axe-core（WCAG 2.2 AA）は
  公開 6 画面 × 2 幅で違反 0。編集画面 9 画面 × 3 幅で横はみ出し 0・コンソールエラー 0。
  impeccable detect は両コードベースで指摘 0。
- 2026-11-30 追記（ユーザー決定）: 本文編集は WYSIWYG とソース編集の 2 モードへ変更。
  WYSIWYG は Milkdown（ProseMirror）で、見たまま編集・/ メニュー・ブロックの
  ドラッグ移動・画像の貼り付け/ドロップ/ボタンからのアップロード・表のボタン操作
  （行列の追加削除・寄せ）を持つ。専用記法（directive・脚注・[[内部リンク]]・
  {{状態}}・<llm>）は原文保持ノードで往復変換しても壊れない。ソース編集は従来の
  MD ライブエディタ。WYSIWYG 内のタイポグラフィは公開側 content.css をそのまま使う。
