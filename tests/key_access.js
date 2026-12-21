/* FS Portal 376 (P0-01 실마리 접근 보안) — 포털 ↔ 실마리 연계 시험. 가명 합성 데이터만(실제 데이터·비밀번호 안 씀).
 * 실행: cd tests && npm ci && npx playwright install chromium && node key_access.js
 * 같은 출처(localhost)에 /fs-talk/ (포털 흉내: fs-talk index.html 의 silKeyStore·silPurge 와 같은 약속) 과
 * /sysmex-ts/ (app-src 그대로 + 합성 암호화 데이터) 를 띄워, 포털 안 iframe 으로 실마리를 연다.
 * 약속(두 저장소가 같아야 함): IndexedDB 'sysmex-ts-key' / 저장소 'k' / 열쇠 'cur' = {key(꺼낼 수 없음), salt, until, ok, by, fp},
 *                            BroadcastChannel 'sysmex-ts-key' {t:'revoke'}
 */
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto'), zlib = require('zlib');
const { chromium } = require('playwright');

const APP = path.join(__dirname, '..', 'app-src');
const appJs = fs.readFileSync(path.join(APP, 'js', 'app.js'), 'utf8');

/* 합성 잠금: 무작위 열쇠, gzip 뒤 AES-256-GCM (iv 12 + 암호문 + 태그) — 실제 배포본과 같은 모양 */
const KEY = crypto.randomBytes(32), SALT = crypto.randomBytes(16).toString('base64');
const seal = buf => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv); return Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]); };
const sealJson = o => seal(zlib.gzipSync(Buffer.from(JSON.stringify(o))));
const AUTH = { v: 1, iter: 1000, salt: SALT, gz: true, cipher: 'AES-256-GCM', verify: seal(Buffer.from('ok')).toString('base64') };
const DATA = {
  'devices.json.enc': sealJson({ v: 'test-1', period: '2026-01~2026-12', devices: [{ id: 'TST', name: 'TEST-장비', counts: { p1: 1, p2: 2 } }], hot: [] }),
  'search-index.json.enc': sealJson({ rows: [] }),
  '_auth.json': Buffer.from(JSON.stringify(AUTH))
};
const RAW_B64 = KEY.toString('base64');

