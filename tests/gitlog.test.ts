import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { collectHistory, parseGitLog, recentWindowSize, RECENT_LIMIT } from '../src/lib/gitlog-core.js';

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

describe('保持窓（N-3）', () => {
  it('上限以下で、切り捨て件数が50件境界にそろう', () => {
    expect(recentWindowSize(0)).toBe(0);
    expect(recentWindowSize(300)).toBe(300);
    expect(recentWindowSize(1000)).toBe(1000);
    // 切り捨てる件数（count - 窓）が 50 の倍数になるので、古い側の境界が動かない
    expect((1030 - recentWindowSize(1030)) % 50).toBe(0);
    expect((1051 - recentWindowSize(1051)) % 50).toBe(0);
    expect((99999 - recentWindowSize(99999)) % 50).toBe(0);
    expect(recentWindowSize(99999)).toBeGreaterThanOrEqual(RECENT_LIMIT);
    expect(recentWindowSize(99999)).toBeLessThanOrEqual(RECENT_LIMIT + 49);
    expect(recentWindowSize(1200)).toBe(1000);
  });

  it('履歴が上限を超えても保持は窓までで、files は全履歴ぶん残る', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-gitlog-big-'));
    fs.mkdirSync(path.join(dir, 'content/device'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'master'], { cwd: dir });
    const chunks: string[] = [];
    let mark = 0;
    const blob = (text: string) => {
      mark++;
      chunks.push(`blob\nmark :${mark}\ndata ${Buffer.byteLength(text)}\n${text}\n`);
      return mark;
    };
    const commit = (ts: number, msg: string, b: number) => {
      mark++;
      chunks.push(
        `commit refs/heads/master\nmark :${mark}\nauthor A <a@example.com> ${ts} +0000\ncommitter A <a@example.com> ${ts} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}\nM 100644 :${b} content/device/a.md\n`,
      );
    };
    commit(1700000000, 'c0\n', blob('v0\n'));
    for (let i = 1; i < 1200; i++) commit(1700000000 + i * 60, `c${i}\n`, blob(`v${i}\n`));
    chunks.push('done\n');
    execFileSync('git', ['fast-import', '--quiet', '--done'], { cwd: dir, input: chunks.join('') });
    const h = collectHistory({ cwd: dir, env: {} });
    expect(h.count).toBe(1200);
    expect(h.commits.length).toBe(recentWindowSize(1200));
    expect(h.commits.length).toBeLessThanOrEqual(RECENT_LIMIT);
    expect(h.commits[0].subject).toBe('c1199');
    expect(h.files['content/device/a.md']).toBeTruthy();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
