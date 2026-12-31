/* eslint-disable */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { probe } from './lib/ui-probe.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
};

export function serve(dir, base = '/') {
  const root = resolve(dir);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!path.startsWith(base)) return res.writeHead(404).end();
    let file = join(root, path.slice(base.length));
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      file = join(root, 'index.html');
      if (extname(path) || !existsSync(file)) return res.writeHead(404).end();
    }
    res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() })));
}

async function start(root, ui) {
  if (ui.static) {
    const dir = join(root, ui.static);
    if (!existsSync(join(dir, 'index.html'))) throw new Error(`${ui.static}/index.html이 없습니다. 먼저 빌드해 주세요${ui.build ? `: ${ui.build}` : '.'}`);
    return serve(dir, ui.base);
  }
  const child = spawn(ui.start, { cwd: root, shell: true, stdio: 'inherit', detached: process.platform !== 'win32' });
  const stop = () => (process.platform === 'win32' ? child.kill() : process.kill(-child.pid));
  const url = `http://127.0.0.1:${ui.port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`화면 서버가 ${child.exitCode}로 끝났습니다: ${ui.start}`);
    if (await fetch(url).then(() => true, () => false)) return { url, stop };
    await sleep(1000);
  }
  stop();
  throw new Error(`120초 안에 ${url}이 열리지 않았습니다.`);
}

async function visit(browser, origin, ui, route, viewport, shotPath) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: viewport.colorScheme ?? 'light',
    locale: ui.locale ?? 'ko-KR',
    timezoneId: ui.timezone ?? 'Asia/Seoul',
    reducedMotion: 'reduce',
    serviceWorkers: ui.mock ? 'block' : 'allow',
  });
  if (ui.mock) await context.addInitScript(() => delete Navigator.prototype.serviceWorker);
  const found = [];
  const add = (check, detail) => found.push({ check, detail });
  const quiet = (ui.ignoreConsole ?? []).map((p) => new RegExp(p));

  const storage = route.storage ?? ui.storage;
  if (storage) {
    await context.addInitScript((items) => {
      for (const [k, v] of Object.entries(items)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    }, storage);
  }
  for (const m of [...(ui.mock ?? [])].reverse()) {
    await context.route(m.url, (r) =>
      !m.method || m.method === r.request().method()
        ? r.fulfill({ status: m.status ?? 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(m.json ?? {}) })
        : r.fallback());
  }

  const page = await context.newPage();
  if (ui.now) await page.clock.setFixedTime(new Date(ui.now));
  page.on('pageerror', (e) => add('page-error', e.message.split('\n')[0]));
  page.on('console', (m) => {
    const text = m.text();
    if (m.type() === 'error' && !text.startsWith('Failed to load resource') && !quiet.some((q) => q.test(text))) add('console-error', text.split('\n')[0].slice(0, 200));
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(origin)) add('request-failed', `${r.status()} ${new URL(r.url()).pathname}`);
  });

  const base = (ui.base ?? '/').replace(/\/$/, '');
  await page.goto(origin + base + route.path, { waitUntil: 'load', timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch((e) => {
    if (e.name !== 'TimeoutError') throw e;
  });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (route.see) {
    const seen = await page.getByText(route.see).first().waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, (e) => {
      if (e.name !== 'TimeoutError') throw e;
      return false;
    });
    if (!seen) add('missing-text', `"${route.see}"가 보이지 않음`);
  }
  await page.waitForTimeout(ui.settle ?? 500);

  const landed = new URL(page.url()).pathname;
  const expected = base + (route.landsOn ?? route.path.split(/[?#]/)[0]);
  if (landed.replace(/\/$/, '') !== expected.replace(/\/$/, '')) add('redirected', `${expected} 대신 ${landed}`);

  found.push(...(await page.evaluate(probe)));
  await page.evaluate(AXE);
  const violations = await page.evaluate(() => axe.run(document, { resultTypes: ['violations'] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.flat().join(' ')) }))));
  for (const v of violations.filter((x) => ['critical', 'serious'].includes(x.impact))) {
    for (const n of v.nodes) add(`a11y-${v.id}`, n.slice(0, 160));
  }
  await takePicture(page, shotPath);
  await context.close();
  return found;
}

async function takePicture(page, path) {
  for (const fullPage of [true, false]) {
    const failure = await page.screenshot({ path, fullPage, timeout: 15_000 }).then(() => null, (e) => e);
    if (!failure) return;
    if (failure.name !== 'TimeoutError') throw failure;
  }
  console.log(`화면이 계속 움직여 사진을 남기지 못했습니다: ${page.url()}`);
}

async function runApp(root, out, ui) {
  const server = await start(root, ui);
  const browser = await chromium.launch();
  const findings = [];
  try {
    for (const raw of ui.routes) {
      const route = typeof raw === 'string' ? { path: raw } : raw;
      for (const viewport of ui.viewports) {
        const at = `${ui.name}${route.path}@${viewport.name}`;
        const shot = `${at.replace(/[^\w@-]+/g, '_')}.png`;
        const found = await visit(browser, server.url, ui, route, viewport, join(out, shot));
        console.log(`${at}: 문제 ${found.length}건`);
        findings.push(...found.map((f) => ({ rule: f.check, file: at, message: f.detail })));
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  return findings;
}

export async function runUi(root, guardDir, apps) {
  const out = join(guardDir, 'out');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const findings = [];
  for (const app of apps) findings.push(...(await runApp(root, out, app)));
  writeFileSync(join(out, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`);
  return findings;
}

export async function selfTestUi(guardDir) {
  const expected = ['page-error', 'console-error', 'request-failed', 'broken-image', 'raw-text', 'clipped-text', 'overflow-x', 'a11y-color-contrast', 'a11y-button-name', 'redirected', 'missing-text', 'blank'];
  const viewports = [{ name: 'phone', width: 390, height: 844 }];
  const server = await serve(join(guardDir, 'ui-fixtures'));
  const browser = await chromium.launch();
  const dir = join(guardDir, 'out');
  mkdirSync(dir, { recursive: true });
  const at = (path, extra, ui = {}) => visit(browser, server.url, ui, { path, ...extra }, viewports[0], join(dir, 'self-test.png'));
  try {
    const broken = [
      ...(await at('/broken.html')),
      ...(await at('/moved.html', { see: '이 글은 없음' })),
      ...(await at('/blank.html')),
    ].map((f) => f.check);
    const clean = [
      ...(await at('/clean.html', { see: '정상 화면' })),
      ...(await at('/clean.html', { see: '2001. 2. 3.' }, { now: '2001-02-03T12:00:00+09:00' })),
    ];
    const missed = expected.filter((e) => !broken.includes(e));
    missed.forEach((m) => console.log(`잡지 못함: ${m}`));
    clean.forEach((c) => console.log(`잘못 잡음: ${c.check} ${c.detail}`));
    const ok = !missed.length && !clean.length;
    console.log(ok ? `화면 검사 시험 통과: 고장 ${expected.length}종을 모두 잡고 정상 화면은 통과시킴` : '화면 검사 시험 실패');
    return ok ? 0 : 1;
  } finally {
    await browser.close();
    server.stop();
    rmSync(join(dir, 'self-test.png'), { force: true });
  }
}
