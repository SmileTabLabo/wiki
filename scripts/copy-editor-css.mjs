#!/usr/bin/env node
// 公開側の styles を編集側（editor/admin/css）へ複製する（UI再設計 P0）。
// 正本は wiki/src/styles。編集側は複製を持ち、editor/tests の一致テストでずれを検出する。
// layout.css は公開側の骨組み専用なので複製しない。
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'src', 'styles');
const dstDir = join(here, '..', '..', 'editor', 'admin', 'css');
const FILES = ['tokens.css', 'base.css', 'components.css', 'content.css'];

mkdirSync(dstDir, { recursive: true });
for (const f of FILES) {
  copyFileSync(join(srcDir, f), join(dstDir, f));
  console.log(`copied ${f}`);
}
