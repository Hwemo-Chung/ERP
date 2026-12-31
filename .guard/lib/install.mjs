/* eslint-disable */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { count, writeBaseline } from './baseline.mjs';
import { confirm, showDiff } from './prompt.mjs';
import { GUARD_DIR, defaultBranch, detect, listFiles, readJson, remoteOwner, tryGit } from './repo.mjs';
import { scan } from './static.mjs';

const WORKFLOW = '.github/workflows/guard.yml';
const SHIPPED = ['guard.mjs', 'ui.mjs', 'lib', 'rules/common', 'rule-tests/common', 'ui-fixtures', 'package.json', 'package-lock.json', 'sgconfig.yml', '.gitignore'];
const ESLINT = /(^|\/)(eslint\.config\.\w+|\.eslintrc(\.\w+)?)$/;
const LINT_OFF = '/* eslint-disable */\n';
const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
];

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const stamp = (body) => `# guard ${hash(body)}\n${body}`;

export function isUntouched(text) {
  const m = text.match(/^# guard ([0-9a-f]{12})\n([\s\S]*)$/);
  return Boolean(m) && hash(m[2]) === m[1];
}

const scalar = (s) => (/^[\w./][^#:"'{}[\]&*!|>%@`]*$/.test(s) ? s : JSON.stringify(s));

function nodeSetup(root) {
  const nvmrc = join(root, '.nvmrc');
  const major = existsSync(nvmrc) ? Number(readFileSync(nvmrc, 'utf8').match(/\d+/)?.[0]) : 0;
  return ['- uses: actions/setup-node@v7', '  with:', major >= 20 ? '    node-version-file: .nvmrc' : '    node-version: 22', '    package-manager-cache: false'];
}

function projectInstall(root, plan) {
  const pinned = readJson(join(root, 'package.json'), {}).packageManager?.split('+')[0];
  const tool = { pnpm: pinned ?? 'pnpm@9', bun: pinned ?? 'bun', yarn: null, npm: null }[plan.pm];
  const install = {
    pnpm: 'pnpm install --frozen-lockfile',
    yarn: 'yarn install --frozen-lockfile',
    bun: 'bun install --frozen-lockfile',
    npm: plan.hasLock ? 'npm ci' : 'npm install',
  }[plan.pm];
  return [...(tool ? [`- run: npm install -g ${tool}`] : []), ...(plan.pm === 'yarn' ? ['- run: corepack enable'] : []), `- run: ${install}`];
}

// 저장소의 eslint .가 이 폴더까지 읽는다. 저장소의 ESLint 설정을 고치지 않고 빼는 방법은 파일 머리글뿐이다.
function keepOutOfEslint(guardDir) {
  const scripts = ['guard.mjs', 'ui.mjs', 'ui-fixtures/sw.js', ...readdirSync(join(guardDir, 'lib')).filter((f) => f.endsWith('.mjs')).map((f) => join('lib', f))];
  for (const f of scripts.map((p) => join(guardDir, p))) {
    const [, shebang, body] = readFileSync(f, 'utf8').match(/^(#![^\n]*\n)?([\s\S]*)$/);
    if (!body.startsWith(LINT_OFF)) writeFileSync(f, `${shebang ?? ''}${LINT_OFF}${body}`);
  }
}

export function workflow(root, plan, ui) {
  const checkout = ['- uses: actions/checkout@v7'];
  const job = (id, name, minutes, steps, extra = []) => [
    `  ${id}:`,
    `    name: ${name}`,
    '    runs-on: ubuntu-latest',
    `    timeout-minutes: ${minutes}`,
    ...extra,
    '    steps:',
    ...steps.map((l) => `      ${l}`),
    '',
  ];
  const lines = [
    'name: Guard',
    '',
    'on:',
    '  push:',
    `    branches: [${defaultBranch(root)}]`,
    '  pull_request:',
    '',
    'permissions:',
    '  contents: read',
    '',
    'concurrency:',
    '  group: guard-${{ github.ref }}',
    '  cancel-in-progress: true',
    '',
    'jobs:',
    ...job('static', 'Static checks', 10, [
      ...checkout,
      '- uses: actions/setup-node@v7',
      '  with:',
      '    node-version: 22',
      '    package-manager-cache: false',
      `- run: npm ci --prefix ${GUARD_DIR}`,
      `- run: node ${GUARD_DIR}/guard.mjs test`,
      `- run: node ${GUARD_DIR}/guard.mjs check`,
    ]),
  ];
  for (const j of plan.jobs) {
    lines.push(
      ...job(`project-${j.name}`, `Project checks (${j.name})`, 20, [
        ...checkout,
        ...(j.node ? [...nodeSetup(root), ...projectInstall(root, plan)] : []),
        ...j.run.map((r) => `- run: ${scalar(r)}`),
      ]),
    );
  }
  if (ui.length) {
    const needsProject = ui.some((a) => a.build || a.start);
    const builds = [...new Set(ui.map((a) => a.build).filter(Boolean))];
    lines.push(
      ...job('ui', 'UI checks', 20, [
        ...checkout,
        ...nodeSetup(root),
        ...(needsProject && plan.pm ? projectInstall(root, plan) : []),
        ...builds.map((b) => `- run: ${scalar(b)}`),
        `- run: npm ci --prefix ${GUARD_DIR}`,
        `- run: ${GUARD_DIR}/node_modules/.bin/playwright install --with-deps chromium`,
        '- run: sudo apt-get install -y fonts-noto-cjk',
        `- run: node ${GUARD_DIR}/guard.mjs ui --self-test`,
        `- run: node ${GUARD_DIR}/guard.mjs ui`,
        '- uses: actions/upload-artifact@v7',
        '  if: always()',
        '  with:',
        '    name: guard-ui',
        `    path: ${GUARD_DIR}/out`,
        '    include-hidden-files: true',
        '    if-no-files-found: ignore',
      ], ['    needs: static']),
    );
  }
  return stamp(`${lines.join('\n').trimEnd()}\n`);
}

function checkOwner(root, opt) {
  const owner = remoteOwner(root);
  if (!owner || opt.owner?.toLowerCase() === owner.toLowerCase()) return;
  const gh = spawnSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8' });
  const me = gh.status === 0 ? gh.stdout.trim() : '';
  if (me.toLowerCase() === owner.toLowerCase()) return;
  throw new Error(
    `원격 저장소 소유자(${owner})가 ${me ? `로그인한 GitHub 계정(${me})과 다릅니다` : '본인 계정인지 확인할 수 없습니다'}. 개인 저장소가 맞으면 --owner ${owner}를 붙여 주세요.`,
  );
}

function ensureEngine(here) {
  if (existsSync(join(here, 'node_modules', '@ast-grep', 'cli'))) return;
  console.log('검사 엔진을 설치합니다: npm ci');
  const r = spawnSync('npm', ['ci', '--prefix', here], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error('npm ci가 실패했습니다.');
}

function previewDir(here, root) {
  const at = mkdtempSync(join(tmpdir(), 'guard-preview-'));
  for (const p of SHIPPED) cpSync(join(here, p), join(at, p), { recursive: true });
  for (const p of ['rules/project', 'rule-tests/project']) {
    const own = join(root, GUARD_DIR, p);
    if (existsSync(own)) cpSync(own, join(at, p), { recursive: true });
    else mkdirSync(join(at, p), { recursive: true });
  }
  cpSync(join(here, 'node_modules'), join(at, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  return at;
}

export async function init(here, root, opt) {
  checkOwner(root, opt);
  ensureEngine(here);
  const guardDir = join(root, GUARD_DIR);
  const old = readJson(join(guardDir, 'config.json'), null);
  const files = listFiles(root, old?.exclude);
  const plan = detect(root, files);
  const ui = old?.ui ?? (opt['no-ui'] ? [] : plan.ui.map((a) => ({ ...a, routes: ['/'], viewports: VIEWPORTS })));
  const config = old ?? { exclude: [], rules: {}, ui };

  const preview = previewDir(here, root);
  let found;
  try {
    found = scan(root, preview, files, config.rules);
  } finally {
    rmSync(preview, { recursive: true, force: true });
  }

  const wfPath = join(root, WORKFLOW);
  const wfOld = existsSync(wfPath) ? readFileSync(wfPath, 'utf8') : '';
  const wfNew = workflow(root, plan, ui);
  const keepWf = wfOld !== '' && !isUntouched(wfOld);

  console.log(`대상: ${root}`);
  console.log(`넣을 것: ${GUARD_DIR}/ 폴더와 ${WORKFLOW}. 기존 린트 설정과 CI 파일은 바꾸지 않습니다.`);
  console.log(`기존 CI에 없어서 더하는 검사: ${plan.jobs.flatMap((j) => j.run).join(', ') || '없음'}`);
  if (plan.skipped.length) console.log(`npm으로 설치되지 않는 도구를 써서 뺀 검사: ${plan.skipped.join(', ')}. CI에 넣으려면 그 도구를 설치하는 단계를 직접 더해 주세요.`);
  console.log(`화면 검사: ${ui.map((a) => `${a.name} ${a.routes.map((r) => r.path ?? r).join(' ')}`).join(', ') || '웹 화면을 찾지 못해 넣지 않습니다'}`);
  console.log(`지금 있는 문제 ${found.length}건${old ? '' : '은 기준선에 기록하고, 건수가 늘거나 줄면 실패합니다'}`);
  for (const [rule, by] of Object.entries(count(found))) {
    console.log(`  ${rule} ${Object.values(by).reduce((a, b) => a + b, 0)}건: ${Object.keys(by).slice(0, 3).join(', ')}${Object.keys(by).length > 3 ? ' 외' : ''}`);
  }
  if (found.some((f) => f.rule === 'secret')) console.log('비밀 값으로 보이는 줄이 있습니다. 기준선에 넣어도 이미 공개된 값은 새로 발급해야 합니다.');
  if (keepWf) console.log(`${WORKFLOW}을 직접 고친 흔적이 있어 그대로 둡니다.`);
  else if (wfOld !== wfNew) showDiff(WORKFLOW, wfOld, wfNew);

  if (!(await confirm('적용할까요?', opt))) return 0;

  if (here !== guardDir) {
    for (const p of SHIPPED) {
      rmSync(join(guardDir, p), { recursive: true, force: true });
      cpSync(join(here, p), join(guardDir, p), { recursive: true });
    }
    if (listFiles(root).some((f) => ESLINT.test(f))) keepOutOfEslint(guardDir);
  }
  for (const p of ['rules/project', 'rule-tests/project']) {
    if (existsSync(join(guardDir, p))) continue;
    mkdirSync(join(guardDir, p), { recursive: true });
    writeFileSync(join(guardDir, p, '.gitkeep'), '');
  }
  if (!old) {
    writeFileSync(join(guardDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
    writeBaseline(join(guardDir, 'baseline.json'), 'static', count(found));
  }
  if (!keepWf) {
    mkdirSync(dirname(wfPath), { recursive: true });
    writeFileSync(wfPath, wfNew);
  }
  const ignored = tryGit(root, 'check-ignore', `${GUARD_DIR}/guard.mjs`, `${GUARD_DIR}/lib/repo.mjs`, `${GUARD_DIR}/config.json`, WORKFLOW);
  if (ignored) throw new Error(`저장소의 .gitignore가 다음 파일을 가려 CI에서 돌지 않습니다. 예외로 풀어 주세요:\n${ignored}`);
  console.log(`설치했습니다. 확인: npm ci --prefix ${GUARD_DIR} && node ${GUARD_DIR}/guard.mjs check`);
  return 0;
}

export async function uninstall(root, opt) {
  const guardDir = join(root, GUARD_DIR);
  const wfPath = join(root, WORKFLOW);
  const targets = [guardDir, wfPath].filter((p) => existsSync(p));
  if (!targets.length) {
    console.log('이 저장소에는 설치되어 있지 않습니다.');
    return 0;
  }
  targets.forEach((p) => console.log(`지울 것: ${relative(root, p)}`));
  if (existsSync(wfPath) && !isUntouched(readFileSync(wfPath, 'utf8'))) console.log(`${basename(wfPath)}에는 직접 고친 내용이 있습니다.`);
  if (!(await confirm('지울까요?', opt))) return 0;
  targets.forEach((p) => rmSync(p, { recursive: true, force: true }));
  console.log('뺐습니다.');
  return 0;
}
