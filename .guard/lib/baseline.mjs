/* eslint-disable */
import { writeFileSync } from 'node:fs';
import { readJson } from './repo.mjs';

export function count(findings) {
  const out = {};
  for (const f of findings) {
    out[f.rule] ??= {};
    out[f.rule][f.file] = (out[f.rule][f.file] ?? 0) + 1;
  }
  return out;
}

export function compare(findings, allowed = {}) {
  const actual = count(findings);
  const over = findings.filter((f) => actual[f.rule][f.file] > (allowed[f.rule]?.[f.file] ?? 0));
  const stale = [];
  for (const [rule, files] of Object.entries(allowed)) {
    for (const [file, n] of Object.entries(files)) {
      const now = actual[rule]?.[file] ?? 0;
      if (now < n) stale.push({ rule, file, allowed: n, now });
    }
  }
  return { over, stale };
}

export function lower(findings, allowed = {}) {
  const actual = count(findings);
  const out = {};
  for (const [rule, files] of Object.entries(allowed)) {
    for (const [file, n] of Object.entries(files)) {
      const now = Math.min(n, actual[rule]?.[file] ?? 0);
      if (now) (out[rule] ??= {})[file] = now;
    }
  }
  return out;
}

export function accept(findings, allowed = {}, rules) {
  const actual = count(findings);
  const out = lower(findings, allowed);
  for (const rule of rules) if (actual[rule]) out[rule] = actual[rule];
  return out;
}

export function readBaseline(path) {
  return readJson(path, {});
}

export function writeBaseline(path, section, value) {
  const all = readBaseline(path);
  const sorted = Object.fromEntries(
    Object.keys(value).sort().map((r) => [r, Object.fromEntries(Object.keys(value[r]).sort().map((f) => [f, value[r][f]]))]),
  );
  writeFileSync(path, `${JSON.stringify({ ...all, [section]: sorted }, null, 2)}\n`);
}
