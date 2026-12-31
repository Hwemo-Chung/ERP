#!/usr/bin/env node
/* eslint-disable */
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { accept, compare, count, lower, readBaseline, writeBaseline } from './lib/baseline.mjs';
import { candidates } from './lib/instructions.mjs';
import { listFiles, readJson, repoRoot } from './lib/repo.mjs';
import { scan, testRules } from './lib/static.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HELP = `사용법: node guard.mjs <명령>

  init          지금 저장소에 검사와 CI를 넣는다 (--dry-run, --yes, --owner <이름>, --no-ui)
  check         정적 검사를 돌린다. 기준선보다 늘어난 문제가 있으면 실패한다
  ui            화면 검사를 돌린다 (--self-test, --update)
  test          규칙마다 잡아야 할 예와 통과할 예로 규칙 자체를 시험한다
  baseline      고친 만큼 기준선을 낮춘다 (--accept <규칙>: 그 규칙의 현재 건수를 받아들인다)
  candidates    지시문에서 검사를 더할 만한 줄을 찾는다
  uninstall     이 저장소에서 검사와 CI를 뺀다 (--dry-run, --yes)
  global        전역 지침 파일에 규칙을 넣는다 (--dry-run, --yes, --uninstall, --print)`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'dry-run': { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    owner: { type: 'string' },
    'no-ui': { type: 'boolean' },
    'self-test': { type: 'boolean' },
    update: { type: 'boolean' },
    accept: { type: 'string', multiple: true },
    uninstall: { type: 'boolean' },
    print: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

function context() {
  const root = repoRoot(process.cwd());
  const guardDir = join(root, '.guard');
  const config = readJson(join(guardDir, 'config.json'), null);
  if (!config) throw new Error('이 저장소에는 아직 설치되지 않았습니다. init을 먼저 실행해 주세요.');
  return { root, guardDir, config, files: listFiles(root, config.exclude), baseline: join(guardDir, 'baseline.json') };
}

function report({ over, stale }, allowed) {
  const annotate = process.env.GITHUB_ACTIONS === 'true';
  for (const f of over) {
    console.log(`${f.file}${f.line ? `:${f.line}` : ''}  [${f.rule}] ${f.message}`);
    if (annotate) console.log(`::error file=${f.file},line=${f.line ?? 1},title=${f.rule}::${f.message}`);
  }
  const counts = count(over);
  for (const [rule, files] of Object.entries(counts)) {
    for (const [file, n] of Object.entries(files)) {
      const base = allowed[rule]?.[file] ?? 0;
      if (base) console.log(`${file}: ${rule}이(가) 기준선 ${base}건에서 ${n}건으로 늘었습니다.`);
    }
  }
  for (const s of stale) console.log(`${s.file}: ${s.rule}이(가) ${s.allowed}건에서 ${s.now}건으로 줄었습니다. 기준선을 낮춰 주세요: node .guard/guard.mjs baseline`);
}

const commands = {
  check() {
    const c = context();
    const allowed = readBaseline(c.baseline).static ?? {};
    const found = scan(c.root, c.guardDir, c.files, c.config.rules);
    const result = compare(found, allowed);
    report(result, allowed);
    const ok = !result.over.length && !result.stale.length;
    console.log(ok ? `정적 검사 통과: 파일 ${c.files.length}개, 기준선에 남은 문제 ${found.length}건` : `정적 검사 실패: 새 문제 ${result.over.length}건, 낮출 기준선 ${result.stale.length}건`);
    return ok ? 0 : 1;
  },

  test() {
    const failures = testRules(HERE);
    failures.forEach((f) => console.log(f));
    console.log(failures.length ? `규칙 시험 실패: ${failures.length}건` : '규칙 시험 통과');
    return failures.length ? 1 : 0;
  },

  baseline() {
    const c = context();
    const allowed = readBaseline(c.baseline).static ?? {};
    const found = scan(c.root, c.guardDir, c.files, c.config.rules);
    const next = opt.accept ? accept(found, allowed, opt.accept) : lower(found, allowed);
    writeBaseline(c.baseline, 'static', next);
    console.log(`기준선을 저장했습니다: ${relative(process.cwd(), c.baseline)}`);
    return 0;
  },

  candidates() {
    const root = repoRoot(process.cwd());
    const lines = candidates(root, listFiles(root));
    lines.forEach((l) => console.log(`${l.file}:${l.line}  ${l.text}`));
    console.log(`검사를 더할지 볼 줄: ${lines.length}개`);
    return 0;
  },

  async ui() {
    const { runUi, selfTestUi } = await import('./ui.mjs');
    if (opt['self-test']) return selfTestUi(HERE);
    const c = context();
    if (!c.config.ui?.length) throw new Error('.guard/config.json에 ui 설정이 없습니다.');
    const allowed = readBaseline(c.baseline).ui ?? {};
    const found = (await runUi(c.root, c.guardDir, c.config.ui)).filter((f) => c.config.rules?.[f.rule] !== 'off');
    if (opt.update) {
      writeBaseline(c.baseline, 'ui', count(found));
      console.log(`화면 기준선을 저장했습니다: 문제 ${found.length}건`);
      return 0;
    }
    const result = compare(found, allowed);
    report(result, allowed);
    const ok = !result.over.length && !result.stale.length;
    console.log(ok ? `화면 검사 통과: 기준선에 남은 문제 ${found.length}건` : `화면 검사 실패: 새 문제 ${result.over.length}건, 낮출 기준선 ${result.stale.length}건`);
    if (!ok) console.log(`지금 상태를 받아들이려면 .guard/baseline.json의 ui를 이 값으로 바꾸세요: ${JSON.stringify(count(found))}`);
    return ok ? 0 : 1;
  },

  async init() {
    const { init } = await import('./lib/install.mjs');
    return init(HERE, repoRoot(process.cwd()), opt);
  },

  async uninstall() {
    const { uninstall } = await import('./lib/install.mjs');
    return uninstall(repoRoot(process.cwd()), opt);
  },

  async global() {
    const { globalRules } = await import('./lib/agents.mjs');
    return globalRules(opt);
  },
};

const name = positionals[0];
if (opt.help || !commands[name]) {
  console.log(HELP);
  process.exitCode = name && !opt.help ? 2 : 0;
} else {
  try {
    process.exitCode = await commands[name]();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
