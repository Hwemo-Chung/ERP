/* eslint-disable */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

export async function confirm(question, opt) {
  if (opt['dry-run']) return false;
  if (opt.yes) return true;
  if (!process.stdin.isTTY) {
    console.log('터미널이 아니어서 물어볼 수 없습니다. 미리보기만 했습니다. 적용하려면 --yes를 붙여 주세요.');
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} (y/N) `);
  rl.close();
  return /^(y|yes|예|네)$/i.test(answer.trim());
}

export function showDiff(label, before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  writeFileSync(join(dir, 'a'), before);
  writeFileSync(join(dir, 'b'), after);
  const r = spawnSync('git', ['diff', '--no-index', '--no-color', '-U2', 'a', 'b'], { cwd: dir, encoding: 'utf8' });
  rmSync(dir, { recursive: true });
  console.log(`\n${label}`);
  console.log(r.stdout.split('\n').slice(4).join('\n').trimEnd());
}
