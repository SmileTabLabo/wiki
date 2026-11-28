import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { collectHistory, parseGitLog } from '../src/lib/gitlog-core.js';

let repo: string;
const cacheFile = () => path.join(repo, 'cache.json');

function git(args: string[], env: Record<string, string> = {}) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf-8', env: { ...process.env, ...env } });
}
function commit(msg: string, date: string, extra: string[] = []) {
  git(['add', '-A']);
  git(
    ['-c', 'user.name=yuma shimizu', '-c', 'user.email=46545607+mouseos@users.noreply.github.com',
      'commit', '-q', '-m', msg, ...extra],
    { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  );
}

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-git-'));
  git(['init', '-q', '.']);
  fs.mkdirSync(path.join(repo, 'content/device'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'content/device/テスト機.md'), '---\nname: テスト機\n---\n本文\n');
  commit('初回追加', '2026-11-01T10:00:00+09:00', ['-m', 'Co-authored-by: Editor Taro <taro@example.com>']);
  fs.appendFileSync(path.join(repo, 'content/device/テスト機.md'), '追記\n');
  commit('更新', '2026-11-02T10:00:00+09:00');
  fs.rmSync(path.join(repo, 'content/device/テスト機.md'));
  commit('削除', '2026-11-03T10:00:00+09:00');
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('collectHistory', () => {
  it('日本語ファイル名・削除・Co-authored-by を読み取る', () => {
    const h = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    expect(h.commits).toHaveLength(3);
    expect(h.commits[0].subject).toBe('削除');
    expect(h.commits[0].changes[0].status).toBe('D');
    expect(h.commits[2].coAuthors[0]).toContain('Editor Taro');
    expect(h.files['content/device/テスト機.md'].hash).toBe(h.commits[0].hash);
    // 日時は unix 秒（2026-11-03 10:00 +09:00）
    expect(h.commits[0].time).toBe(Math.floor(Date.parse('2026-11-03T10:00:00+09:00') / 1000));
  });

  it('増分収集でも同じ結果になる', () => {
    const h1 = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    fs.writeFileSync(path.join(repo, 'content/device/b.md'), 'x\n');
    commit('b を追加', '2026-11-04T10:00:00+09:00');
    const h2 = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    expect(h2.commits).toHaveLength(4);
    expect(h2.commits[0].subject).toBe('b を追加');
    expect(h2.commits.slice(1).map((c: any) => c.hash)).toEqual(h1.commits.map((c: any) => c.hash));
  });
});

describe('parseGitLog', () => {
  it('空入力は空配列', () => {
    expect(parseGitLog('')).toEqual([]);
  });
});