/* 포털 흉내 — fs-talk index.html 376 의 silKeyStore(저장)·silPurge(회수)와 같은 약속만 쓴다 */
const PORTAL = `<!doctype html><meta charset="utf-8"><title>portal stub</title>
<div id="box"></div>
<script>
function db(){return new Promise((res,rej)=>{const q=indexedDB.open("sysmex-ts-key",1);q.onupgradeneeded=()=>q.result.createObjectStore("k");q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});}
async function ks(mode,val){const d=await db();return new Promise((res,rej)=>{const t=d.transaction("k",mode==="get"?"readonly":"readwrite"),s=t.objectStore("k");const q=mode==="get"?s.get("cur"):mode==="put"?s.put(val,"cur"):s.delete("cur");q.onsuccess=()=>{d.close();res(q.result);};q.onerror=()=>rej(q.error);});}
const b64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
window.P={
  async put(raw,salt,until){const key=await crypto.subtle.importKey("raw",b64(raw),"AES-GCM",false,["decrypt"]);await ks("put",{key,salt,until,ok:Date.now(),by:"portal",fp:"test"});},
  async revoke(){await ks("del");localStorage.removeItem("sysmex-ts-key");const bc=new BroadcastChannel("sysmex-ts-key");bc.postMessage({t:"revoke",why:"test"});bc.close();},
  async dropSilently(){await ks("del");},
  open(){const f=document.createElement("iframe");f.id="sil";f.src="/sysmex-ts/index.html";f.style.width="390px";f.style.height="800px";document.getElementById("box").appendChild(f);},
  frame(){return document.getElementById("sil").contentWindow;}
};
</script>`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.enc': 'application/octet-stream' };
let pass = 0, fail = 0, SLOW_INDEX = 0, SW_SLOW = 0;   // SW_SLOW: 서비스워커 시험의 장비 자료 응답 지연   // SLOW_INDEX: 검색 목록 응답을 늦춰 「받는 중」을 만든다
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  /* 약속 이름이 코드에 그대로 있는지 */
  ok(/var KEY_DB = 'sysmex-ts-key', KEY_BC = 'sysmex-ts-key';/.test(appJs), 'app.js 약속 이름(KEY_DB·KEY_BC) = 포털과 같음');
  ok(!/function rememberKey/.test(appJs) && !/localStorage\.setItem\(KEY_STORE/.test(appJs), 'app.js 는 열쇠를 localStorage 에 쓰지 않음');

  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/fs-talk/' || u === '/fs-talk/index.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(PORTAL); }
    if (u.startsWith('/sysmex-ts/data/')) { const k = u.slice('/sysmex-ts/data/'.length); if (DATA[k]) { const send = () => { res.writeHead(200, { 'content-type': TYPES[path.extname(k)] || 'application/octet-stream' }); res.end(DATA[k]); }; return k === 'search-index.json.enc' && SLOW_INDEX ? setTimeout(send, SLOW_INDEX) : send(); } }
    /* 서비스워커 시험: 배포본(저장소 루트)의 sw.js·화면 파일 + 합성 자료만. 실제 data/*.enc 는 내보내지 않는다 */
    if (u === '/swroot/swtest.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end('<!doctype html><meta charset="utf-8"><title>sw test</title>'); }
    if (u.startsWith('/swroot/data/')) {
      const k = u.slice('/swroot/data/'.length), body = DATA[k] || (k === 'device/TST.json.enc' ? sealJson({ synthetic: true }) : null);
      if (!body) { res.writeHead(404); return res.end(); }
      return setTimeout(() => { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(body); }, k === 'device/TST.json.enc' ? SW_SLOW : 0);
    }
    if (u.startsWith('/swroot/')) {
      const ROOT = path.join(__dirname, '..'), f = path.join(ROOT, path.normalize(u.slice('/swroot/'.length) || 'index.html'));
      if (f.startsWith(ROOT) && !f.startsWith(path.join(ROOT, 'data')) && !f.startsWith(path.join(ROOT, 'tests')) && fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); return res.end(fs.readFileSync(f)); }
      res.writeHead(404); return res.end();
    }
    if (u.startsWith('/sysmex-ts/')) {
      const f = path.join(APP, path.normalize(u.slice('/sysmex-ts/'.length) || 'index.html'));
      if (f.startsWith(APP) && fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); return res.end(fs.readFileSync(f)); }
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const br = await chromium.launch();

  const errs = [];
  const newPortal = async (fixedTime) => {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 } });
    if (fixedTime) await ctx.clock.setFixedTime(new Date(fixedTime));   // 날짜에 따라 달라지는 시나리오는 시계를 고정(Codex 검토 P2)
    await ctx.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.goto(base + '/fs-talk/');
    return { ctx, p };
  };
  const sil = async p => { for (const f of p.frames()) if (/\/sysmex-ts\//.test(f.url())) return f; return null; };
  const waitState = async (p, want, ms = 8000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      const f = await sil(p);
      if (f) { try { const s = await f.evaluate(() => ({ locked: document.body.classList.contains('locked'), home: !!document.querySelector('.dev'), text: (document.querySelector('#view') || document.body).innerText.slice(0, 120) })); if (want(s)) return s; } catch (e) {} }
      await sleep(150);
    }
    const f = await sil(p); return f ? f.evaluate(() => ({ locked: document.body.classList.contains('locked'), home: !!document.querySelector('.dev'), text: (document.querySelector('#view') || document.body).innerText.slice(0, 120) })).catch(() => null) : null;
  };

  console.log('① 승인 직원 — 포털이 넣은 열쇠로 비밀번호 없이 열림');
  let { ctx, p } = await newPortal();
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  let s = await waitState(p, x => x && x.home);
  ok(s && s.home && !s.locked, '홈(장비 목록) 표시');
  let f = await sil(p);
  ok(await f.evaluate(async () => { try { await crypto.subtle.exportKey('raw', KEY); return false; } catch (e) { return true; } }), '앱 메모리의 열쇠도 꺼낼 수 없음');
  ok(await f.evaluate(() => localStorage.getItem('sysmex-ts-key') === null), 'localStorage 에 열쇠 원문 없음');

  console.log('② 승인 취소·열쇠 회수 — 열린 화면이 바로 잠김');
  await f.evaluate(async () => {   // sw.js 와 같은 배치: 암호문 캐시 + 앱 화면 캐시(설치 때 devices·search-index 도 들어감)
    await caches.open('ts-data-test');
    const sh = await caches.open('ts-shell-test'), b = location.origin + '/sysmex-ts/';
    await sh.put(new Request(b + 'index.html'), new Response('shell'));
    await sh.put(new Request(b + 'data/devices.json.enc'), new Response('enc'));
    await sh.put(new Request(b + 'data/search-index.json.enc'), new Response('enc'));
  });
  await p.evaluate(() => window.P.revoke());
  s = await waitState(p, x => x && x.locked);
  ok(s && s.locked && !s.home, '잠금 화면으로 바뀜(장비 목록 사라짐)');
  s = await waitState(p, x => x && x.locked && !/잠겼습니다/.test(x.text), 6000);   // 캐시를 지운 뒤 새로 열릴 때까지 기다린다(CI 에서는 새로 열기가 빨라 그 사이 evaluate 가 끊겼음)
  f = await sil(p);
  ok(s && await f.evaluate(() => KEY === null && META === null), '메모리의 열쇠·풀린 데이터 비움(새로 열림)');
  const cs = await f.evaluate(() => caches.keys());
  ok(!cs.includes('ts-data-test') && cs.includes('ts-shell-test'), '암호문 캐시(ts-data-*)는 지우고 앱 화면 캐시는 남김');
  const shk = await f.evaluate(async () => (await (await caches.open('ts-shell-test')).keys()).map(r => new URL(r.url).pathname));
  ok(shk.includes('/sysmex-ts/index.html') && !shk.some(u => /\/data\//.test(u)), '앱 화면 캐시 안의 암호문(/data/)도 지움, 화면 파일은 그대로 (Codex 재검토)');
  await ctx.close();

  console.log('②-2 캐시 지우기가 멈춰도 — 알림을 받는 즉시 화면·메모리를 비움');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.home);
  f = await sil(p);
  await f.evaluate(() => { document.getElementById('title').textContent = '합성 Error 이름'; document.getElementById('sub').textContent = '합성 장비 · 주요 Error'; });   // Error 화면을 연 상태(합성 값)
  await f.evaluate(() => { caches.keys = () => new Promise(() => {}); CBOX = { cases: [{ t: '합성 사례' }] }; PM = { items: [{ group: '합성' }] }; FB_CTX = { dev: 'TST', en: 'E1' }; });   // CacheStorage 가 멈춘 상황 + 사례·PM 을 연 뒤(합성 값)
  await p.evaluate(() => window.P.revoke());   // 열쇠 삭제 + 알림
  await sleep(300);
  const st2 = await f.evaluate(() => ({ key: KEY === null, meta: META === null, idx: INDEX === null, home: !!document.querySelector('.dev'), locked: document.body.classList.contains('locked'), other: CBOX === null && PM === null && FB_CTX === null }));
  ok(st2.key && st2.meta && st2.idx && !st2.home && st2.locked, '0.3초 안에 열쇠·풀린 데이터·장비 목록 비움(새로 열기 전)');
  ok(st2.other, '따로 붙든 사례 묶음(CBOX)·PM 체크리스트(PM)·의견 대상(FB_CTX)도 비움');
  const hd = await f.evaluate(() => ({ t: document.getElementById('title').textContent, s: document.getElementById('sub').textContent }));
  ok(!/합성/.test(hd.t + hd.s) && /실마리/.test(hd.t), '머리말의 Error·장비 이름도 앱 이름으로 되돌림 (Codex 재검토)');
  await f.evaluate(() => { location.hash = '#/d/TST'; });
  await sleep(200);
  ok(await f.evaluate(() => !document.querySelector('.dev') && document.body.classList.contains('locked')), '잠긴 뒤 화면 이동(주소 #)으로도 데이터가 다시 그려지지 않음');
  s = await waitState(p, x => x && x.locked && !/잠겼습니다/.test(x.text), 6000);
  ok(s && s.locked, '캐시 지우기가 멈춰도 3초 뒤 새로 열려 잠금 화면');
  await ctx.close();

  console.log('②-3 검색 목록을 받는 중에 회수 — 다 받은 뒤에도 채우지 않음 (Codex 검토)');
  SLOW_INDEX = 1500;
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.home);
  f = await sil(p);
  await f.evaluate(() => { caches.keys = () => new Promise(() => {}); });   // 새로 열기를 3초 늦춤(캐시 정리가 멈춘 상황)
  ok(await f.evaluate(() => INDEX === null), '시작 직후 — 검색 목록은 아직 받는 중');
  await p.evaluate(() => window.P.revoke());
  await sleep(1900);   // 검색 목록 응답(1.5초) 뒤, 새로 열기(3초) 전
  const st3 = await f.evaluate(() => ({ idx: INDEX, home: !!document.querySelector('.dev'), lockMsg: /실마리가 잠겼습니다/.test(document.body.innerText) }));
  ok(st3.idx === null && !st3.home && st3.lockMsg, '응답이 늦게 와도 검색 목록을 채우지 않고 잠금 화면 유지');
  SLOW_INDEX = 0;
  await ctx.close();

  console.log('②-4 열쇠를 확인하는 중에 회수 — 확인이 끝나도 열쇠를 받지 않음 (Codex 재검토)');
  ({ ctx, p } = await newPortal());
  await ctx.addInitScript(() => {
    if (!/\/sysmex-ts\//.test(location.pathname)) return;
    const dec = crypto.subtle.decrypt.bind(crypto.subtle); let first = true;
    crypto.subtle.decrypt = (...a) => { if (first) { first = false; return new Promise(r => setTimeout(r, 1200)).then(() => dec(...a)); } return dec(...a); };   // 첫 확인(verify)을 1.2초 늦춤
    caches.keys = () => new Promise(() => {});   // 새로 열기를 3초 늦춤
  });
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  await sleep(400);
  await p.evaluate(() => window.P.revoke());
  await sleep(1600);   // 확인(1.2초)이 끝난 뒤, 새로 열기(3초) 전
  f = await sil(p);
  const st4 = await f.evaluate(() => ({ key: KEY === null, home: !!document.querySelector('.dev'), locked: document.body.classList.contains('locked') }));
  ok(st4.key && !st4.home && st4.locked, '확인이 늦게 끝나도 열쇠·화면을 열지 않고 잠금 유지');
  await ctx.close();

  console.log('②-5 도면 전체 화면을 연 채로 회수 — 도면 창도 바로 닫힘 (Codex 재검토)');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.home);
  f = await sil(p);
  await f.evaluate(() => {
    caches.keys = () => new Promise(() => {});   // 새로 열기를 3초 늦춰 그 전 상태를 본다
    const w = document.createElement('div');   // 합성 도면 조각(1×1 PNG)
    w.innerHTML = '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=">';
    document.querySelector('#view').appendChild(w);
    diagOpen(w);
  });
  ok(await f.evaluate(() => !!document.querySelector('#dv.on') && document.documentElement.classList.contains('dvlock')), '(준비) 도면 전체 화면이 열림');
  await p.evaluate(() => window.P.revoke());
  await sleep(300);
  const st5 = await f.evaluate(() => ({ dv: !!document.getElementById('dv'), lock: document.documentElement.classList.contains('dvlock'), DVnull: DV === null, locked: document.body.classList.contains('locked') }));
  ok(!st5.dv && !st5.lock && st5.DVnull && st5.locked, '0.3초 안에 도면 창을 지우고 잠금 화면(새로 열기 전)');
  ok(await f.evaluate(() => { diagOpen(document.querySelector('#view') || document.body); return !document.getElementById('dv'); }), '잠긴 뒤에는 도면 창을 다시 열지 않음');
  await ctx.close();

  console.log('②-6 서비스워커가 받는 중에 회수 — 받기가 늦게 끝나도 암호문을 캐시에 다시 쓰지 않음 (Codex 재검토)');
  {
    const c6 = await br.newContext();
    await c6.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const q = await c6.newPage(); q.on('pageerror', e => errs.push(e.message));
    await q.goto(base + '/swroot/swtest.html');
    await q.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; });
    await q.reload();
    await q.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
    const dataKeys = () => q.evaluate(async () => { const out = []; for (const k of await caches.keys()) { if (!/^ts-/.test(k)) continue; for (const r of await (await caches.open(k)).keys()) if (/\/data\//.test(new URL(r.url).pathname)) out.push(k + ' ' + new URL(r.url).pathname); } return out; });
    await q.evaluate(() => fetch('data/device/TST.json.enc').then(r => r.arrayBuffer())); await sleep(400);
    const before = await dataKeys();
    ok(before.some(x => /device\/TST/.test(x)) && before.some(x => /search-index/.test(x)), '(준비) 서비스워커가 암호문을 캐시에 넣음(설치 때 2개 + 받은 장비 자료)');
    SW_SLOW = 1500;
    const r6 = await q.evaluate(async () => {
      const pending = fetch('data/device/TST.json.enc?late=1').then(r => r.arrayBuffer()).then(() => 'done', e => 'err');
      await new Promise(r => setTimeout(r, 300));
      const purged = new Promise(r => navigator.serviceWorker.addEventListener('message', ev => { if (ev.data && ev.data.type === 'PURGED') r(true); }));
      navigator.serviceWorker.controller.postMessage({ type: 'PURGE_DATA' });
      const ok1 = await Promise.race([purged, new Promise(r => setTimeout(() => r(false), 3000))]);
      return { ok1, late: await pending };
    });
    await sleep(600); SW_SLOW = 0;
    const after = await dataKeys();
    ok(r6.ok1 && r6.late === 'done' && after.length === 0, '회수 뒤 늦게 끝난 받기도 캐시에 남지 않음(앱 화면 캐시 안 /data/ 포함)' + (after.length ? ': ' + after.join(', ') : ''));
    ok(await q.evaluate(async () => { for (const k of await caches.keys()) if (/^ts-shell-/.test(k)) { const ps = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname); return ps.some(x => /index\.html$|\/$/.test(x)); } return false; }), '앱 화면 파일 캐시는 그대로');
    await c6.close();
  }

  console.log('③ 기한 지남(연결이 끊긴 뒤 30분 — 오프라인 유예 없음) — 열리지 않음');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() - 1000), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.locked, 4000);
  ok(s && s.locked && !s.home, '기한 지난 열쇠 → 잠금');
  await ctx.close();

  console.log('④ 열린 채로 열쇠가 사라짐(알림을 놓침) — 화면으로 돌아올 때 다시 확인해 잠금');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.home);
  await p.evaluate(() => window.P.dropSilently());
  f = await sil(p);
  await f.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  s = await waitState(p, x => x && x.locked);
  ok(s && s.locked, 'visibilitychange 다시 확인 → 잠금');
  await ctx.close();

  console.log('⑤ 비밀번호를 바꿈(salt 다름) — 예전 열쇠로 열리지 않음');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw]) => window.P.put(raw, 'b3RoZXItc2FsdA==', Date.now() + 30 * 60e3), [RAW_B64]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.locked, 4000);
  ok(s && s.locked && !s.home, 'salt 다름 → 잠금');
  await ctx.close();

  console.log('⑥ 포털 376 이전(예전 자리 localStorage) — 넘어가는 동안 계속 열림 (시계 2026-12-25 고정)');
  ({ ctx, p } = await newPortal('2026-12-25T03:00:00Z'));
  await p.evaluate(([raw, salt]) => localStorage.setItem('sysmex-ts-key', JSON.stringify({ k: raw, until: Date.now() + 30 * 864e5, salt, by: 'portal' })), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.home);
  ok(s && s.home, '예전 자리 열쇠로 열림(호환)');
  await ctx.close();

  console.log('⑥-3 새 자리 기록의 기한이 지남 + 예전 자리 열쇠는 남음 — 예전 자리로 넘어가 열리지 않음 (Codex 재검토)');
  ({ ctx, p } = await newPortal('2026-12-25T03:00:00Z'));
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() - 1000), [RAW_B64, SALT]);   // 새 자리: 기한 지남
  await p.evaluate(([raw, salt]) => localStorage.setItem('sysmex-ts-key', JSON.stringify({ k: raw, until: Date.now() + 30 * 864e5, salt, by: 'portal' })), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.locked, 5000);
  ok(s && s.locked && !s.home, '새 자리 기록이 지났으면 예전 자리 열쇠가 있어도 열지 않음');
  ok(await p.evaluate(() => localStorage.getItem('sysmex-ts-key') === null), '남은 예전 자리 열쇠도 지움');
  await ctx.close();

  console.log('⑥-2 마감 뒤(시계 2027-01-02 고정) — 예전 자리 열쇠로 열리지 않음');
  ({ ctx, p } = await newPortal('2027-01-02T03:00:00Z'));
  await p.evaluate(([raw, salt]) => localStorage.setItem('sysmex-ts-key', JSON.stringify({ k: raw, until: Date.now() + 30 * 864e5, salt, by: 'portal' })), [RAW_B64, SALT]);
  await p.evaluate(() => window.P.open());
  s = await waitState(p, x => x && x.locked, 4000);
  ok(s && s.locked && !s.home, '2026-12-31 이 지나면 예전 자리 열쇠를 읽지 않음');
  await ctx.close();

  console.log('⑦ 포털 밖(주소로 바로) — 열쇠가 있어도 열지 않음');
  ({ ctx, p } = await newPortal());
  await p.evaluate(([raw, salt]) => window.P.put(raw, salt, Date.now() + 30 * 60e3), [RAW_B64, SALT]);
  await p.goto(base + '/sysmex-ts/index.html');
  await sleep(1200);
  const txt = await p.evaluate(() => document.body.innerText);
  ok(/FS Portal에서 열어 주세요/.test(txt) && !(await p.evaluate(() => !!document.querySelector('.dev'))), '「FS Portal에서 열어 주세요」만 표시');
  await ctx.close();

  ok(errs.length === 0, '페이지 오류 없음' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await br.close(); srv.close();
  console.log('\nkey_access: 통과 ' + pass + ' · 실패 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
