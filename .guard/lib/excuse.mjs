/* eslint-disable */
const EMPTY_REASON = /^(?:\W*(?:ignored?|ignore (?:errors?|it|this|for now)|no-?op|nothing|do nothing|empty|silent|skip|무시|통과|error handling\b.*|handle\b.*|todo\b.*|fixme\b.*|(?:에러|오류|예외)\s*처리|.{0,20}경우\s*처리)\W*)?$/i;
const HARMLESS = /\b(?:localStorage|sessionStorage|storage)\s*\??\.|\.(?:setPointerCapture|releasePointerCapture|replaceState|play|stop|close|release|disconnect|cancel|abort|unlink|unlinkSync|unlink_missing|rm|rmSync|removeItem|deleteAsync|delete|terminate|kill|dispose|revokeObjectURL|put)\??\.?\(/;
const CONSEQUENCE = /\b(?:fetch|axios)\b|\bhttps?\.|\bapi\.|\bpost\(|\.(?:post|patch|insert\w*|update\w*|save\w*|create\w*|upload\w*|submit\w*|upsert\w*|commit|login|logout)\(|\bwriteFile/i;
const BROAD = new Set(['Exception', 'Throwable', 'RuntimeException', 'BaseException', 'Error']);
const CAUGHT = {
  kotlin: /^catch\s*\(\s*\w+\s*:\s*([\w.]+)/,
  java: /^catch\s*\(\s*(?:final\s+)?([\w.\s|]+?)\s+\w+\s*\)/,
  python: /^except\s+(\([^)]*\)|[\w.]+)/,
  swift: /^catch\s+([\w.]+)/,
  dart: /^on\s+([\w.]+)/,
};
const EXPECTS_THROW = /\bthrow\b|\bfail\(|AssertionError|XCTFail/;
const ASSERTS = /\b(?:expect|assert\w*|waitFor|XCTAssert\w*)\s*\(/;

export function reasonIn(text) {
  const comments = [...text.matchAll(/\/\/([^\n]*)|\/\*([\s\S]*?)\*\/|(?:^|\s)#([^\n]*)/g)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/^[\s*]+|[\s*]+$/g, ''));
  return comments.some((c) => c.length >= 6 && !EMPTY_REASON.test(c));
}

function guardedBody(match, before) {
  const chained = match.match(/^([\s\S]*)\.catch\s*\(/);
  if (chained) return chained[1];
  const at = Math.max(before.lastIndexOf('try'), before.lastIndexOf('do {'));
  return at < 0 ? '' : before.slice(at + 3);
}

const single = (body) => body.trim().length < 200 && (body.match(/;|\n\s*\S/g) ?? []).length <= 2;

export function excused(match, before, inTest, language) {
  const body = guardedBody(match, before);
  if (inTest) return EXPECTS_THROW.test(body) ? !ASSERTS.test(body) || /\bthrow\s+AssertionError|\bfail\(/.test(body) : !ASSERTS.test(body);
  if (/^(?:ts|tsx|js)$/.test(language) && !CONSEQUENCE.test(body)) return true;
  if (language === 'swift' && /\bcatch\b[^{}]*\{[^{}]*\}\s*$/.test(before)) return true;
  const types = CAUGHT[language]?.exec(match)?.[1].match(/\w+(?=\s*(?:[,|)]|$))/g);
  if (types?.length && !types.some((t) => BROAD.has(t))) return true;
  return reasonIn(match) || (HARMLESS.test(body) && single(body));
}
