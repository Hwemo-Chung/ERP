/* eslint-disable */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

export const GUARD_DIR = '.guard';

export function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
}

export function tryGit(root, ...args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

export function repoRoot(cwd) {
  const top = tryGit(cwd, 'rev-parse', '--show-toplevel');
  if (!top) throw new Error('git 저장소 안에서 실행해 주세요.');
  return top;
}

export function globToRegExp(glob) {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  return new RegExp(`^${body}$`);
}

export function matchesAny(path, globs = []) {
  return globs.some((g) => globToRegExp(g).test(path));
}

export function listFiles(root, exclude = []) {
  const out = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard');
  return [...new Set(out.split('\0'))]
    .filter((f) => f && !f.startsWith(`${GUARD_DIR}/`) && !matchesAny(f, exclude))
    .filter((f) => {
      const s = statSync(join(root, f), { throwIfNoEntry: false });
      return s?.isFile();
    })
    .sort();
}

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

export function defaultBranch(root) {
  const head = tryGit(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  return head.replace(/^origin\//, '') || tryGit(root, 'branch', '--show-current') || 'main';
}

export function remoteOwner(root) {
  const url = tryGit(root, 'remote', 'get-url', 'origin');
  return url.match(/github\.com[:/]([^/]+)\//i)?.[1] ?? '';
}

function packageManager(root, pkg) {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))) return 'bun';
  return pkg.packageManager?.split('@')[0] ?? 'npm';
}

function viteOutput(root, dir, script) {
  const sub = script.match(/\bvite build\s+(?!-)([\w./-]+)/)?.[1] ?? '.';
  const configs = ['ts', 'mts', 'js', 'mjs'].map((x) => join(root, dir, sub, `vite.config.${x}`));
  const config = configs.find((f) => existsSync(f));
  const outDir = config && readFileSync(config, 'utf8').match(/\boutDir:\s*['"]([^'"]+)['"]/)?.[1];
  return posix.join(dir, sub, outDir ?? 'dist');
}

function webApp(root, dir, pkg, pm) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const at = (p) => (dir ? `${dir}/${p}` : p);
  const run = (s) => {
    if (!dir) return `${pm} run ${s}`;
    return { pnpm: `pnpm --filter ./${dir} run ${s}`, npm: `npm run ${s} --prefix ${dir}`, yarn: `yarn --cwd ${dir} run ${s}`, bun: `bun run --cwd ${dir} ${s}` }[pm];
  };
  const name = pkg.name?.split('/').at(-1) ?? (dir || 'app');
  if (!pkg.scripts?.build) return null;
  if (deps['@angular/core']) {
    const project = Object.values(readJson(join(root, at('angular.json')), { projects: {} }).projects)[0];
    const build = project?.architect?.build;
    const output = build?.options?.outputPath;
    if (!output) return null;
    const path = typeof output === 'string' ? output : output.base;
    return { name, build: run('build'), static: at(`${path}${/:application$/.test(build.builder) ? '/browser' : ''}`) };
  }
  if (deps.vite) return { name, build: run('build'), static: viteOutput(root, dir, pkg.scripts.build) };
  if (deps['react-scripts']) return { name, build: run('build'), static: at('build') };
  if (deps.next && pkg.scripts.start) return { name, build: run('build'), start: run('start'), port: 3000 };
  return null;
}

function detectUi(root, files, pm) {
  const apps = files
    .filter((f) => /(^|\/)package\.json$/.test(f))
    .map((f) => webApp(root, f.replace(/\/?package\.json$/, ''), readJson(join(root, f)), pm ?? 'npm'))
    .filter(Boolean);
  if (apps.length || files.includes('pubspec.yaml')) return apps;
  const page = ['index.html', 'public/index.html', 'docs/index.html', 'web/index.html'].find((f) => files.includes(f));
  return page ? [{ name: 'site', static: page.replace(/\/?index\.html$/, '') || '.' }] : [];
}

const NOT_NPM = /(^|[\s"';&|/])(selene|lune|rojo|stylua|swift|xcodebuild|flutter|dart|cargo|gradlew?|docker|python3?|make)(\s|$)/;

const NATIVE = {
  python: (files) => ({
    setup: ['pipx install ruff==0.17.8'],
    run: ['ruff check --select E9,F63,F7,F82 .'],
    skipIf: /ruff|flake8|pylint/,
    when: files.some((f) => f.endsWith('.py')),
  }),
  rust: (files) => {
    const manifests = files.filter((f) => /(^|\/)Cargo\.toml$/.test(f));
    const top = manifests.filter((m) => !manifests.some((o) => o !== m && m.startsWith(o.replace(/Cargo\.toml$/, ''))));
    return {
      run: top.flatMap((m) => [`cargo clippy --manifest-path ${m} --all-targets -- -D clippy::correctness -D clippy::suspicious`, `cargo test --manifest-path ${m}`]),
      skipIf: /cargo (clippy|test)/,
      when: top.length > 0,
    };
  },
  gradle: (files) => ({
    run: ['./gradlew lint test --no-daemon'],
    skipIf: /gradlew/,
    when: files.includes('gradlew'),
  }),
};

export function detect(root, files) {
  const pkg = readJson(join(root, 'package.json'), null);
  const pm = pkg ? packageManager(root, pkg) : null;
  const workflows = files
    .filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f) && !f.endsWith('/guard.yml'))
    .map((f) => readFileSync(join(root, f), 'utf8'))
    .join('\n');

  const jobs = [];
  const skipped = [];
  if (pkg) {
    const wanted = ['lint', 'typecheck', 'type-check', 'test'].filter((s) => {
      const script = pkg.scripts?.[s];
      return script && !/no test specified/.test(script);
    });
    const missing = wanted.filter((s) => !new RegExp(`\\b(npm|pnpm|yarn|bun)\\b[^\\n]*\\b${s}\\b`).test(workflows));
    const runnable = missing.filter((s) => !NOT_NPM.test(pkg.scripts[s]));
    skipped.push(...missing.filter((s) => !runnable.includes(s)).map((s) => `${pm} run ${s}`));
    if (runnable.length) jobs.push({ name: 'node', node: true, run: runnable.map((s) => `${pm} run ${s}`) });
  }
  for (const [name, make] of Object.entries(NATIVE)) {
    const n = make(files);
    if (n.when && !n.skipIf.test(workflows)) jobs.push({ name, run: [...(n.setup ?? []), ...n.run] });
  }
  return { pm, hasLock: files.some((f) => /^(pnpm-lock\.yaml|yarn\.lock|package-lock\.json|bun\.lockb?)$/.test(f)), jobs, skipped, ui: detectUi(root, files, pm) };
}
