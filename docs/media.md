# メディア（画像・ファイル）の扱い

## 原則

- 本文からは論理パス `/m/<sha256>.<拡張子>` でだけ参照する。
- 実体はコンテンツリポジトリには置かない。内容アドレスで管理し、
  差し替えは新しいハッシュの追加として行う（上書きしない）。

## 置き場の振り分け

| サイズ | 置き場 | 配信 |
|---|---|---|
| 20MB 以下 | メディアリポジトリ `SmileTabLabo/wiki-media-<sha256先頭1桁>` | jsDelivr（初出コミット固定） |
| 20MB 超 | R2 バケット、または（100MB 以下で少数なら）GitHub の raw 直リンク | `data/files.yaml` の台帳で解決 |

GitHub Releases への添付は使わない（運用方針で禁止）。

## メディアリポジトリの構造

```
wiki-media-5/
  54/
    540be65b....svg   ← パスは <先頭2桁>/<sha256>.<拡張子>
```

- リポジトリは sha256 の先頭1桁（0–f）で16分割する。
- 許可する拡張子: webp / png / jpg / jpeg / gif / svg / pdf / zip / 7z / txt / bin / img。
  画像は5MB、ファイルは20MB が上限（編集側の保存時にも検証する）。
- `scripts/media-manifest.mjs` が各リポジトリを走査し、ファイルごとの
  初出コミットとサイズを `.cache/media.json` に台帳化する。
  ローカルでは環境変数 `MEDIA_REPOS_DIR` にリポジトリ群の親ディレクトリを指定できる。

## 解決の順序（src/lib/media.ts）

1. `data/files.yaml` の台帳にあれば、location に従う（r2 → 公開ベース URL + key、
   raw → raw.githubusercontent.com の URL）。
2. メディア台帳にあり 20MB 以下なら
   `https://cdn.jsdelivr.net/gh/<リポジトリ>@<初出コミット>/<パス>`。
3. どれにも無ければプレースホルダ画像に差し替えてビルド警告を出す
  （ビルド自体は失敗させない）。

初出コミットで固定するため、URL は不変でキャッシュ失効が不要。
新しい保存は新しいコミット＝新しい URL になる。

## 台帳（data/files.yaml）の形式

```yaml
files:
  - sha256: <64桁16進>
    ext: zip
    size: 30000000
    name: 表示名
    location: r2        # r2 | raw
    key: files/<sha256>.zip   # r2: オブジェクトキー / raw: リポジトリ内のパス
    repo: SmileTabLabo/wiki   # raw のときのみ
    ref: master               # raw のときのみ（省略時 master）
```
