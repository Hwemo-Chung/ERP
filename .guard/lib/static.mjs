/* eslint-disable */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { excused } from './excuse.mjs';
import { scanInstructions } from './instructions.mjs';
import { GUARD_DIR } from './repo.mjs';
import { TEXT_RULES, isTest, scanText, selfTest } from './text-rules.mjs';

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|svg|pdf|zip|gz|tgz|jar|apk|aab|ipa|keystore|ttf|otf|woff2?|mp[34]|m4a|wav|ogg|mov|webm|xlsx?|docx?|pptx?|sqlite|db|bin|so|dylib|dll|wasm|rbx[lm]x?)$/i;
const GENERATED = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|pubspec\.lock|Podfile\.lock|poetry\.lock|uv\.lock|gradlew(\.bat)?)$|\.min\.(js|css)$|\.(g|freezed|mocks)\.dart$|(^|\/)app_localizations(_\w+)?\.dart$|(^|\/)(vendor|third_party|Pods|node_modules|dev-dist|storybook-static)\/|(^|\/)(google-services\.json|GoogleService-Info\.plist)$/;
const LONGEST_LINE = 1000;

function readText(root, file) {
  if (BINARY.test(file) || GENERATED.test(file)) return null;
  const buf = readFileSync(join(root, file));
  if (buf.length > 1_500_000 || buf.subarray(0, 4096).includes(0)) return null;
  return buf.toString('utf8');
}

export function astGrepBin(guardDir) {
  const bin = join(guardDir, 'node_modules', '.bin', process.platform === 'win32' ? 'ast-grep.cmd' : 'ast-grep');
  if (!existsSync(bin)) throw new Error(`검사 엔진이 없습니다. 먼저 실행해 주세요: npm ci --prefix ${GUARD_DIR}`);
  return bin;
}

function astGrep(root, guardDir, files) {
  const r = spawnSync(astGrepBin(guardDir), ['scan', '-c', join(guardDir, 'sgconfig.yml'), '--json=stream', '.'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    shell: process.platform === 'win32',
  });
  if (r.error) throw r.error;
  if (r.status > 1 || (r.status === 1 && !r.stdout.trim())) throw new Error(`ast-grep 실행 실패:\n${r.stderr}`);
  const keep = new Set(files);
  const sources = new Map();
  const source = (file) => sources.get(file) ?? sources.set(file, readFileSync(join(root, file), 'utf8').split('\n')).get(file);
  const worthwhile = (m) => {
    if (!m.rule.startsWith('swallowed-error-')) return true;
    const lines = source(m.file);
    if (lines[m.line - 1].length > LONGEST_LINE) return false;
    const before = [...lines.slice(Math.max(0, m.line - 40), m.line - 1), lines[m.line - 1].slice(0, m.column)].join('\n');
    return !excused(m.text, before, isTest(m.file), m.rule.slice('swallowed-error-'.length));
  };
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .map((m) => ({ rule: m.ruleId, file: m.file.replaceAll('\\', '/').replace(/^\.\//, ''), line: m.range.start.line + 1, column: m.range.start.column, text: m.text, message: m.message }))
    .filter((m) => keep.has(m.file) && !GENERATED.test(m.file) && worthwhile(m))
    .map(({ rule, file, line, message }) => ({ rule, file, line, message }));
}

export function scan(root, guardDir, files, off = {}) {
  const found = [];
  for (const file of files) {
    const text = readText(root, file);
    if (text !== null) for (const rule of TEXT_RULES) found.push(...scanText(rule, file, text));
  }
  found.push(...scanInstructions(root, files), ...astGrep(root, guardDir, files));
  return found
    .filter((f) => off[f.rule] !== 'off')
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export function testRules(guardDir) {
  const failures = selfTest();
  const read = (dir) => {
    const at = join(guardDir, dir);
    return existsSync(at) ? readdirSync(at).filter((f) => /\.ya?ml$/.test(f)).map((f) => readFileSync(join(at, f), 'utf8')) : [];
  };
  const tested = new Set(
    read('rule-tests/project').filter((t) => /^invalid:/m.test(t) && /^valid:/m.test(t)).map((t) => t.match(/^id:\s*(\S+)/m)?.[1]),
  );
  for (const id of read('rules/project').flatMap((t) => [...t.matchAll(/^id:\s*(\S+)/gm)].map((m) => m[1]))) {
    if (!tested.has(id)) failures.push(`${id}: rule-tests/project에 valid와 invalid 예가 없습니다.`);
  }
  const r = spawnSync(astGrepBin(guardDir), ['test', '-c', join(guardDir, 'sgconfig.yml'), '--skip-snapshot-tests'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) failures.push(`${r.stdout}\n${r.stderr}`.trim());
  return failures;
}
