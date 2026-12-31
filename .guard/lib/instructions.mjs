/* eslint-disable */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const FILE = /(^|\/)(CLAUDE|AGENTS|GEMINI)\.md$|^\.github\/(copilot-instructions\.md|instructions\/.+\.md)$|^\.cursor\/rules\/.+|(^|\/)skills\/[^/]+\/SKILL\.md$/;
const RULE_LINE = /\b(always|never|must(?: not)?|only|do not|don['’]t|avoid|critical|important)\b|반드시|항상|절대|금지|하지\s*(?:마|말|않)|必ず|禁止|しないで/i;

const SOURCE_PATH = /^(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)+\.(?:[cm]?[jt]sx?|vue|svelte|s?css|py|kts?|java|swift|dart|rs|go|luau?|sh|sql|prisma|gradle)$/i;

export const isInstruction = (f) => FILE.test(f);

const PNPM_BUILTIN = new Set(
  'add install i remove rm update up run exec dlx create init test t start link unlink import rebuild prune fetch patch publish pack audit outdated list ls why store config setup env deploy -r --filter'.split(' '),
);

function scriptNames(root, files) {
  const names = new Set();
  for (const f of files.filter((x) => /(^|\/)package\.json$/.test(x))) {
    for (const s of Object.keys(JSON.parse(readFileSync(join(root, f), 'utf8')).scripts ?? {})) names.add(s);
  }
  return names;
}

function makeTargets(root, files) {
  const mk = files.filter((f) => /(^|\/)(GNUm|M|m)akefile$/.test(f));
  return mk.length ? new Set(mk.flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/^([\w.-]+)\s*:(?!=)/gm)].map((m) => m[1]))) : null;
}

export function scanInstructions(root, files) {
  const docs = files.filter(isInstruction);
  if (!docs.length) return [];
  const scripts = scriptNames(root, files);
  const targets = makeTargets(root, files);
  const found = [];
  const add = (file, line, what) => found.push({ rule: 'stale-instruction', file, line, message: `지시문이 없는 대상을 가리킵니다: ${what}` });

  for (const file of docs) {
    readFileSync(join(root, file), 'utf8').split(/\r?\n/).forEach((text, i) => {
      const code = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      const shell = /^\s*(?:\$\s*)?(?:npm|pnpm|yarn|bun|make)\s/.test(text) ? [text] : code;
      for (const s of shell) {
        for (const m of s.matchAll(/(?:^|&&\s*|;\s*|\$\s*)\s*(npm|pnpm|yarn|bun)\s+(run\s+)?([\w:.-]+)/g)) {
          const [, pm, run, name] = m;
          const named = run || (pm === 'pnpm' && name.includes(':') && !PNPM_BUILTIN.has(name));
          if (named && scripts.size && !name.startsWith('-') && !scripts.has(name)) add(file, i + 1, `${pm} ${run ?? ''}${name}`);
        }
        for (const m of s.matchAll(/(?:^|&&\s*|;\s*)\s*make\s+([a-z][\w.-]*)/g)) {
          if (targets && !targets.has(m[1])) add(file, i + 1, `make ${m[1]}`);
        }
      }
      for (const s of code) {
        if (!SOURCE_PATH.test(s) || /^[\w-]+\.[a-z]{2,}\//i.test(s) || s.startsWith('../')) continue;
        const p = normalize(s);
        const known = existsSync(join(root, p)) || existsSync(join(root, dirname(file), p)) || files.some((f) => f.endsWith(`/${p}`));
        if (!known) add(file, i + 1, s);
      }
    });
  }
  return found;
}

export function candidates(root, files) {
  return files.filter(isInstruction).flatMap((file) =>
    readFileSync(join(root, file), 'utf8')
      .split(/\r?\n/)
      .map((text, i) => ({ file, line: i + 1, text: text.trim() }))
      .filter((l) => l.text.length > 8 && !l.text.startsWith('```') && RULE_LINE.test(l.text)),
  );
}
