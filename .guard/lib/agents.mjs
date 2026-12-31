/* eslint-disable */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { confirm, showDiff } from './prompt.mjs';

const START = '<!-- guard:start -->';
const END = '<!-- guard:end -->';
export const RULE = `지시문은 그대로 두고, 어기면 피해가 큰 규칙에 검사를 더한다.

검사는 타입, 린트 규칙, 테스트, 화면 검사 중 가장 싼 것으로 만든다. 검사를 더했다고 지시문에서 그 규칙을 지우지 않는다. 검사로 만들 수 없는 업무 규칙은 지시문으로 지킨다. TLA+ 같은 형식 검증은 오프라인 동기화나 상태 전이처럼 순서가 꼬이면 사고가 나는 부분에만 쓴다.

저장소에 .guard/guard.mjs가 있으면 작업을 끝내기 전에 node .guard/guard.mjs check를 돌려 통과시킨다. 새 규칙은 .guard/rules/project에, 잡아야 할 예와 통과할 예는 .guard/rule-tests/project에 넣고 node .guard/guard.mjs test로 확인한다. 검사가 실패하면 원인을 고친다. 기준선을 올리거나 검사를 끄는 것은 사용자가 말했을 때만 한다.`;
export const BLOCK = `${START}\n${RULE}\n${END}`;

function firstNonEmpty(...paths) {
  return paths.find((p) => existsSync(p) && statSync(p).size > 0) ?? paths.at(-1);
}

export function targets(home = homedir(), env = process.env) {
  const codex = env.CODEX_HOME ?? join(home, '.codex');
  const copilot = env.COPILOT_HOME ?? join(home, '.copilot');
  const opencode = join(home, '.config', 'opencode');
  return [
    { name: 'Claude Code', dir: join(home, '.claude'), file: join(home, '.claude', 'CLAUDE.md') },
    { name: 'Codex', dir: codex, file: firstNonEmpty(join(codex, 'AGENTS.override.md'), join(codex, 'AGENTS.md')) },
    { name: 'Gemini CLI와 Antigravity', dir: join(home, '.gemini'), file: join(home, '.gemini', 'GEMINI.md') },
    { name: 'GitHub Copilot CLI', dir: copilot, file: join(copilot, 'copilot-instructions.md') },
    {
      name: 'OpenCode',
      dir: opencode,
      file: join(opencode, 'AGENTS.md'),
      skip: existsSync(join(opencode, 'AGENTS.md')) ? '' : '전역 AGENTS.md가 없어 ~/.claude/CLAUDE.md를 읽습니다. 새로 만들면 그 파일을 읽지 않게 되므로 만들지 않습니다.',
    },
  ];
}

export function withBlock(text) {
  const at = text.indexOf(START);
  if (at >= 0) return text.slice(0, at) + BLOCK + text.slice(text.indexOf(END, at) + END.length);
  if (text === '') return `${BLOCK}\n`;
  return `${text}${text.endsWith('\n') ? '' : '\n'}\n${BLOCK}\n`;
}

export function withoutBlock(text) {
  const at = text.indexOf(START);
  if (at < 0) return text;
  const after = text.slice(text.indexOf(END, at) + END.length).replace(/^\n/, '');
  return text.slice(0, at).replace(/\n\n$/, '\n') + after;
}

export async function globalRules(opt, home, env) {
  if (opt.print) {
    console.log(RULE);
    return 0;
  }
  const seen = new Set();
  for (const t of targets(home, env)) {
    if (!existsSync(t.dir)) continue;
    const file = existsSync(t.file) ? realpathSync(t.file) : t.file;
    if (t.skip) {
      console.log(`${t.name}: ${t.skip}`);
      continue;
    }
    if (seen.has(file)) {
      console.log(`${t.name}: 위 파일과 같은 파일을 가리켜 건너뜁니다.`);
      continue;
    }
    seen.add(file);
    const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (before.includes(START) && !before.includes(END)) throw new Error(`${file}: ${START} 뒤에 ${END}가 없습니다. 파일을 먼저 확인해 주세요.`);
    const after = opt.uninstall ? withoutBlock(before) : withBlock(before);
    if (after === before) {
      console.log(`${t.name}: 바꿀 것이 없습니다. ${file}`);
      continue;
    }
    showDiff(`${t.name}: ${file}`, before, after);
    if (!(await confirm(`${file}에 적용할까요?`, opt))) continue;
    if (after === '') {
      rmSync(file);
    } else {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, after);
    }
    console.log(`적용했습니다: ${file}`);
  }
  console.log('Cursor는 전역 규칙을 설정 화면에만 저장하므로 guard.mjs global --print로 나온 글을 User Rules에 붙여 넣어 주세요.');
  return 0;
}
