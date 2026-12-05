# AGENTS.md（SmileTabLabo/wiki）

公開サイトと内容（content/）のリポジトリ。UI 作業では以下の設計規則を厳守する。
正本は `docs/design-system.md`（デザインシステム）と `PRODUCT.md`。

## 設計規則（2026-11-29 UI/UX 全面再設計で確定）

- 基準は Wikimedia Codex / Vector 2022 / Minerva Neue。色・間隔・書体の値は
  `src/styles/tokens.css` のトークンだけを使い、px 値や色を各所へ直書きしない。
- テキストは Codex の 9 規範スタイル（`.stl-text-*`）のどれか 1 つに必ず一致させる。
- 見出し（H1/H2）は serif＋和文明朝、本文の行間は `--stl-line-height-body`（1.7）。
  ただしデスクトップ幅（1120px 以上）の H1/H2 は MediaWiki 一致で sans
  （2026-12-05 の Q3-1 決定。モバイルは serif のまま）。
  日本語に斜体は使わない（`em` は太字）。ただし最近の更新の要約だけは
  実物どおり斜体（2026-12-01 の Q3-10 決定）。
- 禁止: 何でもカード化、無意味な角丸・影・グラデーション、装飾目的の要素の追加、
  SaaS ランディング風の見た目、情報密度を下げる余白。UI 内に説明文・設計意図を書かない。
- 下線は本文内リンクだけ。ただし本文内リンクも実物に合わせて下線なし
  （hover のときだけ下線。2026-12-05 の Q3-3 決定）。
  フォーカス表示（`:focus-visible`）を消さない。
- アイコンは Codex icons（MIT、`public/icons/ICONS.md` に出典）だけを使う。
- 編集システムと共有する CSS（tokens/base/components/content）は本リポジトリが正本。
  変更したら `node scripts/copy-editor-css.mjs` で editor 側へコピーし、
  editor の `tests/ui-sync.test.ts` が一致を検証する。
- 本文幅は `--stl-content-max-width`（1040px）。ブレークポイントは 640 / 1120 / 1680。
- モバイル（Minerva 相当）では節を H2 単位で畳み、Infobox はリードの後に置く。
  ヘッダーのロゴ画像はモバイルでは出さず、ワードマークだけにする
  （2026-12-05 の Q3-4 決定。実物の撮影ではワードマークだけ）。
- カテゴリの下位一覧は CategoryTree の形（▸＋「(Nサブカテゴリ、Nページ)」の
  件数、箇条書きの点なし。2026-12-05 の Q3-7 決定）。

## その他

- GitHub Releases への添付は禁止。
- コミット作者はグローバル設定（users.noreply.github.com）を使う。実メールアドレスを書かない。
