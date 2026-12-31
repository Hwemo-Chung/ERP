/* eslint-disable */
import { reasonIn } from './excuse.mjs';

const CODE = /\.(m?[jt]sx?|cjs|cts|vue|svelte|html?|s?css|less|py|kts?|java|swift|dart|rs|go|luau?|rb|php|c|h|cc|cpp|cs|sh|sql|prisma)$/i;
const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|integration_test)\/|[._-](test|spec|cy)\.|(Test|Tests|Spec)\.\w+$|(^|\/)test_[^/]+\.py$/;
const C = String.raw`(?:^|\s|[{;(,])(?://+|#+|/\*+|<!--|--)\s*|^\s*\*\s+`;
const comment = (body, flags = 'iu') => new RegExp(`(?:${C})[^\\n]*?(?:${body})`, flags);

const SWITCH = /@ts-|eslint|noqa|biome-ignore|type:\s*ignore|Suppress/;
const REASON_AFTER = /(?:@ts-ignore|@ts-nocheck|eslint-disable\S*|noqa|ignore)\b.*?(?:\s-{2,}\s|\s—\s|:\s)\s*\S+\s+\S+/;
const isCode = (f) => CODE.test(f);
export const isTest = (f) => TEST.test(f) && isCode(f);

export const TEXT_RULES = [
  {
    id: 'conflict-marker',
    message: '병합 충돌 표시가 남아 있습니다.',
    files: () => true,
    patterns: [/^(<{7}|>{7}) \S/],
    bad: ['<<<<<<< HEAD', '>>>>>>> feature/x'],
    good: ['=======', '<<<<<<<'],
  },
  {
    id: 'secret',
    message: '비밀 값으로 보입니다. 코드에서 지우고 새 값으로 바꾸세요. 커밋 기록에도 남아 있습니다.',
    files: () => true,
    patterns: [
      /\bAKIA[0-9A-Z]{16}\b/,
      /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
      /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
      /\bgithub_pat_[A-Za-z0-9_]{60,}\b/,
      /\bsk-(?:ant|proj|svcacct)-[A-Za-z0-9_-]{24,}/,
      /\bsk_live_[A-Za-z0-9]{20,}\b/,
      /\bxox[abprs]-[A-Za-z0-9-]{20,}/,
      /\bAIza[0-9A-Za-z_-]{35}\b/,
    ],
    bad: [`AKIA${'A1B2C3D4E5F6G7H8'}`, `-----BEGIN ${'RSA'} PRIVATE KEY-----`, `token: ghp_${'a'.repeat(36)}`],
    good: ['AKIA_EXAMPLE', 'ghp_xxx', 'sk-ant-...'],
  },
  {
    id: 'elided-code',
    message: '생략 표시나 흉내만 낸 구현이 남아 있습니다. 실제 코드를 쓰세요.',
    files: isCode,
    patterns: [
      comment(String.raw`(?:\.{3}|…)\s*(?:existing|rest of|remaining|other (?:code|methods|imports|fields)|same as (?:before|above)|기존|나머지|이하|생략)`),
      comment(String.raw`\b(?:existing code|rest of (?:the )?(?:code|file|function|implementation|component))\b[^\n]{0,20}(?:\.{3}|…|unchanged|remains|here|same)`),
      comment(String.raw`(?:기존|나머지|이하)\s*(?:코드|구현|로직|내용)\S*\s*(?:그대로|동일|생략|유지|\.{3}|…)`),
      comment(String.raw`\b(?:your|actual|real) (?:code|implementation|logic) (?:goes )?here\b`),
      comment(String.raw`\btodo:?\s*(?:implement|구현)`),
      comment(String.raw`\bin a real (?:app|application|implementation|project|system|scenario)\b`),
      comment(String.raw`\bplaceholder (?:implementation|logic|for now)\b`),
    ],
    bad: [
      '// ... existing code ...',
      '  // ... rest of the component',
      '# rest of the file unchanged',
      '/* 기존 코드 그대로 */',
      '// 나머지 로직 생략',
      '// TODO: implement',
      '// In a real app, this would call the API',
      '<!-- your code here -->',
      '-- ... 기존 함수들',
    ],
    good: [
      '// existing orders are merged by id',
      "const msg = '... existing code ...';",
      '// remaining seconds until the token expires',
      '// TODO(#120): retry with backoff',
      '# real implementation of the parser',
    ],
  },
  {
    id: 'warning-comment',
    message: '경고 주석 대신 타입, 실행 중 검사, 테스트, 린트 규칙으로 막고 주석은 지우세요.',
    files: isCode,
    skipFile: (text) => /generated|자동 생성|自動生成/i.test(text.slice(0, 600)),
    patterns: [
      new RegExp(String.raw`(?:${C})(?:[^\n]*?(?:[.;:!,—-]\s*|\bplease\s+))?(?:do not|don['’]t) (?:delete|remove(?! from)|change|modify|touch|edit(?! by hand)|rename|reorder|move)\b`, 'iu'),
      comment(String.raw`(?:지우지|삭제하지|수정하지|변경하지|바꾸지|건드리지|제거하지|추가하지|옮기지)\s*(?:마|말)`),
      comment(String.raw`(?:삭제|수정|변경|제거|이동)\s*(?:금지|하지\s*말)`),
      comment(String.raw`(?:바꾸|고치|지우|수정하|변경하|삭제하)기\s*전에[^\n]{0,20}(?:물어|확인|문의|상의)`),
      comment(String.raw`(?:消さ|削除し|変更し|触ら|修正し)ないで|(?:削除|変更|修正)禁止`),
    ],
    bad: [
      '// Do not remove this line',
      "# don't change the order",
      '// 지우지 마세요',
      ' * 순서 변경 금지',
      '// 바꾸기 전에 물어봐 주세요',
      '// 削除しないでください',
    ],
    good: [
      '// The API allows 60 requests per minute',
      "toast('삭제하지 마세요');",
      '// 변경된 항목만 저장한다',
      '// orders that do not change are skipped',
      "// Unknown error - log and don't remove subscription",
    ],
  },
  {
    id: 'silenced-checker',
    message: '검사를 통째로 껐습니다. 지적한 원인을 고치거나, 끌 규칙 하나만 이름으로 적고 까닭을 남기세요.',
    files: isCode,
    skipLine: (line, above) => REASON_AFTER.test(line) || (/^\s*(?:\/\/|#|\*|\/\*)/.test(above) && !SWITCH.test(above) && reasonIn(above.replace(/^\s*\*/, '//'))),
    patterns: [
      /@ts-(?:ignore|nocheck)\b/,
      /\/\*\s*eslint-disable\b/,
      /\beslint-disable(?:-next-line|-line)?\s*(?:\*\/|$)/,
      /\beslint-disable\b.*(?:exhaustive-deps|no-floating-promises|no-misused-promises|no-undef)\b/,
      /\bbiome-ignore-all\b/,
      /#\s*type:\s*ignore\s*(?:$|#)/,
      /#\s*noqa\s*$/,
      /#\s*(?:ruff:\s*noqa|mypy:\s*ignore-errors|pyright:\s*basic|pylint:\s*disable=all)/,
      /\bswiftlint:disable\s+all\b/,
      /@file:Suppress\s*\(/,
      /@SuppressWarnings\(\s*"all"\s*\)/,
      /#!\[allow\(/,
      /--!nocheck\b/,
    ],
    bad: ['// @ts-ignore', '/* eslint-disable */', '}, [id]); // eslint-disable-line react-hooks/exhaustive-deps', 'x = f()  # type: ignore', 'import a  # noqa', '@file:Suppress("UNUSED")', '#![allow(dead_code)]', '--!nocheck'],
    good: [
      '// @ts-expect-error legacy types',
      '// @ts-ignore -- the vendor types miss this overload',
      '// eslint-disable-next-line no-console',
      'import x  # noqa: E402',
      '@Suppress("DEPRECATION")',
      '#[derive(Debug)]',
      '--!strict',
    ],
  },
  {
    id: 'skipped-test',
    message: '꺼 두었거나 하나만 돌리는 테스트입니다. 고쳐서 켜거나 테스트를 지우세요.',
    files: isTest,
    patterns: [
      /^\s*(?:it|test|describe|context|suite)(?:\.\w+)*\.(?:only|skip)\(\s*['"`]/,
      /^\s*(?:fit|fdescribe|xit|xdescribe|xtest|xcontext)\(/,
      /^\s*@(?:Ignore|Disabled)\b/,
      /^\s*@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip)\b(?!if)/,
      /^\s*#\[ignore/,
      /\bskip:\s*(?:true\b|['"])/,
      /^\s*throw XCTSkip\(/,
    ],
    bad: ["it.only('x', () => {", "  describe.skip('y', () => {", 'xit("z", f)', '@Ignore', '@pytest.mark.skip(reason="x")', '#[ignore]', "testWidgets('a', f, skip: true);"],
    good: ["it('x', () => {", "test.skip(!process.env.LIVE, 'needs server')", '@pytest.mark.skipif(sys.platform == "win32", reason="x")'],
  },
  {
    id: 'swallowed-error-luau',
    message: 'pcall 결과를 버려 오류가 사라집니다. 성공 여부를 받아 처리하세요.',
    files: (f) => /\.luau?$/.test(f),
    patterns: [/^\s*x?pcall\(/],
    onlyNear: /\b\w*Async\b|\b(?:save|load|InvokeServer|InvokeClient)\b/i,
    bad: ['pcall(function() store:SetAsync(key, value) end)', '\tpcall(save, player)'],
    good: ['local ok, err = pcall(function()', 'if not pcall(save) then', 'pcall(step, 1)'],
  },
];

export function scanText(rule, file, text) {
  if (!rule.files(file) || rule.skipFile?.(text)) return [];
  const found = [];
  text.split(/\r?\n/).forEach((line, i, all) => {
    if (line.length < 1000 && rule.patterns.some((p) => p.test(line)) && !rule.skipLine?.(line, all[i - 1] ?? '') && (rule.onlyNear?.test(all.slice(i, i + 4).join('\n')) ?? true)) {
      found.push({ rule: rule.id, file, line: i + 1, message: rule.message });
    }
  });
  return found;
}

export function selfTest() {
  const failures = [];
  const name = { 'skipped-test': 'a.test.ts', 'swallowed-error-luau': 'a.luau' };
  for (const r of TEXT_RULES) {
    const file = name[r.id] ?? 'a.ts';
    for (const s of r.bad) if (scanText(r, file, s).length !== 1) failures.push(`${r.id}: 잡지 못함: ${s}`);
    for (const s of r.good) if (scanText(r, file, s).length !== 0) failures.push(`${r.id}: 잘못 잡음: ${s}`);
  }
  return failures;
}
