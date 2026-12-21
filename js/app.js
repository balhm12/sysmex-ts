/* 실마리 (Sysmex TS Guide) — Mobile (Phase 1)
 *
 * 원칙
 *  · 데이터는 build_mobile.py 가 만든 JSON 만 읽는다. UI 는 통계를 만들지 않는다.
 *  · 전체 Error 상세를 미리 DOM 에 만들지 않는다. 선택한 것만 렌더한다.
 *  · CRM(현장)과 S/M(공식)은 섹션·색·배지를 달리해 절대 섞지 않는다.
 *  · Interactive 분기는 Phase 2 이후. 여기서는 steps[] 를 체크리스트로만 보여 준다.
 *  · 호스팅 경로를 코드에 넣지 않는다 (전부 상대 경로).
 */
'use strict';

var DATA = 'data/';
var META = null;              // devices.json
var INDEX = null;             // search-index.json (rows) — 첫 화면 뒤에 읽는다
var INDEXP = null;
var CACHE = {};               // device/<id>.json 1회 로드 후 보관
var CASES = {};               // cases/<id>.json — "더 보기" 를 눌렀을 때만 받는다
var CBOX = null;              // 지금 화면에 열려 있는 사례 묶음 (필터용)
var RECENT_KEY = 'sysmex-ts-recent';

var $ = function (s, r) { return (r || document).querySelector(s); };
var SW = null;                // Service Worker 등록 결과
var view = $('#view'), qEl = $('#q'), qx = $('#qx'), backEl = $('#back'),
    homeEl = $('#home');
var titleEl = $('#title'), subEl = $('#sub'), boot = $('#boot');
var fabEl = $('#fab'), fabHomeEl = $('#fabHome');

/* ── 떠 있는 단추 ────────────────────────────────────────
   머리글은 위에 붙어 있지만, 긴 에러는 한참 내려가야 해서 다시 올라오는 것이
   일이었다 (현장 지적 2026-08-25). 조금 내려가면 오른쪽 아래에 나타난다.
   맨 위에서는 머리글에 같은 것이 이미 있으므로 감춰 둔다. */
var FAB_AT = 220;              // 이만큼 내려가면 나타난다 (px)
function fabSync() {
  if (!fabEl) return;
  var home = (location.hash === '' || location.hash === '#/' || location.hash === '#');
  // 홈에서는 '홈' 단추가 갈 데가 없다 — 검색만 남긴다
  if (fabHomeEl) fabHomeEl.hidden = home;
  fabEl.hidden = (window.pageYOffset || document.documentElement.scrollTop || 0) < FAB_AT;
}
window.addEventListener('scroll', fabSync, { passive: true });
window.addEventListener('resize', fabSync);
if (fabEl) {
  $('#fabSearch').addEventListener('click', function () {
    window.scrollTo(0, 0);
    qEl.focus();
  });
  fabHomeEl.addEventListener('click', function () { go(''); window.scrollTo(0, 0); });
}

/* ── 유틸 ─────────────────────────────────────────── */
function esc(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
/* 데이터에 허용하는 태그는 <b> 와 두 종류의 표시용 태그뿐이다.
   나머지는 전부 이스케이프한다 — 화이트리스트 방식이라 새 태그가 섞여도 안전하다. */
function rich(t) {
  return esc(t)
    // esc() 가 따옴표까지 &quot; 로 바꾸므로 그 형태로 되돌린다
    .replace(/&lt;b class=&quot;ok&quot;&gt;/g, '<b class="ok">')
    .replace(/&lt;b class=&quot;low&quot;&gt;/g, '<b class="low">')
    .replace(/&lt;span class=&quot;procsec&quot;&gt;/g, '<span class="procsec">')
    .replace(/&lt;span class=&quot;dim&quot;&gt;/g, '<span class="dim">')
    .replace(/&lt;\/span&gt;/g, '</span>')
    .replace(/&lt;b&gt;/g, '<b>').replace(/&lt;\/b&gt;/g, '</b>');
}
function num(n) { return (n || 0).toLocaleString('ko-KR'); }

function unzipB64(b64) {
  // gzip 을 base64 로 넣어 둔 블록을 푼다 (단일 파일 빌드 전용)
  var bin = atob(b64), n = bin.length, buf = new Uint8Array(n), i;
  for (i = 0; i < n; i++) buf[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') {
    return Promise.reject(new Error('이 브라우저는 압축 해제를 지원하지 않습니다'));
  }
  var ds = new DecompressionStream('gzip');
  var stream = new Blob([buf]).stream().pipeThrough(ds);
  return new Response(stream).json();
}

/* ── 잠금 ─────────────────────────────────────────────
   정적 호스팅에는 서버가 없다. 화면만 가리는 비밀번호는 파일을 직접 받으면
   그냥 뚫리므로, 데이터 자체를 잠가 두고 여기서 푼다.
   비밀번호 → PBKDF2 → 키. 키는 서버로 나가지 않는다. */
var AUTH = null;          // _auth.json (salt·반복수·확인용 조각). 없으면 잠그지 않은 빌드
var KEY = null;           // CryptoKey — 이 화면에서만 산다
var KEY_STORE = 'sysmex-ts-key';

function b64buf(s) {
  var bin = atob(s), n = bin.length, b = new Uint8Array(n), i;
  for (i = 0; i < n; i++) b[i] = bin.charCodeAt(i);
  return b;
}
function bufb64(b) {
  var s = '', a = new Uint8Array(b), i;
  for (i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s);
}

function deriveKey(pw) {
  var enc = new TextEncoder();
  return crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey'])
    .then(function (base) {
      return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: b64buf(AUTH.salt), iterations: AUTH.iter, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
}

function openSealed(key, buf) {
  var a = new Uint8Array(buf);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.slice(0, 12) }, key, a.slice(12));
}

function checkKey(key) {
  return openSealed(key, b64buf(AUTH.verify).buffer)
    .then(function () { return true; }, function () { return false; });
}

/* 2026-12-21 (FS Portal 376 · P0-01 실마리 접근 보안): 열쇠는 포털이 넣어 준다.
   저장 자리 = IndexedDB 'sysmex-ts-key' / 저장소 'k' / 열쇠 'cur' = {key: CryptoKey(꺼낼 수 없음), salt, until, ok, by, fp}
   (fs-talk index.html 의 SIL_DB·silKeyStore 와 같은 이름 — 같은 출처라 함께 쓴다). until = 포털이 마지막으로 온라인에서 승인을 확인한 때 + 30분(오프라인 유예 없음 — 연결돼 있으면 포털이 10분마다 이어 간다).
   포털이 승인 취소·열쇠 회수를 알리면(BroadcastChannel 'sysmex-ts-key' {t:'revoke'}) 이 화면은 바로 잠기고 풀린 데이터·암호문 캐시를 지운다.
   예전 자리(localStorage 'sysmex-ts-key')는 포털이 아직 376 이전이거나 IndexedDB 를 못 쓸 때만 읽는다 — 이 앱은 열쇠를 쓰지 않는다. */
var KEY_DB = 'sysmex-ts-key', KEY_BC = 'sysmex-ts-key';
var LEGACY_UNTIL = Date.UTC(2027, 0, 1);   // 예전 자리(localStorage 30일 원문) 읽기 마감 — 포털 376 배포 뒤 열흘
function keyDb() {
  return new Promise(function (res, rej) {
    if (!window.indexedDB) { rej(new Error('no idb')); return; }
    var q = indexedDB.open(KEY_DB, 1);
    q.onupgradeneeded = function () { try { q.result.createObjectStore('k'); } catch (e) { /* 이미 있음 */ } };
    q.onsuccess = function () { res(q.result); };
    q.onerror = function () { rej(q.error); };
    q.onblocked = function () { rej(new Error('idb blocked')); };
  });
}
function keyStore(mode) {
  return keyDb().then(function (db) {
    return new Promise(function (res, rej) {
      var t = db.transaction('k', mode === 'get' ? 'readonly' : 'readwrite'), st = t.objectStore('k');
      var q = mode === 'get' ? st.get('cur') : st.delete('cur');
      q.onsuccess = function () { res(q.result); };
      q.onerror = function () { rej(q.error); };
    }).then(function (v) { try { db.close(); } catch (e) {} return v; },
            function (e) { try { db.close(); } catch (x) {} throw e; });
  });
}

/* 이 기기에 유효한 열쇠가 있으면 CryptoKey, 없으면 null (Promise) */
function recallKey() {
  return keyStore('get').catch(function () { return null; }).then(function (r) {
    if (r && r.key && r.until > Date.now() && r.salt === AUTH.salt) return r.key;   // 비밀번호가 바뀌면 salt 가 바뀐다
    // 새 자리(IndexedDB)에 기록이 있으면 그것이 기준 — 기한이 지났거나 맞지 않으면 예전 자리로 넘어가지 않는다(Codex 재검토)
    if (r) { try { localStorage.removeItem(KEY_STORE); } catch (e) { /* 무시 */ } return null; }
    // 예전 자리: 포털 376 이 퍼지는 동안, 아직 새 자리로 옮기지 않은 기기만(오프라인 유예 없음 결정 — 2026-12-31 이 지나면 읽지 않는다)
    if (Date.now() >= LEGACY_UNTIL) return null;
    var s;
    try { s = JSON.parse(localStorage.getItem(KEY_STORE) || 'null'); } catch (e) { s = null; }
    if (!s || !s.k || s.until < Date.now() || s.salt !== AUTH.salt) return null;
    return crypto.subtle.importKey('raw', b64buf(s.k), 'AES-GCM', false, ['decrypt']);
  });
}

function forgetKey() {
  try { localStorage.removeItem(KEY_STORE); } catch (e) { /* 무시 */ }
  return keyStore('del').catch(function () {});   // 맞지 않는 열쇠 — 포털이 다음에 열 때 다시 넣는다
}

/* 열쇠가 회수·만료되면 바로 잠근다. 풀린 데이터와 화면은 **그 자리에서**(동기) 비우고 화면 이동을 막는다 —
   캐시 지우기·새로 열기는 그 뒤의 정리라서 느리거나 멈춰도 잠금이 늦어지지 않는다(Codex 검토 P1, 2026-12-21). */
var locking = false;
function lockNow() {
  if (locking) return;
  locking = true;
  KEY = null; META = null; INDEX = null; INDEXP = null; CACHE = {}; CASES = {};
  CBOX = null; PM = null; FB_CTX = null;   // 따로 붙들고 있던 사례 묶음·PM 체크리스트·의견 대상도 (Codex 재검토)
  try { window.removeEventListener('hashchange', route); } catch (e) { /* 무시 */ }
  try {
    document.body.classList.add('locked');
    if (homeEl) homeEl.hidden = true;
    if (backEl) backEl.hidden = true;
    // 머리말(#title·#sub)은 view 밖 — Error·장비 이름이 남지 않게 앱 이름으로 되돌림(Codex 재검토)
    if (titleEl) titleEl.innerHTML = '<span class="ko">실마리</span><span class="en">Sysmex TS Guide</span>';
    if (subEl) subEl.textContent = '';
    try { document.getElementById('q').value = ''; } catch (e) { /* 무시 */ }
    view.innerHTML = '<div class="card lock"><h2>실마리가 잠겼습니다</h2>' +
      '<p class="muted">FS Portal에서 승인을 다시 확인하고 있습니다.</p></div>';
    view = document.createElement('div');   // 받는 중이던 화면 그리기가 끝나도 잠금 화면 위에 그려지지 않게(떨어진 칸으로)
  } catch (e) { /* 화면이 아직 없음 */ }
  // view 밖(body 바로 아래)에 붙는 창도 바로 지운다 — 도면 전체 화면(#dv)·PM 인쇄본(#pmprint).
  // 뒤로가기(history.back)는 부르지 않는다(새로 열기 전에 라우터를 건드리지 않게).
  try {
    ['dv', 'pmprint'].forEach(function (id) { var el = document.getElementById(id); if (el) el.remove(); });
    if (typeof DV !== 'undefined') DV = null;
    document.documentElement.classList.remove('dvlock');
    document.body.classList.remove('printing');
  } catch (e) { /* 무시 */ }
  var gone = false, done = function () { if (!gone) { gone = true; location.reload(); } };
  setTimeout(done, 3000);   // 캐시 지우기가 멈춰도 새로 연다
  // 서비스워커에도 알린다 — 받는 중이던 암호문이 지운 뒤에 캐시로 다시 들어가지 않게(sw.js 의 key-purge 블록)
  try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'PURGE_DATA' }); } catch (e) { /* 무시 */ }
  if (window.caches && caches.keys) {
    caches.keys().then(function (ks) {
      // 암호문 캐시(ts-data-*)는 통째로, 앱 화면 캐시(ts-shell-*)는 그 안의 /data/ 항목만 — sw.js 가 설치 때
      // devices·search-index 를 앱 화면 캐시에 넣기 때문(Codex 재검토). 앱 화면 파일은 그대로 둔다.
      return Promise.all(ks.map(function (k) {
        if (/^ts-data-/.test(k)) return caches.delete(k);
        if (!/^ts-shell-/.test(k)) return null;
        return caches.open(k).then(function (c) {
          return c.keys().then(function (rs) {
            return Promise.all(rs.filter(function (r) { try { return /\/data\//.test(new URL(r.url).pathname); } catch (e) { return false; } })
              .map(function (r) { return c.delete(r); }));
          });
        });
      }));
    }).catch(function () {}).then(done);
  } else done();
}
try {
  var keyBc = new BroadcastChannel(KEY_BC);
  keyBc.onmessage = function (e) { if (e && e.data && e.data.t === 'revoke' && (KEY || AUTH)) lockNow(); };
} catch (e) { /* BroadcastChannel 이 없는 브라우저 — 아래 주기 확인으로 잠근다 */ }
function recheckKey() {
  if (!KEY || !AUTH) return;
  recallKey().then(function (k) { if (!k) lockNow(); }, function () {});
}
setInterval(recheckKey, 5 * 60e3);
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') recheckKey(); });

/* 잠긴 뒤 끝나는 데이터 읽기: 결과를 넘기지도 오류를 내지도 않고 멈춘다(곧 새로 열림) */
function HALT() { return new Promise(function () {}); }

function getJSON(path) {
  // 단일 파일 빌드: 데이터가 문서 안에 들어 있다.
  // 문서에 박혀 있어도 여기서 부르기 전까지는 파싱 비용이 들지 않는다.
  var z = document.getElementById('tsz:' + path);
  if (z) return unzipB64(z.textContent.trim());
  var el = document.getElementById('ts:' + path);
  if (el) {
    return new Promise(function (ok, no) {
      try { ok(JSON.parse(el.textContent)); } catch (e) { no(e); }
    });
  }
  if (AUTH && KEY) {
    return fetch(DATA + path + '.enc', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(path + ' ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      if (locking || !KEY) return HALT();
      return openSealed(KEY, buf);
    }).then(function (raw) {
      if (locking) return HALT();
      // 잠그기 전에 gzip 으로 줄여 두었다 (암호문은 압축이 안 되므로 순서가 그렇다)
      if (!AUTH.gz) return JSON.parse(new TextDecoder().decode(raw));
      return new Response(new Blob([raw]).stream()
        .pipeThrough(new DecompressionStream('gzip'))).json();
    }).then(function (o) {
      if (locking) return HALT();   // 받는 사이 잠겼으면 풀린 내용을 넘기지 않는다(Codex 검토) — 곧 새로 여니 끝나지 않게 둔다
      return o;
    });
  }
  return fetch(DATA + path, { cache: 'no-cache' }).then(function (r) {
    if (!r.ok) throw new Error(path + ' ' + r.status);
    return r.json();
  });
}

function recall() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; }
}
function remember(q) {
  if (!q || q.length < 2) return;
  try {
    var a = recall().filter(function (x) { return x !== q; });
    a.unshift(q);
    localStorage.setItem(RECENT_KEY, JSON.stringify(a.slice(0, 8)));
  } catch (e) { /* 사파리 프라이빗 모드 등 — 저장 못 해도 앱은 돈다 */ }
}

function devOf(id) {
  for (var i = 0; i < META.devices.length; i++) {
    if (META.devices[i].id === id) return META.devices[i];
  }
  return null;
}

function loadDevice(id) {
  if (CACHE[id]) return Promise.resolve(CACHE[id]);
  var d = devOf(id);
  if (!d) return Promise.reject(new Error('unknown device ' + id));
  return getJSON(d.file).then(function (j) { CACHE[id] = j; return j; });
}

/* ── 검색 ─────────────────────────────────────────── */
/* 신호 세기 순으로 점수를 준다 — 코드 완전일치 > 제목 > 부품·조치 > 매뉴얼 본문.
   순위 규칙은 여기 한 곳에만 있고, 근거 필드는 인덱스가 제공한다. */
function score(row, q) {
  var i, c;
  for (i = 0; i < row.c.length; i++) {
    c = String(row.c[i]).toLowerCase();
    if (c === q) return 1000;
    if (c.indexOf(q) === 0) return 900;
  }
  var k1 = row.k1 || '';
  if (k1.indexOf(q) === 0) return 800;
  if ((' ' + k1).indexOf(' ' + q) >= 0) return 700;
  if (k1.indexOf(q) >= 0) return 600;
  var k2 = row.k2 || '';
  if ((' ' + k2).indexOf(' ' + q) >= 0) return 400;
  if (k2.indexOf(q) >= 0) return 300;
  var k3 = row.k3 || '';
  if (k3.indexOf(q) >= 0) return 100;
  return 0;
}

function ensureIndex() {
  if (!INDEXP) {
    INDEXP = getJSON('search-index.json').then(function (j) {
      INDEX = j.rows;
      return INDEX;
    });
  }
  return INDEXP;
}

function search(q, devFilter, limit) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return [];
  var out = [], i, s, r;
  for (i = 0; i < INDEX.length; i++) {
    r = INDEX[i];
    if (devFilter && r.d !== devFilter) continue;
    s = score(r, q);
    if (s) out.push({ s: s, r: r });
  }
  out.sort(function (a, b) {
    if (b.s !== a.s) return b.s - a.s;
    if (a.r.p !== b.r.p) return a.r.p - b.r.p;   // Part 1(사람이 쓴 것) 우선
    return b.r.n - a.r.n;                        // 그다음 발생 건수
  });
  return out.slice(0, limit || 60).map(function (x) { return x.r; });
}

/* ── 조각 렌더 ─────────────────────────────────────── */
/* ── 장비 색 ────────────────────────────────────────────
   현장은 늘 같은 장비 한둘을 본다. 이름을 읽기 전에 색으로 먼저 찾게 한다.
   면을 칠하지 않고 4px 띠·테두리에만 쓴다 — 내용 영역은 흰 바탕이다. */
var DEVCOLOR = {
  'XN': '#185adb', 'XN-L': '#0891b2', 'CN': '#4f46e5', 'SP-50': '#7c3aed',
  'UF': '#0d9488', 'UC': '#059669', 'HISCL': '#d97706', 'G11': '#e11d48',
  'TS-10': '#475569', 'CS-1600': '#0284c7', 'CA-620': '#c026d3'
};
function devColor(id) { return DEVCOLOR[id] || '#185adb'; }

/* 재발률 등급 — 현장이 정한 기준 (2026-08-25 · 실측 후 두 번 조정).
       30% 미만  낮음   ·  30~50%  보통  ·  50~60%  높음  ·  60% 이상  매우 높음
   판정 건수가 얇으면(10건 미만) 애초에 r 이 안 온다 — 그때는 'na'.

   왜 이 값인가 — 등급을 낼 수 있는 90종의 실제 분포로 정했다.
     최소 0 · 25% 24.2 · 중앙 35.9 · 75% 46.7 · 90% 61.1 · 최대 81.8
   중앙값 35.9 가 '보통' 한가운데 오도록 30/50 을 잡았다.
     낮음 37.8% · 보통 38.9% · 높음 12.2% · 매우 높음 11.1%

   지나온 자리
     20/40      목록의 44% 가 빨강이 되어 경고가 흔해졌다 → 버림
     30/50/70   '매우 높음' 이 5종(5.6%)뿐이라 너무 드물다는 현장 판단 → 60 으로 내림
   60% 는 '열 번 고치면 여섯 번 다시 부른다' 는 뜻이다.

   남은 문제 — 높음 11종 · 매우 높음 10종으로 두 칸의 크기가 같다.
   '매우' 가 '더 드물다' 는 뜻을 못 준다. 보통/높음 선을 50 → 45 로 내리면
   37.8 / 30.0 / 21.1 / 11.1 로 층이 고르게 줄어든다. 현장이 정할 일이라 남겨 둔다.

   주의 — 장비마다 판이 다르다 (중앙값 CN 52.8% ↔ UF 29.3%).
   하나의 잣대라 CN 은 빨강이 몰리고 UF 는 거의 없다. 등급은 전체 그림이 아니라
   **기록이 두꺼운 것들 안에서의 순위**로 읽어야 한다. */
var SEV_RULE = '30% 미만 낮음 · 30~50% 보통 · 50~60% 높음 · 60% 이상 매우 높음';
function sevOf(r) {
  if (r == null) return 'na';
  if (r >= 60) return 'top';
  if (r >= 50) return 'hi';
  if (r >= 30) return 'mid';
  return '';
}
function sevWord(r) {
  var k = sevOf(r);
  return k === 'top' ? '매우 높음' : k === 'hi' ? '높음'
       : k === 'mid' ? '보통' : k === 'na' ? '' : '낮음';
}
function sevText(r) {
  if (sevOf(r) === 'na') return '재발 자료 부족';
  return '재발률 ' + r + '% ' + sevWord(r);
}

function rowHTML(r) {
  var codes = (r.c && r.c.length) ? r.c.slice(0, 2).join(' / ') : '';
  var sv = sevOf(r.r);
  var tags = '<span class="tag dv" style="--dc:' + devColor(r.d) + '">' + esc(r.d) + '</span>';
  tags += codes ? '<span class="tag cd">' + esc(codes) + '</span>'
                : '<span class="tag no">코드 없음</span>';
  if (r.p === 2) tags += '<span class="tag p2">전체</span>';
  // 한 번에 안 잡힌 건이 있는 Error — 목록에서 바로 알아보게
  if (r.sp) tags += '<span class="tag sp">스페셜 ' + r.sp + '</span>';
  return '<button class="row" data-go="' + r.d + '/' + r.p + '/' + r.i + '">' +
    '<span class="r1"><i class="sev ' + sv + '"></i>' +
    '<span class="t">' + esc(r.t) + '</span></span>' +
    '<span class="r2">' + tags + '</span>' +
    '<span class="r3"><span class="rec ' + sv + '">' + sevText(r.r) + '</span>' +
    '<span class="n">발생 ' + num(r.n) + '건</span></span>' +
    '</button>';
}

function listHTML(rows, emptyMsg) {
  if (!rows.length) return '<div class="card"><div class="empty">' + esc(emptyMsg) + '</div></div>';
  return '<div class="card rows">' + rows.map(rowHTML).join('') + '</div>';
}

/* ── 화면 1: Home ─────────────────────────────────── */
/* ── 고지 ──────────────────────────────────────────────
   이 가이드는 CRM 수리 이력을 모아 정리한 참고자료다. 정식 문서가 아니다.
   50명이 현장에서 이걸 보고 장비를 만지므로, 근거와 한계를 화면에 밝혀 둔다.
   기간은 실제로 실린 기록에서 뽑은 값이라 갱신할 때마다 저절로 맞는다. */
function noticeHTML() {
  var period = (META && META.period) ? META.period.replace('~', ' ~ ') : '';
  return '<div class="sec"><div class="card disc">' +
    '<h4>이 가이드에 대하여</h4>' +
    '<p>Sysmex Korea CRM 의 <b>실제 수리 이력</b>' +
    (period ? '(' + esc(period) + ')' : '') +
    ' 과 <b>Service Manual</b> 을 정리한 <b>참고자료</b>입니다. ' +
    '정식 기술문서가 아니며, 조치의 적절성을 보증하지 않습니다.</p>' +
    '<p><b>최종 판단과 조치는 해당 장비의 정식 Service Manual · IFU 를 따릅니다.</b> ' +
    '두 내용이 다르면 정식 문서가 우선합니다.</p>' +
    // 데이터 버전은 바로 위 오프라인 카드에 이미 있다 — 여기서 또 적지 않는다
    '<p class="dim">거래처명은 모두 가렸습니다 · 사내 전용</p>' +
    '<p><button class="obtn" id="openGuide">사용 안내 보기</button></p>' +
    // 세고 있다는 사실은 화면에 밝힌다. 몰래 세면 도구를 안 믿게 된다.
    (STAT && STAT.on() ?
      '<p class="dim">어느 Error 를 많이 찾는지 <b>익명으로만</b> 셉니다 — ' +
      '다음에 무엇을 보강할지 정하는 데 씁니다. ' +
      '누가 봤는지·검색어·작업 기록은 기록하지 않습니다.</p>' : '') +
    '</div></div>';
}


/* ── 처음 사용 안내 (FS Portal 의 「1분 둘러보기」와 같은 구성) ─────────
   처음 연 기기에 한 번 보여 주고(localStorage 'ts-guide'), 홈 맨 아래 「사용 안내」로 다시 본다. */
var GUIDE_KEY = 'ts-guide';
var GUIDE_STEPS = [
  { sel: '#q', t: '먼저 검색하세요', d: '에러 이름·오류 코드·증상·부품 번호(P/N)를 넣으면 장비와 상관없이 바로 찾아 줍니다.' },
  { sel: '.devs', t: '장비 → Error 고르기', d: '장비를 누르면 「주요 Error」와 「전체 Error」 목록이 나옵니다. 재발률 색과 발생 건수를 보고 고르세요.' },
  { sel: '.rows', t: 'Error 를 열면 조치가 순서대로', d: '현장에서 실제로 한 조치가 순서대로 나옵니다. 하나씩 눌러 체크하며 진행하고, 교체는 마지막에 합니다. 아래쪽에 부품(P/N)과 밸브 도면이 있습니다.' },
  { sel: '.pmsec', t: 'PM 후 확인 체크리스트', d: '정기 점검 직후에 확인할 곳을 체크하고 PDF·엑셀로 내보냅니다. 수리(TS)와는 별개 업무입니다.' },
  { sel: null, t: '홈 화면에 추가', d: '아이폰은 공유 → 홈 화면에 추가, 안드로이드는 메뉴 → 앱 설치. 한 번 열어 두면 새 버전이 나올 때 위쪽에 알려 줍니다.' }
];
function guideSeen() { try { return localStorage.getItem(GUIDE_KEY); } catch (e) { return '1'; } }
/* 코치 마크: 실제 화면 항목을 하나씩 비추고 설명을 붙인다(FS Portal 의 둘러보기와 같은 방식) */
function openGuide(first) {
  if (document.getElementById('gdOv')) return;
  if (location.hash && location.hash !== '#/' && location.hash !== '#') location.hash = '#/';
  var steps = GUIDE_STEPS, n = 0;
  var ov = document.createElement('div');
  ov.className = 'gdov'; ov.id = 'gdOv';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-labelledby', 'gdT');
  ov.innerHTML = '<div class="gdhole" id="gdHole" hidden></div>' +
    '<div class="gdtip" id="gdTip"><div class="gdn" id="gdN"></div><h2 id="gdT"></h2><p id="gdD"></p>' +
    '<div class="gdbt"><button class="gdskip" id="gdSkip">건너뛰기</button>' +
    '<button class="gdok" id="gdOk"></button></div></div>';
  document.body.appendChild(ov);
  var hole = document.getElementById('gdHole'), tip = document.getElementById('gdTip');
  var finish = function () {
    try { localStorage.setItem(GUIDE_KEY, '1'); } catch (e) {}
    window.removeEventListener('resize', place);
    ov.remove();
  };
  function place() {
    var st = steps[n], el = st.sel ? document.querySelector(st.sel) : null;
    if (st.sel === '.rows' && el) el = el.querySelector('.row') || el;
    var vh = window.innerHeight, vw = window.innerWidth;
    if (!el) {
      hole.hidden = true; ov.classList.add('dim');
      tip.style.top = Math.max(16, (vh - tip.offsetHeight) / 2) + 'px';
      return;
    }
    ov.classList.remove('dim');
    var r = el.getBoundingClientRect(), pad = 6;
    hole.hidden = false;
    hole.style.top = (r.top - pad) + 'px'; hole.style.left = (r.left - pad) + 'px';
    hole.style.width = (r.width + pad * 2) + 'px'; hole.style.height = (r.height + pad * 2) + 'px';
    var th = tip.offsetHeight, below = r.bottom + pad + 12;
    var top = (below + th + 12 < vh) ? below : Math.max(12, r.top - pad - 12 - th);
    tip.style.top = top + 'px';
  }
  function show() {
    var st = steps[n], el = st.sel ? document.querySelector(st.sel) : null;
    if (st.sel === '.rows' && el) el = el.querySelector('.row') || el;
    if (el && el.scrollIntoView) {
      var r0 = el.getBoundingClientRect();
      if (r0.top < 110 || r0.bottom > window.innerHeight - 170) {
        window.scrollTo(0, Math.max(0, window.pageYOffset + r0.top - 130));
      }
    }
    document.getElementById('gdN').textContent = (n + 1) + ' / ' + steps.length;
    document.getElementById('gdT').textContent = st.t;
    document.getElementById('gdD').textContent = st.d;
    document.getElementById('gdOk').textContent = (n === steps.length - 1) ? '시작하기' : '다음';
    place();
    setTimeout(place, 120);
  }
  document.getElementById('gdOk').onclick = function () {
    if (n >= steps.length - 1) finish(); else { n++; show(); }
  };
  document.getElementById('gdSkip').onclick = finish;
  ov.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') finish(); });
  window.addEventListener('resize', place);
  show();
  document.getElementById('gdOk').focus();
}

function renderHome() {
  titleEl.innerHTML = '<span class="ko">실마리</span><span class="en">Sysmex TS Guide</span>';
  // 장비 수·데이터 버전은 여기서 뺐다 (아래 오프라인 카드에 그대로 있다).
  // 그 자리에 문구를 올린다 — 앱을 열었을 때 첫 줄이 무엇인지가 인상을 정한다.
  subEl.className = 'slogan';
  subEl.innerHTML = '막혔을 때, 해결의 <b>실마리</b>를 찾다';
  backEl.hidden = true;
  homeEl.hidden = true;

  var devs = META.devices.map(function (d) {
    // '22 + 147' 은 무슨 뜻인지 화면에서 알 수 없었다. 이름을 붙여 준다.
    // p2 는 부품이 아니라 **전체 Error 수**다 — 목록 화면의 두 번째 탭과 같은 값이다.
    return '<button class="dev" data-dev="' + d.id + '" ' +
      'style="--dc:' + devColor(d.id) + '"><b>' + esc(d.name) + '</b>' +
      // 두 줄 → 한 줄: 카드 8개가 화면의 절반을 먹어 「자주 발생하는 Error」가 첫 화면 밖이었다
      '<i>Error <em>' + num(d.counts.p2) + '</em> · 주요 <em>' + num(d.counts.p1) + '</em></i></button>';
  }).join('');

  var rec = recall();
  var recHTML = rec.length
    ? '<div class="sec"><h2>최근 검색</h2><div class="recent">' +
      rec.map(function (q) {
        return '<button data-q="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div></div>'
    : '';

  var hot = (META.hot || []).map(function (h) {
    return rowHTML({ d: h.d, p: h.p, i: h.i, t: h.en, c: h.c, n: h.n, r: h.r, cz: '' });
  }).join('');

  // PM(정기 점검)은 수리(TS)와 다른 업무다 — 구역을 나눠 섞이지 않게 둔다
  var pmCard = META.pm
    ? '<div class="sec pmsec"><h2>정기 점검 (PM)</h2>' +
      '<button class="pmgo" data-go-pm="1">' +
      '<b>PM 후 확인 체크리스트 <span class="tst">TEST</span></b>' +
      '<i>PM 직후에 실제로 터지는 곳만 · 체크 후 PDF·엑셀 출력</i></button>' +
      '<p class="muted">수리(TS)와는 별개 업무입니다. 위쪽은 고장 수리용, ' +
      '여기는 정기 점검용입니다.</p></div>'
    : '';

  view.innerHTML =
    recHTML +                      // 최근 검색 — 검색창 바로 밑, 장비보다 위
    '<div class="sec"><h2>수리 (TS) — 장비를 고르십시오</h2>' +
    '<div class="devs">' + devs + '</div></div>' +
    '<div class="sec"><h2>자주 발생하는 Error</h2>' +
    '<div class="card rows">' + hot + '</div>' +
    '<p class="muted">발생 건수 기준 상위입니다. 장비를 고르면 그 장비의 전체 목록이 나옵니다.<br>' +
    '재발률 등급 — ' + SEV_RULE + '</p></div>' +
    pmCard + offlineCardHTML() + noticeHTML();
}

/* ── 화면 5: PM 후 확인 체크리스트 ──────────────────────
   현장에서 체크하고 그대로 PDF(인쇄)·엑셀(CSV)로 내보낸다.
   진행 중 앱을 닫아도 남도록 localStorage 에 저장한다. */
var PM = null, PM_KEY = 'sysmex-ts-pm';

function pmState() {
  try { return JSON.parse(localStorage.getItem(PM_KEY) || 'null') || {}; }
  catch (e) { return {}; }
}
function pmSave(s) {
  try { localStorage.setItem(PM_KEY, JSON.stringify(s)); } catch (e) { /* 무시 */ }
}

function renderPM() {
  titleEl.textContent = 'PM 후 확인';
  subEl.textContent = 'TEST · 정기 점검 (수리와 별개)';
  backEl.hidden = false; homeEl.hidden = false;
  view.innerHTML = '<div class="card"><div class="empty">불러오는 중…</div></div>';

  getJSON('pm.json').then(function (j) {
    PM = j;
    var s = pmState();
    var head = ['model', 'serial', 'fac', 'date', 'eng'];
    var lab = { model: 'Model', serial: 'Serial No.', fac: '기관',
                date: 'PM 일자', eng: '담당 엔지니어' };
    var hin = head.map(function (k) {
      return '<label class="pmf"><span>' + lab[k] + '</span>' +
        '<input id="pf_' + k + '" type="' + (k === 'date' ? 'date' : 'text') +
        '" value="' + esc(s['h_' + k] || '') + '"></label>';
    }).join('');

    var rows = j.items.map(function (it, i) {
      var acts = it.acts.map(function (a) {
        var id = 'pm' + i + '_' + a;
        var on = s[id] ? ' on' : '';
        return '<label class="act' + on + '"><input type="checkbox" data-pm="' + id +
          '"' + (s[id] ? ' checked' : '') + '><span>' + esc(a) + '</span></label>';
      }).join('');
      // 표준 체크리스트 항목명은 원문 그대로 (묶음 → 항목)
      var std = (it.rows || []).map(function (x) {
        return '<li>' + esc(x) + '</li>';
      }).join('');
      var parts = (it.parts || []).map(function (pp) {
        return '<div class="pp"><span class="pn">' + esc(pp.pn) + '</span>' +
          esc(pp.name) + '<i>' + esc(pp.when) + '</i></div>';
      }).join('');
      return '<div class="pmi"><div class="pmh"><span class="no">' + (i + 1) + '</span>' +
        '<b>' + esc(it.group) + '</b>' +
        '<span class="tag sp">' + it.x + '배</span></div>' +
        (std ? '<ul class="std">' + std + '</ul>' : '') +
        (parts ? '<div class="parts"><h5>교체 부품</h5>' + parts + '</div>' : '') +
        '<p class="how">' + esc(it.how) + '</p>' +
        '<p class="dim">PM 직후에 나는 Error — ' + esc(it.err) + '</p>' +
        '<div class="acts">' + acts + '</div>' +
        '<input class="memo" data-pm="m' + i + '" placeholder="측정값 · 특이사항" value="' +
        esc(s['m' + i] || '') + '"></div>';
    }).join('');

    var hz = (j.hazard || []).map(function (x) {
      return '<tr><td>' + esc(x.band) + '</td><td>' + x.n + '</td>' +
        '<td>' + x.rate + '</td><td>' + x.rel + '배</td></tr>';
    }).join('');

    var late = (j.late || []).map(function (x) {
      var pp = (x.parts || []).map(function (q) {
        return '<span class="pn">' + esc(q.pn) + '</span>';
      }).join(' ');
      return '<li>' + esc(x.err) + '<div class="dim">' + esc(x.item) +
        (pp ? ' ' + pp : '') + '</div></li>';
    }).join('');

    view.innerHTML =
      (j.test ? '<div class="testbar"><b>TEST</b> 시험 중인 기능입니다. ' +
       '표준 PM 절차를 대체하지 않습니다 — 확인용으로만 쓰십시오.</div>' : '') +
      '<div class="card"><div class="pmhd">' + hin + '</div></div>' +
      '<div class="sec"><h2>PM 에서 손댄 곳 — 마치기 전에 확인</h2>' + rows + '</div>' +
      '<div class="card pmact">' +
      '<button class="cta" id="pmPdf">PDF 로 저장 · 인쇄</button>' +
      '<button class="obtn" id="pmCsv">엑셀(CSV) 내려받기</button>' +
      '<button class="obtn ghost" id="pmClear">체크 지우기</button></div>' +
      '<details class="acc dat"><summary>왜 이 항목인가<span class="src">데이터</span></summary>' +
      '<div class="body"><p class="dim">' + esc(j.period) + ' · PM ' +
      num(j.pm_visits) + '회 · 장비 ' + num(j.instruments) + '대 ' +
      '(주기가 규칙적인 ' + j.regular + '대로 계산)</p>' +
      '<h4>PM 후 경과별 고장률 (1000 장비·일당)</h4>' +
      '<table class="pt"><tbody>' + hz + '</tbody></table>' +
      '<p class="dim">고장률은 PM 직후가 가장 높고 시간이 지나도 올라가지 않습니다. ' +
      '즉 주기를 더 조이는 것보다 <b>PM 직후 확인</b>이 효과가 큽니다.</p>' +
      '<h4>반대로 — 시간이 지나야 나는 Error (정기교체 주기가 중요)</h4>' +
      '<ul>' + late + '</ul>' +
      '<div class="note">' + esc(j.basis) + '</div></div></details>';

    view.addEventListener('change', pmOnChange);
    view.addEventListener('input', pmOnChange);
    window.scrollTo(0, 0);
  }).catch(fail);
}

function pmOnChange(ev) {
  var t = ev.target, k = t.getAttribute('data-pm');
  var s = pmState();
  if (k) {
    if (t.type === 'checkbox') {
      s[k] = t.checked;
      t.closest('.act').classList.toggle('on', t.checked);
    } else { s[k] = t.value; }
  } else if (t.id && t.id.indexOf('pf_') === 0) {
    s['h_' + t.id.slice(3)] = t.value;
  } else { return; }
  pmSave(s);
}

/* 내보내기 — 라이브러리 없이. PDF 는 브라우저 인쇄, 엑셀은 CSV.
   둘 다 오프라인에서 그대로 된다. */
function pmRows() {
  var s = pmState();
  return PM.items.map(function (it, i) {
    var done = it.acts.filter(function (a) { return s['pm' + i + '_' + a]; });
    return { no: i + 1, item: it.item, how: it.how, err: it.err, x: it.x,
             done: done.join(' '), memo: s['m' + i] || '' };
  });
}
function pmHead() {
  var s = pmState();
  return { model: s.h_model || '', serial: s.h_serial || '', fac: s.h_fac || '',
           date: s.h_date || '', eng: s.h_eng || '' };
}

function pmCsv() {
  var h = pmHead(), s = pmState();
  var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
  var lines = [
    ['XN-10/XN-11/XN-20/XN-21 PM 후 확인 체크리스트 (TEST)'].map(q).join(','),
    [PM.src || ''].map(q).join(','),
    ['Model', h.model, 'Serial No.', h.serial].map(q).join(','),
    ['Facility name', h.fac, 'PM completed on', h.date].map(q).join(','),
    ['Person in charge', h.eng].map(q).join(','), '',
    ['Check item', '항목 (원문)', 'Yes', 'No', '수행한 작업',
     '교체 부품 (P/N)', 'Value / 비고', 'PM 직후 Error', '직후/평소'].map(q).join(','),
  ];
  PM.items.forEach(function (it, i) {
    var acts = it.acts.filter(function (a) { return s['pm' + i + '_' + a]; });
    var parts = (it.parts || []).map(function (p) {
      return p.pn + ' ' + p.name + ' (' + p.when + ')';
    }).join(' / ');
    (it.rows.length ? it.rows : ['']).forEach(function (rw, k) {
      lines.push([k === 0 ? it.group : '', rw,
                  k === 0 ? (acts.length ? 'Y' : '') : '',
                  k === 0 ? (acts.length ? '' : 'Y') : '',
                  k === 0 ? acts.join(' · ') : '',
                  k === 0 ? parts : '',
                  k === 0 ? (s['m' + i] || '') : '',
                  k === 0 ? it.err : '',
                  k === 0 ? it.x + '배' : ''].map(q).join(','));
    });
  });
  lines.push('', [PM.basis].map(q).join(','));
  // 엑셀이 한글을 깨지 않게 BOM 을 붙인다
  var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  // 파일명은 ASCII 로 둔다 — 한글 파일명이 안드로이드 파일앱·메일 첨부에서
  // 깨지는 기기가 있다. 내용의 제목 줄에는 한글 제목이 그대로 들어간다.
  pmDownload(blob, 'PM_Check_' + String(h.serial || h.model || 'XN').replace(/[^\w.-]/g, '') +
    '_' + (h.date || new Date().toISOString().slice(0, 10)) + '.csv');
}

/* iPhone 은 a[download] 로 파일이 잘 안 떨어진다. 공유 시트가 되면 그쪽을 쓴다
   — 메일·파일·메신저로 바로 보낼 수 있어 현장에서 이쪽이 편하다. */
function pmDownload(blob, name) {
  var file = null;
  try { file = new File([blob], name, { type: blob.type }); } catch (e) { /* 구형 */ }
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: name }).catch(function () { pmSaveAs(blob, name); });
    return;
  }
  pmSaveAs(blob, name);
}

function pmSaveAs(blob, name) {
  var u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 1000);
}

/* 인쇄 양식은 Sysmex 표준 체크리스트를 따른다 —
   Check item(묶음 / 항목) · Yes · No · Check/Adjustment item · Value 칸 구조. */
function pmPdf() {
  var h = pmHead(), s = pmState();
  var body = PM.items.map(function (it, i) {
    var rows = it.rows.length ? it.rows : [''];
    var acts = it.acts.filter(function (a) { return s['pm' + i + '_' + a]; });
    var yes = acts.length ? '☑' : '☐';
    var no = acts.length ? '☐' : '☑';
    var parts = (it.parts || []).map(function (p) {
      return p.pn + ' ' + p.name + ' (' + p.when + ')';
    }).join('<br>');
    return rows.map(function (rw, k) {
      var first = k === 0;
      return '<tr>' +
        (first ? '<td rowspan="' + rows.length + '" class="g">' + esc(it.group) + '</td>' : '') +
        '<td>' + esc(rw) + '</td>' +
        (first ? '<td rowspan="' + rows.length + '" class="c">' + yes + '</td>' +
                 '<td rowspan="' + rows.length + '" class="c">' + no + '</td>' +
                 '<td rowspan="' + rows.length + '">' + esc(acts.join(' · ') || '—') +
                 (parts ? '<div class="s">' + parts + '</div>' : '') + '</td>' +
                 '<td rowspan="' + rows.length + '">' + esc(s['m' + i] || '') + '</td>' +
                 '<td rowspan="' + rows.length + '" class="c">' + esc(it.err) +
                 '<div class="s">' + it.x + '배</div></td>' : '') +
        '</tr>';
    }).join('');
  }).join('');
  var w = document.createElement('div');
  w.id = 'pmprint';
  w.innerHTML =
    '<h1>XN-10/XN-11/XN-20/XN-21 PM 후 확인 체크리스트 <span class="tst">TEST</span></h1>' +
    '<p class="sub">' + esc(PM.src || '') + ' 를 보완하는 확인표입니다.</p>' +
    '<table class="hd"><tr><td>Model</td><td>' + esc(h.model) + '</td>' +
    '<td>Serial No.</td><td>' + esc(h.serial) + '</td></tr>' +
    '<tr><td>Facility name</td><td>' + esc(h.fac) + '</td>' +
    '<td>PM completed on</td><td>' + esc(h.date) + '</td></tr>' +
    '<tr><td>Person in charge</td><td colspan="3">' + esc(h.eng) + '</td></tr></table>' +
    '<table class="bd"><thead><tr>' +
    '<th style="width:14%">Check item</th><th style="width:26%"></th>' +
    '<th style="width:4%">Yes</th><th style="width:4%">No</th>' +
    '<th style="width:22%">수행한 작업 · 교체 부품</th>' +
    '<th style="width:16%">Value / 비고</th>' +
    '<th style="width:14%">PM 직후 Error</th></tr></thead><tbody>' +
    body + '</tbody></table>' +
    '<p class="ft">' + esc(PM.basis) + ' · ' + esc(PM.period) +
    ' · 항목명은 표준 체크리스트 원문입니다.</p>';
  document.body.appendChild(w);
  document.body.classList.add('printing');
  var done = function () {
    document.body.classList.remove('printing');
    w.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(function () { if (document.getElementById('pmprint')) done(); }, 60000);
}

/* ── 오프라인 / 설치 ──────────────────────────────── */
/* 못 보낸 사용량 기록이 쌓여 있으면 밝힌다.
   통계는 실패해도 화면이 멀쩡해서 **조용히 안 쌓인다**. Firebase 규칙이 잠겨
   있으면 몇 달 뒤에야 알아채게 되므로, 밀린 것이 있으면 여기 한 줄로 보인다.
   0건이면 아무것도 안 나온다 — 평소 화면을 어지럽히지 않는다. */
function statPending() {
  try {
    if (!STAT.on()) return '';
    var n = (JSON.parse(localStorage.getItem('ts-statq') || '[]') || []).length;
    return n > 5 ? ' · <b>사용량 기록 ' + n + '건 못 보냄</b>' : '';
  } catch (e) { return ''; }
}

function offlineCardHTML() {
  if (!('serviceWorker' in navigator)) return '';
  var saved = localStorage.getItem('ts-offline-v');
  var ok = saved === META.v;
  return '<div class="sec"><h2>오프라인</h2><div class="card off">' +
    '<div class="offr"><span class="dot ' + (ok ? 'on' : '') + '"></span>' +
    '<span>' + (ok ? '이 기기에 전부 저장돼 있습니다 — 인터넷 없이 사용 가능'
                   : '아직 전부 저장하지 않았습니다') + '</span></div>' +
    '<button class="obtn" id="saveAll">' +
    (ok ? '다시 받기' : '오프라인용으로 전부 저장') + '</button>' +
    '<p class="muted">현장에 나가기 전에 한 번 눌러 두면 인터넷이 없어도 전부 열립니다. ' +
    '데이터 ' + esc(META.v) + statPending() + '</p></div></div>';
}

function banner(html, action, label) {
  var b = document.getElementById('banner');
  if (!b) return;
  b.hidden = false;
  b.innerHTML = '<span>' + html + '</span>' +
    (label ? '<button id="bnact">' + esc(label) + '</button>' : '') +
    '<button class="bx" id="bnx" aria-label="닫기">✕</button>';
  var a = document.getElementById('bnact');
  if (a) a.onclick = action;
  document.getElementById('bnx').onclick = function () { b.hidden = true; };
}

function precacheAll(btn) {
  if (!SW || !SW.active) { alert('오프라인 저장을 아직 쓸 수 없습니다. 잠시 후 다시 시도하십시오.'); return; }
  btn.disabled = true;
  btn.textContent = '저장 중… 0%';
  SW.active.postMessage({ type: 'PRECACHE_ALL' });
}

/* 새 화면(껍데기)이 내려오면 **알린다**. 조용히 바뀌면 현장에서는 '고쳤다는데 그대로네'가 된다.
   - 새 서비스워커가 설치되면 배너로 알리고, [지금 적용] 을 누르면 새로 열어 준다
   - 새로 열린 직후 한 번 '적용되었습니다' 를 보여 준다 (sessionStorage — 탭이 닫히면 사라진다) */
var UPD_SHOWN = false;

function updNotice() {
  if (UPD_SHOWN) return;
  UPD_SHOWN = true;
  // FS Portal 과 같은 알림 — 위쪽 가운데 파란 알약, 누르면 새로 열린다
  var u = document.getElementById('updBar');
  if (!u) return;
  u.hidden = false;
  u.onclick = function () {
    u.textContent = '새로고침 중…';
    try { sessionStorage.setItem('ts-upd', '1'); } catch (e) {}
    location.reload();
  };
}

function updDoneNotice() {
  try {
    if (!sessionStorage.getItem('ts-upd')) return;
    sessionStorage.removeItem('ts-upd');
  } catch (e) { return; }
  var u = document.getElementById('updBar');
  if (!u) return;
  u.textContent = '✔ 업데이트가 적용되었습니다';
  u.className = 'updbar done';
  u.onclick = null;
  u.hidden = false;
  setTimeout(function () { u.hidden = true; }, 3500);
}

function initSW() {
  if (!('serviceWorker' in navigator)) return;
  updDoneNotice();
  var hadCtl = !!navigator.serviceWorker.controller;   // 처음 설치와 '갱신' 을 가른다
  navigator.serviceWorker.register('sw.js').then(function (reg) {
    SW = reg;
    reg.addEventListener('updatefound', function () {
      var nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', function () {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) updNotice();
      });
    });
    // 앱을 오래 켜 둔 채 쓰는 일이 많다 — 다시 화면으로 돌아올 때마다 새 버전이 있는지 본다
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { try { reg.update(); } catch (e) {} }
    });
  }).catch(function () { /* http:// 로컬 테스트 등 — 앱은 그대로 돈다 */ });

  // 서비스워커는 설치하자마자 제어권을 가져간다(skipWaiting) — 이때도 알린다
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (hadCtl) updNotice();
  });

  navigator.serviceWorker.addEventListener('message', function (ev) {
    var m = ev.data || {};
    var btn = document.getElementById('saveAll');
    if (m.type === 'PRECACHE' && btn) {
      btn.textContent = '저장 중… ' + Math.round(m.done / m.total * 100) + '%';
    }
    if (m.type === 'PRECACHE_DONE') {
      localStorage.setItem('ts-offline-v', META.v);
      if (location.hash === '' || location.hash === '#/') renderHome();
    }
  });

  window.addEventListener('offline', function () {
    banner('오프라인입니다. 저장해 둔 자료로 계속 볼 수 있습니다.');
  });
}

/* ── 화면 2: 장비별 목록 ───────────────────────────── */
function renderDevice(id, tab) {
  var d = devOf(id);
  if (!d) return go('');
  titleEl.textContent = d.name;
  subEl.textContent = d.label;
  backEl.hidden = false;
  homeEl.hidden = false;
  view.innerHTML = '<div class="card"><div class="empty">불러오는 중…</div></div>';

  loadDevice(id).then(function (j) {
    if (location.hash.indexOf('#/d/' + id) !== 0) return;   // 이미 다른 화면으로 이동
    tab = tab === '2' ? '2' : '1';
    var items = j.list[tab === '2' ? 'p2' : 'p1'];
    var rows = items.map(function (x) {
      return { d: id, p: Number(tab), i: x.i, t: x.en, c: x.c, n: x.n, r: x.r,
               cz: x.cz, sp: x.sp };
    });
    view.innerHTML =
      '<div class="tabs">' +
      '<button data-tab="1" class="' + (tab === '1' ? 'on' : '') + '">주요 Error ' +
      d.counts.p1 + '</button>' +
      '<button data-tab="2" class="' + (tab === '2' ? 'on' : '') + '">전체 Error ' +
      d.counts.p2 + '</button></div>' +
      listHTML(rows, '항목이 없습니다') +
      '<p class="muted">' + esc(d.period) + ' · 고장 수리 · PM ' + num(d.visits) + '회 방문' +
      (d.manual ? ' · 매뉴얼 ' + esc(d.manual) : ' · S/M 미확보') + '</p>';
  }).catch(fail);
}

/* ── 화면 3: Error 상세 ────────────────────────────── */
function bar(cs) {
  if (!cs || !cs.items || !cs.items.length) return '';
  var max = cs.items[0].pct || 1;
  return '<div class="share">' + cs.items.slice(0, 5).map(function (x) {
    return '<div class="b"><span class="nm">' + esc(x.t) + '</span>' +
      '<span class="bar"><i style="width:' + Math.round(x.pct / max * 100) + '%"></i></span>' +
      '<span class="pc">' + x.pct + '%</span></div>';
  }).join('') +
    // 분모는 '작업 기록 건수'다. 조치 합을 100% 로 잡으면 조치가 하나뿐일 때
    // 무조건 100% 가 되어, 기록 6건 중 2건짜리 마무리 동작이 '이게 원인' 처럼 보인다.
    '<p class="muted">조치 기록 ' + num(cs.base || cs.total) + '건에서 ' +
    '<b>맨 처음 한 조치</b> ' + num(cs.total) + '건만 세었습니다. ' +
    '무엇을 했는지로 <b>거꾸로 짚은 추정</b>입니다 — 원인을 확인한 결과가 아닙니다.' +
    (cs.cover && cs.cover < 50
      ? '<br><b>기록의 ' + cs.cover + '% 에서만 조치가 확인됐습니다 — ' +
        '아래 교체 부품을 함께 보십시오.</b>' : '') +
    '</p></div>';
}

function stagesHTML(steps) {
  if (!steps || !steps.length) return '<div class="empty">조치 기록이 없습니다</div>';
  return steps.map(function (s, si) {
    // kind 3 = 마지막 교체 단계. 앞 단계를 다 확인한 뒤에 오는 자리라 색을 달리한다
    var cls = s.kind === 0 ? 'sm0' : (s.kind === 1 ? 's1' : (s.kind === 3 ? 's3' : 's2'));
    var no = s.kind === 0 ? '·' : (s.kind === 3 ? '↓' : String(s.kind));
    var items = (s.items || []).map(function (it, ii) {
      var id = 'c' + si + '_' + ii;
      // 조치 자체가 눈에 들어오게 — "—" 뒤의 건수·사례 설명은 작고 연하게
      var t = rich(it).replace(/해결 (\d+\/\d+)/g, '양호로 끝남 $1');
      var cut = t.indexOf(' — ');
      if (cut > 0) t = t.slice(0, cut) + ' <span class="dim">— ' + t.slice(cut + 3) + '</span>';
      return '<label class="chk" for="' + id + '">' +
        '<input type="checkbox" id="' + id + '"><span>' + t + '</span></label>';
    }).join('');
    return '<div class="stage ' + cls + '"><div class="sh"><span class="no">' + no +
      '</span>' + esc(s.label) + '</div>' + items + '</div>';
  }).join('');
}

function smHTML(e) {
  var m = e.manual || {}, o = e.overview || {};
  var has = m.title || (m.causes || []).length || (m.actions || []).length ||
            (o.reasons || []).length;
  if (!has) {
    return '<details class="acc sm"><summary>S/M Standard' +
      '<span class="src">공식</span></summary><div class="body">' +
      '<p class="note">이 Error 는 Service Manual 과 연결되지 않았습니다. ' +
      '없는 내용을 채우지 않았습니다.</p></div></details>';
  }
  var b = '';
  var codes = (e.codes && e.codes.length) ? e.codes : (e.code ? [e.code] : []);
  if (codes.length) b += '<h4>Error Code</h4><p>' + esc(codes.join(' / ')) + '</p>';
  if (o.etype || o.elevel) {
    // 처리 방식·랙 동작도 매뉴얼 값이다. 칸을 새로 만들지 않고 이 줄에 얹는다.
    b += '<h4>Error 분류</h4><p>' +
      esc([o.etype, o.elevel, o.tail].filter(Boolean).join(' · ')) + '</p>';
  }
  // 매뉴얼이 '무엇을 감시하다 이 에러를 냈는지' 적어 둔 것.
  // 건수와 무관한 근거라 CRM 기록이 얇은 Error 일수록 값지다 —
  // 어디부터 볼지 정하는 데 조치 통계보다 확실하다.
  if (o.watch) {
    b += '<h4>감시 부위 <span class="tag">S/M</span></h4><p>' + esc(o.watch) + '</p>';
  }
  // 언제 감시하다 이 에러를 냈는가 — 조치를 고르기 전에 **재현 조건**이 정해진다.
  // 시작 시에만 뜨는 에러를 분석 중에 재현하려 애쓰는 일이 없어진다.
  if (o.when) {
    b += '<h4>검출 시점 <span class="tag">S/M</span></h4><p>' + esc(o.when) + '</p>';
  }
  if (m.meaning) b += '<h4>Meaning</h4><p>' + esc(m.meaning) + '</p>';
  // 점검 기준 블록이 같은 내용을 수치 위주로 이미 싣는다 — 두 번 쓰지 않는다
  if ((o.reasons || []).length && !((e.specs || {}).detect || []).length) {
    b += '<h4>검출 조건</h4><ul>' +
      o.reasons.slice(0, 4).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
  }
  if ((m.causes || []).length) {
    b += '<h4>Probable Cause</h4><ul>' +
      m.causes.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
  }
  if ((m.actions || []).length) {
    b += '<h4>매뉴얼 표준 조치</h4><ul>' +
      m.actions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
  }
  if ((m.parts || []).length) {
    b += '<h4>S/M 부품 P/N</h4><p>' + esc(m.parts.slice(0, 6).join(' · ')) + '</p>';
  }
  if (m.note) b += '<div class="note">' + rich(m.note) + '</div>';
  return '<details class="acc sm"><summary>S/M Standard<span class="src">공식</span>' +
    '</summary><div class="body">' + b + '</div></details>';
}

/* 점검 기준 — "얼마여야 정상인가".
   조치 절차에는 "압력 확인" · "감도 조정" 이 많은데 기준값이 없어
   현장에서 매뉴얼을 다시 뒤져야 했다 (현장 요청 2026-08).
   두 층을 나눠 싣는다.
     조정 기준 = S/M 이 맞추라고 한 값   (Ch.4 Adjustment · Ch.5 Service Program)
     검출 기준 = S/M 이 에러로 보는 조건 (Ch.6 Error Messages 원문)
   전부 매뉴얼 원문이며 출처(절·쪽)를 같이 적는다. 추정은 넣지 않는다. */
function specsHTML(e) {
  var s = e.specs;
  if (!s) return '';
  var items = s.items || [], det = s.detect || [];
  if (!items.length && !det.length) return '';
  var b = '';
  if (items.length) {
    b += '<h4>조정 기준 — 얼마로 맞추는가</h4><table class="spt"><tbody>' +
      items.map(function (x) {
        return '<tr><th>' + esc(x[0]) + '</th><td>' + rich(x[1]) +
          '</td><td class="sq">' + esc(x[2] || '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    if (s.how) b += '<p class="muted">' + rich(s.how) + '</p>';
  }
  if (det.length) {
    b += '<h4>검출 기준 — S/M 이 Error 로 보는 조건' +
      (s.src ? ' <span class="sq">' + esc(s.src) + '</span>' : '') + '</h4><ul>' +
      det.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
  }
  if (s.note) b += '<div class="note">' + rich(s.note) + '</div>';
  b += '<div class="note">수치는 <b>Service Manual 표기 그대로</b>입니다. ' +
    '측정 조건(기동 중 / 분석 중)이 다르면 판정값도 다릅니다.</div>';
  var peek = '<span class="cz">' +
    esc(items.length ? items[0][1].replace(/<[^>]+>/g, '') : det[0]).slice(0, 28) +
    '</span>';
  return '<details class="acc sm" open><summary>점검 기준 (기준값)' + peek +
    '<span class="src">공식</span></summary><div class="body">' + b + '</div></details>';
}

function crmHTML(e) {
  var c = e.crm || {};
  var b = '';
  // 근거가 얇은 카드는 조치 위에 먼저 밝힌다. 조치를 본 **뒤에** 알려 주면
  // 이미 그대로 하고 있다. 확실한 두 가지(S/M · 부품 P/N)로 보낸다.
  // 현장이 직접 남긴 메모 — 집계에서 역산한 것이 아니라 사람이 적은 말이다.
  if (e.fieldnote) {
    b += '<div class="fieldnote"><b>현장 메모</b>' + esc(e.fieldnote) + '</div>';
  }
  if (e.warn && e.warn.why && e.warn.why.length) {
    b += '<div class="softwarn"><b>이 조치 순서는 근거가 얇습니다</b>' +
      '<ul>' + e.warn.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') +
      '</ul><span>위의 <b>S/M Standard</b> 와 아래 <b>관련 부품</b>(<b>S/M 지정</b> 배지가 있으면 그것부터)' +
      ' 을 함께 보고 판단하십시오.</span></div>';
  }
  var hasSteps = !!(e.steps && e.steps.length);
  b += '<h4>현장 조치 <span class="dim">(작업 기록 ' + num(c.base || 0) + '건 집계)</span></h4>' +
    (hasSteps ? '<div class="ckbar"><span id="ckn"></span>' +
      '<button type="button" class="ckreset" id="ckReset" hidden>처음부터</button></div>' : '') +
    stagesHTML(e.steps) + (hasSteps ? solveHTML() : '') +
    // 숫자의 뜻은 접어 둔다 — 현장에서는 조치가 먼저이고, 설명은 궁금할 때만
    '<details class="lg"><summary>숫자 보는 법</summary>' +
    '<p>앞의 <b>N건</b>은 그 조치를 한 횟수입니다. <b>양호로 끝남 N/M</b>은 그 조치를 한 방문 M건 중 ' +
    '마지막 실패 뒤에 이 조치가 적혀 있고 기록이 「양호」로 끝난 것이 N건이라는 뜻입니다. ' +
    '<b>조치와 「양호」가 함께 적혔다는 뜻이지, 그 조치가 원인을 해결했다는 증명은 아닙니다</b> ' +
    '(점검해 보니 양호했다는 기록도 들어갑니다). ' +
    '교체는 앞의 확인·세정·조정을 마친 뒤 마지막에 합니다.</p></details>';
  if (e.verify) b += '<h4>조치 후 확인</h4><p>' + rich(e.verify) + '</p>';
  if (e.caution) b += '<h4>주의사항</h4><p>' + rich(e.caution) + '</p>';
  // 원인은 조치 뒤에 둔다 — 조치 빈도에서 거꾸로 짚은 **추정**이라 근거 등급이 다르다
  if (e.cause || (e.cause_share && e.cause_share.items && e.cause_share.items.length)) {
    b += '<h4>원인 추정 <span class="tag est">추정 · 조치 빈도 기반</span></h4>' +
      (e.cause ? '<p>' + rich(e.cause) + '</p>' : '') + bar(e.cause_share);
  }
  return '<details class="acc crm" open><summary>현장 조치 · CRM Actual<span class="src">현장</span>' +
    '</summary><div class="body">' + b + '</div></details>';
}
/* 조치 결과 의견 — 이 Error 를 다시 만났을 때 어떤 조치가 실제로 통했는지 쌓는다.
   기기 안에는 마지막 답만 저장(ts-fbv), 보내는 것은 장비·Error 이름·답 하나뿐이다(익명, js/stat.js). */
var FB_STORE = 'ts-fbv', FB_CTX = null;
var FB_OPTS = [['y', '이 조치대로'], ['o', '다른 조치'], ['n', '해결 안 됨']];
function fbLoad() { try { return JSON.parse(localStorage.getItem(FB_STORE) || '{}') || {}; } catch (e) { return {}; } }
function solveHTML() {
  var cur = (FB_CTX && fbLoad()[CK_KEY]) || '';
  return '<div class="solve" id="solve"><div class="sq">이 Error는 어떻게 해결됐나요?</div>' +
    '<div class="sb" role="group" aria-label="해결 결과">' +
    FB_OPTS.map(function (o) {
      return '<button type="button" class="sbtn' + (cur === o[0] ? ' on' : '') + '" data-fb="' + o[0] +
        '" aria-pressed="' + (cur === o[0] ? 'true' : 'false') + '">' + o[1] + '</button>';
    }).join('') + '</div>' +
    '<div class="sn" id="solveNote">' + (cur ? '의견 고맙습니다. 다음 갱신에 반영됩니다.' :
      '누른 결과는 장비·Error 이름과 함께 익명으로 집계됩니다.') + '</div></div>';
}
function solveSet(res) {
  if (!FB_CTX || !CK_KEY) return;
  var o = fbLoad(), prev = o[CK_KEY] || '';
  if (prev === res) return;
  delete o[CK_KEY]; o[CK_KEY] = res;
  var ks = Object.keys(o);
  if (ks.length > 80) ks.slice(0, ks.length - 80).forEach(function (k) { delete o[k]; });
  try { localStorage.setItem(FB_STORE, JSON.stringify(o)); } catch (e) { /* 무시 */ }
  try { STAT.fb(FB_CTX.dev, FB_CTX.en, res); } catch (ex) { /* 통계는 화면을 막지 않는다 */ }
  document.querySelectorAll('#solve .sbtn').forEach(function (b) {
    var on = b.dataset.fb === res;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  var n = document.getElementById('solveNote');
  if (n) n.textContent = '의견 고맙습니다. 다음 갱신에 반영됩니다.';
}

/* 출동 전 챙길 부품 — 접힌 Related Parts 를 열지 않아도 상위 3개가 조치 바로 밑에 보인다 */
function quickPartsHTML(e) {
  var c = e.crm || {};
  var pn = c.pn || e.pn || [];
  if (!pn.length) return '';
  var nv = c.pn_n || e.pn_n || 0;
  return '<div class="card qp"><h3>출동 전 챙길 부품</h3>' +
    (nv && nv < 3 ? '<p class="dim">방문 ' + nv + '건의 기록 — 통계가 아닙니다</p>' : '') +
    pn.slice(0, 3).map(function (r) {
      return '<div class="qr"><span class="nm">' + esc(r.name) +
        (r.pn ? '<i class="pn' + (r.old ? ' old' : '') + '">' + esc(r.pn) + '</i>'
              : '<i class="pn no">P/N 미등록</i>') +
        (r.sm ? '<em class="smpn">S/M 지정</em>' : '') + '</span>' +
        '<span class="q">' + num(r.n) + '건</span></div>';
    }).join('') +
    '<button type="button" class="qall" id="openParts">전체 부품·센서 보기</button></div>';
}

/* ── 조치 체크 진행: 이 기기에만 저장(Error 별) ── */
var CK_STORE = 'ts-ck', CK_KEY = '';
function ckLoad() { try { return JSON.parse(localStorage.getItem(CK_STORE) || '{}') || {}; } catch (e) { return {}; } }
function ckSaveAll(o) {
  try {
    var ks = Object.keys(o);
    if (ks.length > 60) {                    // 오래된 것부터 정리 (삽입 순서)
      ks.slice(0, ks.length - 60).forEach(function (k) { delete o[k]; });
    }
    localStorage.setItem(CK_STORE, JSON.stringify(o));
  } catch (e) { /* 저장이 안 돼도 화면은 그대로 */ }
}
function ckSync(save) {
  var boxes = document.querySelectorAll('.stage .chk input');
  var n = boxes.length, done = [];
  boxes.forEach(function (x) { if (x.checked) done.push(x.id); });
  if (save && CK_KEY) {
    var o = ckLoad(); delete o[CK_KEY];
    if (done.length) o[CK_KEY] = done;
    ckSaveAll(o);
  }
  var el = document.getElementById('ckn'), rb = document.getElementById('ckReset');
  if (el) el.textContent = n ? ('진행 ' + done.length + ' / ' + n) : '';
  if (rb) rb.hidden = !done.length;
}
function ckRestore() {
  var ids = ckLoad()[CK_KEY] || [];
  ids.forEach(function (id) {
    var x = document.getElementById(id);
    if (x && x.type === 'checkbox') { x.checked = true; x.closest('.chk').classList.add('done'); }
  });
  ckSync(false);
}

function itemsHTML(e) {
  var di = e.data_items;
  if (!di || !(di.items || []).length) return '';
  var b = di.items.map(function (x) {
    var acts = (x.acts || []).map(function (a) {
      var t = esc(a), cut = t.indexOf(' — ');
      if (cut > 0) t = t.slice(0, cut) + ' <span class="dim">— ' + t.slice(cut + 3) + '</span>';
      return '<li>' + t + '</li>';
    }).join('');
    var symp = (x.symp || []).filter(function (s) { return s.n; }).map(function (s) {
      var sa = (s.acts || []).map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('');
      return '<p style="margin:6px 0 2px"><b>' + esc(s.s) + '</b> <span class="dim">' +
        s.n + '건 언급</span></p>' + (sa ? '<ul>' + sa + '</ul>' : '');
    }).join('');
    var vv = (x.valve || []).map(function (v) {
      return '<span class="chip sm">' + esc(v) + '</span>';
    }).join('');
    return '<div style="border-top:1px solid var(--line);padding:8px 0 2px">' +
      '<h4 style="margin:0 0 4px">' + esc(x.item) +
      (x.sys ? ' <span class="chip sm">' + esc(x.sys) + ' 계열</span>' : '') +
      ' <span class="dim">' + x.n + '건 언급</span></h4>' +
      (acts ? '<ul>' + acts + '</ul>' : '') + symp +
      (vv ? '<div class="chips">' + vv + '</div>' : '') + '</div>';
  }).join('');
  return '<details class="acc dat"><summary>항목별로 나눠 보기 (WBC·RBC…)<span class="src">데이터</span>' +
    '</summary><div class="body">' +
    '<div class="note">' + esc(di.basis || '') +
    ' WBC 계열(WNR·WDF·RET·WPC 등)은 FCM 계통, RBC·HCT·PLT 는 RBC 계통입니다.</div>' +
    b + '</div></details>';
}

/* 스페셜 케이스 — 한 장비에서 같은 Error 로 90일 안에 4회 이상 다시 부른 건.
   평균 조치 통계에는 안 보이는 "무엇을 시도했고 끝에 뭘 했는지" 순서를 보여 준다. */
function specialHTML(e) {
  var sp = e.special || [];
  if (!sp.length) return '';
  var b = sp.map(function (c) {
    // 장시간 작업 — 방문 한 번인데 오래 걸린 건
    if (c.kind === 'long') {
      var li = (c.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
      var rp2 = (c.repl || []).map(function (x) {
        return '<span class="chip sm">' + esc(x) + '</span>';
      }).join('');
      return '<div class="spc"><h4><span class="k long">장시간</span> ' +
        c.hours + '시간' + (c.night ? ' <span class="k night">야간</span>' : '') +
        (c.d ? ' · ' + esc(c.d) : '') +
        (c.model ? ' <span class="dim">' + esc(c.model) + '</span>' : '') + '</h4>' +
        (li ? '<ul>' + li + '</ul>' : '') +
        (rp2 ? '<div class="chips">' + rp2 + '</div>' : '') + '</div>';
    }
    var vs = (c.visits || []).map(function (v, i) {
      var last = i === c.visits.length - 1;
      var li = (v.steps || []).map(function (s) {
        return '<li>' + esc(s) + '</li>';
      }).join('');
      return '<div class="sv' + (last ? ' last' : '') + '">' +
        '<div class="sh"><span class="no">' + (i + 1) + '</span>' + esc(v.d) +
        (last ? ' <span class="chip sm">마지막 방문</span>' : '') + '</div>' +
        (li ? '<ul>' + li + '</ul>' : '') + '</div>';
    }).join('');
    var rp = (c.repl || []).map(function (x) {
      return '<span class="chip sm">' + esc(x) + '</span>';
    }).join('');
    return '<div class="spc">' +
      '<h4><span class="k">반복</span> ' + c.n + '회 방문 · ' + c.days + '일' +
      (c.model ? ' <span class="dim">' + esc(c.model) + '</span>' : '') + '</h4>' +
      (rp ? '<p class="dim" style="margin:2px 0 6px">이 기간에 교체: </p>' +
            '<div class="chips">' + rp + '</div>' : '') +
      vs + '</div>';
  }).join('');
  // 난이도 배수 — 이 Error 가 평균보다 몇 배 자주 애먹었는지 (흔해서 뽑힌 것은 걸러짐)
  var lf = sp[0] && sp[0].lift;
  var lift = lf >= 1.5
    ? '<p><b>이 Error 는 평균보다 ' + lf + '배 자주 애먹었습니다.</b> ' +
      '<span class="dim">(같은 기준으로 센 전 장비 평균 대비)</span></p>' : '';
  // 같은 Error 라도 대부분은 한 번에 끝난다 — 겁먹지 않도록 대비를 먼저 보여 준다
  var d = sp[0] && sp[0].dist, dist = '';
  if (d && d.units >= 5) {
    var seg = [['one', d.one, '1회로 끝남', 'g1'],
               ['few', d.few, '2~3회', 'g2'],
               ['many', d.many, '4회 이상', 'g3']];
    dist = '<h4>이 Error 를 겪은 장비 ' + d.units + '대 — 몇 번 만에 끝났나</h4>' +
      '<div class="rbar">' + seg.map(function (s) {
        return s[1] ? '<i class="' + s[3] + '" style="flex:' + s[1] + '">' + s[1] + '</i>' : '';
      }).join('') + '</div><div class="rlg">' + seg.map(function (s) {
        return '<span><i class="' + s[3] + '"></i>' + s[2] + ' ' + s[1] + '대</span>';
      }).join('') + '</div>' +
      '<p class="dim" style="margin:4px 0 0">' +
      (d.one + d.few) + '대는 3회 안에 끝났습니다. 아래는 <b>' + d.many +
      '대에서 애먹은 기록</b>입니다 — 같은 Error 라도 늘 어려운 것은 아닙니다.</p>';
  }
  return '<details class="acc spec"><summary>스페셜 케이스 ' + sp.length +
    '건' + (lf >= 1.5 ? ' <span class="tag sp">' + lf + '배</span>' : '') +
    '<span class="src">현장</span></summary><div class="body">' + lift + dist +
    '<div class="note"><b>반복</b> = 같은 장비에서 90일 안에 4회 이상 다시 방문. ' +
    '<b>장시간</b> = 한 방문 8시간 이상. ' +
    '<b>마지막 조치가 정답이라는 뜻은 아닙니다</b> — 그 뒤로 기록이 없다는 뜻입니다.</div>' +
    b + '</div></details>';
}

/* ──────────────────────────────────────────────────────────────────────────
   Hydraulic Diagram — 전체 화면 뷰어 (현장 요청 2026-11-10)

   바뀐 것: 카드 안에서 키우던 것을 **다른 창**으로 띄우고,
   두 손가락으로 오므리고 펴서 확대·축소한다.

   왜 카드 안이 아니라 다른 창인가
     카드 안에서 키우면 세로 78vh 안에 갇혀 도면 한 줄도 다 안 보인다.
     전체 화면이면 가로를 다 쓴다 — 밸브 둘 사이 배관을 한눈에 따라갈 수 있다.
   ────────────────────────────────────────────────────────────────────────── */

function diagHTML(e) {
  // Hydraulic Diagram 조각 — 그 Error 의 밸브를 표시한 원본 도면
  if (!e || !e.diag || !e.diag.img) return '';
  var d = e.diag;
  return '<div class="card acc-card diagcard"><h3>Hydraulic Diagram ' +
    '<span class="tag">S/M</span></h3>' +
    '<div class="diagnote">' + esc(d.note || '') +
    (d.valves && d.valves.length ? ' — <b>' + esc(d.valves.join(' · ')) + '</b>' : '') +
    '</div><div class="diagwrap" data-focus="' +
    esc((d.focus || []).join(',')) + '" onclick="diagOpen(this)">' +
    // 데이터가 옛 .jpg(폭 ≤1000px)를 가리켜도 같은 이름의 고해상도 .webp(폭 ~2600px)를 먼저 쓴다.
    // .webp 가 없으면 onerror 로 원래 .jpg 로 되돌린다.
    '<img src="img/diag/' + esc(d.img.replace(/\.jpe?g$/i, '.webp')) +
    '" data-fb="img/diag/' + esc(d.img) +
    '" onerror="if(this.dataset.fb&&this.getAttribute(\'src\')!==this.dataset.fb)this.src=this.dataset.fb" ' +
    'alt="Hydraulic Diagram" loading="lazy">' +
    '<span class="diaghint">탭하면 전체 화면</span></div></div>';
}

/* ── 뷰어 상태 ───────────────────────────────────────────────────────────── */
var DV = null;

function dvBuild() {
  var el = document.createElement('div');
  el.className = 'dv';
  el.id = 'dv';
  el.innerHTML =
    '<div class="dvbar">' +
      '<b class="dvt">S/M 도면</b><span class="dvv"></span>' +
      '<button type="button" class="dvf">전체</button>' +
      '<button type="button" class="dvx" aria-label="닫기">닫기</button>' +
    '</div>' +
    '<div class="dvstage"><img alt="Hydraulic Diagram" draggable="false"></div>' +
    '<div class="dvtip">두 손가락으로 오므리고 펴서 확대·축소 · 두 번 탭하면 밸브 자리</div>';
  document.body.appendChild(el);
  var st = el.querySelector('.dvstage');
  DV = { el: el, stage: st, img: el.querySelector('img'),
         s: 1, x: 0, y: 0, min: 1, max: 6, bw: 0, bh: 0,
         focus: null, pin: 0, moved: false, lastTap: 0, open: false };

  el.querySelector('.dvx').addEventListener('click', function () { diagClose(); });
  el.querySelector('.dvf').addEventListener('click', function () { dvToggle(); });

  // 터치 — 한 손가락은 밀기, 두 손가락은 확대·축소
  st.addEventListener('touchstart', dvTouch, { passive: false });
  st.addEventListener('touchmove', dvTouch, { passive: false });
  st.addEventListener('touchend', dvTouch, { passive: false });
  st.addEventListener('touchcancel', dvTouch, { passive: false });

  // iOS Safari 는 touch 를 막아도 제 나름의 확대 제스처를 또 보낸다 — 함께 막는다
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) {
    st.addEventListener(n, function (ev) { ev.preventDefault(); });
  });

  // PC — 휠로 확대, 끌어서 밀기, 두 번 눌러 되돌리기
  st.addEventListener('wheel', dvWheel, { passive: false });
  st.addEventListener('mousedown', dvDown);
  // 브라우저는 두 번 탭을 dblclick 으로도 한 번 더 보낸다 —
  // 그대로 두면 dvTap 과 둘이 토글해 서로 되돌려 놓는다 (아무 일도 안 일어난 것처럼 보인다).
  st.addEventListener('dblclick', function (ev) {
    ev.preventDefault();
    if (Date.now() - (DV.touchAt || 0) < 700) return;   // 손가락으로 한 것은 dvTap 이 이미 처리했다
    dvToggle();
  });

  DV.img.addEventListener('load', function () { dvLayout(true); });
  window.addEventListener('resize', function () { if (DV && DV.open) dvLayout(false); });
  return DV;
}

function diagOpen(w) {
  if (locking) return;
  var im = w.querySelector('img');
  if (!im || !im.getAttribute('src')) return;
  if (!DV) dvBuild();

  // 밸브 이름은 카드의 설명 줄에서 가져온다 (도면과 함께 떠 있어야 쓸모가 있다)
  var card = w.parentNode, vb = card ? card.querySelector('.diagnote b') : null;
  DV.el.querySelector('.dvv').textContent = vb ? vb.textContent : '';

  var f = (w.getAttribute('data-focus') || '').split(',').map(Number);
  DV.focus = (f.length === 4 && f[2] > 0 && f[3] > 0) ? f : null;

  var src = im.getAttribute('src');
  DV.el.classList.add('on');
  document.documentElement.classList.add('dvlock');
  DV.open = true;
  if (DV.img.getAttribute('src') === src && DV.img.complete) dvLayout(true);
  else DV.img.setAttribute('src', src);

  // 안드로이드 뒤로가기·스와이프로 닫히게 한다 (주소는 그대로 두어 라우터를 건드리지 않는다)
  try { history.pushState({ dv: 1 }, '', location.href); } catch (err) {}
}

function diagClose(fromPop) {
  if (!DV || !DV.open) return;
  DV.open = false;
  DV.el.classList.remove('on');
  document.documentElement.classList.remove('dvlock');
  if (!fromPop) { try { history.back(); } catch (err) {} }
}

window.addEventListener('popstate', function () { if (DV && DV.open) diagClose(true); });
window.addEventListener('hashchange', function () { if (DV && DV.open) diagClose(true); });
document.addEventListener('keydown', function (ev) {
  if (!DV || !DV.open) return;
  if (ev.key === 'Escape') diagClose();
  if (ev.key === '0') { DV.s = DV.min; dvClamp(); dvApply(180); }
});

/* ── 자리 잡기 ───────────────────────────────────────────────────────────── */
function dvLayout(reset) {
  var st = DV.stage, im = DV.img;
  var VW = st.clientWidth, VH = st.clientHeight;
  var nw = im.naturalWidth || 1, nh = im.naturalHeight || 1;
  // 배율 1 = 화면에 꼭 맞는 크기. 여기서부터 키운다.
  var k = Math.min(VW / nw, VH / nh);
  DV.bw = nw * k; DV.bh = nh * k;
  im.style.width = DV.bw + 'px';
  im.style.height = DV.bh + 'px';
  DV.min = 1;
  DV.max = Math.max(3, Math.min(10, (nw / Math.max(DV.bw, 1)) * 1.4));
  // 글자가 읽히는 배율. 도면을 2600px 로 뽑는데 휴대폰 화면 폭은 390px 이라
  // '화면에 꼭 맞게' 띄우면 밸브 번호가 한 글자도 안 읽힌다.
  // 원본의 42% 쯤부터 읽히므로 그 아래로는 처음부터 띄우지 않는다.
  DV.read = Math.min(DV.max, Math.max(1, (nw / Math.max(DV.bw, 1)) * 0.42));
  // 원본 해상도. 이보다 키우면 그때부터는 뭉갠 그림이라 처음부터 그렇게 띄우지 않는다
  // (손가락으로 더 키우는 것은 막지 않는다 — 가까이 보고 싶을 때가 있다).
  DV.nat = Math.max(1, nw / Math.max(DV.bw, 1));
  if (reset) dvFocus(true); else { dvClamp(); dvApply(0); }
}

function dvFocus(instant) {
  // 처음 열 때는 표시한 밸브 자리를 가운데에 놓는다 —
  // 왼쪽 위 구석을 보여 주면 대개 도면 제목이 나오고, 그건 쓸모가 없다.
  var f = DV.focus, st = DV.stage;
  var VW = st.clientWidth, VH = st.clientHeight, s = DV.min, cx = .5, cy = .5;
  if (f) {
    // 밸브 묶음이 화면의 90% 를 차지하게 — 둘레 배관이 같이 보여야 따라갈 수 있다
    s = Math.min(VW / (f[2] * DV.bw), VH / (f[3] * DV.bh)) * 0.9;
    cx = f[0] + f[2] / 2; cy = f[1] + f[3] / 2;
  }
  // 밸브 4개가 도면 양 끝에 흩어져 있으면 넷을 다 담으려다 글자가 안 읽히는 배율이 나온다.
  // 그럴 때는 넷을 다 보여 주기를 포기하고 **읽히는 배율**을 택한다 — 미는 건 손가락으로 된다.
  s = Math.max(s, DV.read || 1);
  s = Math.min(s, DV.nat || DV.max);
  DV.s = Math.max(DV.min, Math.min(DV.max, s));
  DV.x = VW / 2 - cx * DV.bw * DV.s;
  DV.y = VH / 2 - cy * DV.bh * DV.s;
  dvClamp(); dvApply(instant ? 0 : 200); dvLabel();
}

function dvClamp() {
  var st = DV.stage, VW = st.clientWidth, VH = st.clientHeight;
  var w = DV.bw * DV.s, h = DV.bh * DV.s;
  DV.x = w <= VW ? (VW - w) / 2 : Math.min(0, Math.max(VW - w, DV.x));
  DV.y = h <= VH ? (VH - h) / 2 : Math.min(0, Math.max(VH - h, DV.y));
}

function dvApply(ms) {
  DV.img.style.transition = ms ? 'transform ' + ms + 'ms ease' : 'none';
  DV.img.style.transform =
    'translate3d(' + DV.x.toFixed(1) + 'px,' + DV.y.toFixed(1) + 'px,0) scale(' + DV.s.toFixed(4) + ')';
}

function dvZoomAt(ns, mx, my) {
  // 손가락(또는 마우스) 아래의 점이 제자리에 있도록 — 이게 없으면 확대할 때마다 딴 데로 튄다
  ns = Math.max(DV.min, Math.min(DV.max, ns));
  DV.x = mx - (mx - DV.x) * (ns / DV.s);
  DV.y = my - (my - DV.y) * (ns / DV.s);
  DV.s = ns;
}

function dvToggle() {
  // 전체 보기 ↔ 밸브 자리. 두 번 탭해도, 위 버튼을 눌러도 같다.
  if (DV.s > DV.min * 1.05) { DV.s = DV.min; dvClamp(); dvApply(200); }
  else dvFocus(false);
  dvLabel();
}

function dvLabel() {
  var b = DV.el.querySelector('.dvf');
  if (b) b.textContent = DV.s > DV.min * 1.05 ? '전체' : '밸브 자리';
}

/* ── 터치 ────────────────────────────────────────────────────────────────── */
function dvDist(t) {
  var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}
function dvMid(t) {
  return [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
}

function dvTouch(e) {
  var t = e.touches, n = t.length, r;
  if (e.type === 'touchstart') {
    DV.moved = false;
    if (n >= 2) {
      DV.pin = dvDist(t); DV.ps = DV.s;
      var m = dvMid(t); DV.pmx = m[0]; DV.pmy = m[1];
    } else if (n === 1) { DV.pin = 0; DV.px = t[0].clientX; DV.py = t[0].clientY; }
    return;
  }
  if (e.type === 'touchmove') {
    e.preventDefault();              // 페이지가 같이 움직이면 도면을 못 민다
    if (n >= 2 && DV.pin) {
      var d = dvDist(t), m2 = dvMid(t);
      r = DV.stage.getBoundingClientRect();
      dvZoomAt(DV.ps * (d / DV.pin), m2[0] - r.left, m2[1] - r.top);
      DV.x += m2[0] - DV.pmx; DV.y += m2[1] - DV.pmy;   // 두 손가락을 같이 옮기면 밀린다
      DV.pmx = m2[0]; DV.pmy = m2[1];
      DV.moved = true; dvClamp(); dvApply(0);
    } else if (n === 1 && !DV.pin) {
      var dx = t[0].clientX - DV.px, dy = t[0].clientY - DV.py;
      DV.x += dx; DV.y += dy;
      DV.px = t[0].clientX; DV.py = t[0].clientY;
      if (Math.abs(dx) + Math.abs(dy) > 2) DV.moved = true;   // 손 떨림은 탭으로 본다
      dvClamp(); dvApply(0);
    }
    return;
  }
  // touchend · touchcancel
  DV.touchAt = Date.now();
  if (n === 0) {
    if (!DV.moved && e.type === 'touchend') dvTap();
    DV.pin = 0;
  } else if (n === 1) {
    // 두 손가락 중 하나를 떼면 남은 손가락으로 이어서 민다
    DV.pin = 0; DV.px = t[0].clientX; DV.py = t[0].clientY;
  }
}

function dvTap() {
  var now = Date.now();
  if (now - DV.lastTap < 300) { DV.lastTap = 0; dvToggle(); }
  else DV.lastTap = now;
}

/* ── PC ──────────────────────────────────────────────────────────────────── */
function dvWheel(e) {
  e.preventDefault();
  var r = DV.stage.getBoundingClientRect();
  dvZoomAt(DV.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX - r.left, e.clientY - r.top);
  dvClamp(); dvApply(0);
}

function dvDown(e) {
  e.preventDefault();
  var sx = e.clientX, sy = e.clientY;
  function mv(ev) {
    DV.x += ev.clientX - sx; DV.y += ev.clientY - sy;
    sx = ev.clientX; sy = ev.clientY;
    dvClamp(); dvApply(0);
  }
  function up() {
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('mouseup', up);
  }
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
}

function swNoteHTML(e) {
  // PC·소프트웨어 계열은 조치 통계를 싣지 않는다 — 왜 비었는지 밝혀 적는다
  if (!e || !e.swnote) return '';
  return '<div class="swnote">' + e.swnote + '</div>';
}

function partsHTML(e) {
  // p1 은 e.crm 아래, p2(전체 에러)는 최상위에 있다 — 둘 다 읽는다
  var c = e.crm || {};
  var pn = c.pn || e.pn || [], named = c.named || e.named || [],
      sens = c.sensors || e.sensors || [];
  if (!pn.length && !named.length && !sens.length) return '';
  var b = '';
  if (pn.length) {
    // 많이 교체한 순 — 출동 전에 위에서부터 챙기면 된다 (파이프라인이 건수순 정렬)
    // 표본이 몇 건뿐이면 '통계' 가 아니라 '기록' 이다 — 그렇게 밝혀 적는다.
    // TS-10·HISCL 은 부품이 청구된 방문 자체가 16~22건뿐이다 (현장 결정 2026-08).
    var nv = c.pn_n || e.pn_n || 0;
    b += '<h4>많이 교체한 순 — 출동 전 챙길 부품</h4>' +
      (nv && nv < 3
        ? '<div class="thin">방문 <b>' + nv + '건</b>의 기록입니다 — 통계가 아닙니다. ' +
          '그때 한 번 그 부품을 썼다는 뜻으로만 보십시오.</div>'
        : (nv ? '<div class="thin ok">방문 ' + nv + '건에서 집계했습니다.</div>' : '')) +
      '<table class="pt"><tbody>' +
      pn.slice(0, 10).map(function (r, i) {
        return '<tr><td class="nm"><b class="rk">' + (i + 1) + '</b>' + esc(r.name) +
          (r.pn ? '<span class="pn' + (r.old ? ' old' : '') + '">' + esc(r.pn) + '</span>'
                : '<span class="pn no">P/N 미등록</span>') +
          // 같은 부품인데 더 최근에 쓴 P/N 이 따로 있으면 그쪽을 발주해야 한다
          (r.sm ? '<span class="smpn">S/M 지정</span>' : '') +
          (r.disc ? '<span class="newpn disc">' + esc(r.disc) + ' 단종</span>' : '') +
          (r.old ? '<span class="newpn">현행 ' + esc(r.old) +
            (r.oldname ? ' · ' + esc(r.oldname) : '') + '</span>' : '') +
          (r.last ? '<span class="lastuse">마지막 발주 ' + esc(r.last) + '</span>' : '') +
          '</td><td class="q">' + num(r.n) + '건</td></tr>';
      }).join('') + '</tbody></table>';
  }
  if (named.length) {
    b += '<h4>기록에 적힌 이름 (P/N 없음)</h4><div class="chips">' +
      named.slice(0, 8).map(function (x) {
        return '<span class="chip">' + esc(x[0]) + '<i>' + x[1] + '</i></span>';
      }).join('') + '</div>';
  }
  if (sens.length) {
    b += '<h4>센서</h4><div class="chips">' +
      sens.slice(0, 8).map(function (x) {
        return '<span class="chip">' + esc(x[0]) + '<i>' + x[1] + '</i></span>';
      }).join('') + '</div>';
  }
  b += '<div class="note">건수는 그 Part 가 이 Error 방문에서 청구된 <b>방문 수</b>이고, ' +
       '<b>마지막 발주</b>는 그 P/N 을 마지막으로 발주한 달입니다. ' +
       '<b class="oldtag">구형</b> 이 붙은 것은 같은 부품의 더 최근 P/N 이 따로 있다는 뜻이니 ' +
       '<b>현행</b> 번호로 발주하십시오. ' +
       '많이 교체한 순으로 정렬했습니다. 발주 전 P/N 을 다시 확인하십시오.</div>';
  // 접힌 상태에서도 1위 부품이 보이게 — 출동 전에 펼치지 않고 확인할 수 있다
  var top = pn.length ? pn[0] : null;
  var peek = top
    ? '<span class="cz">' + esc(top.name) +
      (pn.length > 1 ? ' 외 ' + (pn.length - 1) : '') + '</span>' : '';
  return '<details class="acc crm" id="relParts"><summary>Related Parts' + peek +
    '<span class="src">현장</span></summary><div class="body">' + b + '</div></details>';
}

function relatedHTML(e, dev) {
  var co = e.co || [];
  if (!co.length) return '';
  var chips = co.map(function (x) {
    return '<button class="chip" data-find="' + esc(x[0]) + '" data-fdev="' + esc(dev) + '">' + esc(x[0]) +
      '<i>' + x[1] + '</i></button>';
  }).join('');
  return '<details class="acc dat"><summary>Related Errors<span class="src">데이터</span>' +
    '</summary><div class="body"><h4>같은 방문에 함께 기록된 Error</h4>' +
    '<div class="chips">' + chips + '</div>' +
    '<div class="note">같이 뜬 것일 뿐, 어느 쪽이 원인인지는 확인되지 않았습니다.</div>' +
    '</div></details>';
}

function quoteHTML(r) {
  var cut = r.cut ? ' <span class="dim">(다른 Error 동반 방문 — 이 Error 구간만 발췌)</span>' : '';
  return '<blockquote><em>' + esc(r.date) + ' · ' + esc(r.inst) + ' · ' + esc(r.model) +
    cut + '</em>' + esc(r.text) + '</blockquote>';
}

function recordsHTML(e, more) {
  var rs = e.records || [];
  if (!rs.length && !e.quote) return '';
  if (!rs.length && e.quote) rs = [e.quote];
  var b = rs.slice(0, 3).map(quoteHTML).join('');
  var btn = more ? '<button class="more" id="moreCases" data-n="' + more +
    '">비슷한 사례 ' + more + '건 더 보기</button>' : '';
  return '<details class="acc crm"><summary>작업 기록 원문<span class="src">현장</span>' +
    '</summary><div class="body"><div id="cwrap">' + b + '</div>' + btn +
    '<div class="note">CRM 작업 내용을 <b>고치지 않고</b> 그대로 옮긴 것입니다. ' +
    '한 방문에 Error 가 둘 이상이면 이 Error 와 이어지는 구간만 싣고, ' +
    '가를 수 없으면 싣지 않습니다.</div>' +
    '</div></details>';
}

/* 사례를 "더" 가 아니라 "다르게" 보여 준다.
   손댄 구성품·교체 여부로 걸러 볼 수 있게 칩을 만든다. 칩은 데이터에서 나온 것만 쓴다. */
function chipsOf(cases) {
  var cnt = {}, i, j, c;
  for (i = 0; i < cases.length; i++) {
    c = cases[i];
    for (j = 0; j < (c.tags || []).length; j++) bump(c.tags[j]);
    for (j = 0; j < (c.comps || []).length; j++) bump(c.comps[j]);
  }
  function bump(k) { cnt[k] = (cnt[k] || 0) + 1; }
  // 전부에 붙은 칩은 걸러 낼 것이 없으니 뺀다
  return Object.keys(cnt)
    .filter(function (k) { return cnt[k] >= 2 && cnt[k] < cases.length; })
    .sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 8)
    .map(function (k) { return { k: k, n: cnt[k] }; });
}

function casesListHTML(cases, sel) {
  var use = cases.filter(function (c) {
    if (!sel) return true;
    return (c.tags || []).indexOf(sel) >= 0 || (c.comps || []).indexOf(sel) >= 0;
  });
  if (!use.length) return '<div class="empty">해당하는 사례가 없습니다</div>';
  return use.map(function (c) {
    var tg = (c.tags || []).concat(c.valves || []).map(function (t) {
      return '<span class="chip sm">' + esc(t) + '</span>';
    }).join('');
    var cut = c.cut ? ' <span class="dim">(다른 Error 동반 방문 — 이 Error 구간만 발췌)</span>' : '';
    return '<blockquote><em>' + esc(c.date) + ' · ' + esc(c.inst) + ' · ' + esc(c.model) +
      cut + '</em>' + esc(c.text) + (tg ? '<div class="chips">' + tg + '</div>' : '') +
      '</blockquote>';
  }).join('');
}

function openCases(dev, file, key, idx, btn) {
  btn.disabled = true;
  btn.textContent = '불러오는 중…';
  var p = CASES[dev] ? Promise.resolve(CASES[dev])
                     : getJSON(file).then(function (j) { CASES[dev] = j; return j; });
  p.then(function (j) {
    var box = ((j.items || {})[key] || {})[idx];
    if (!box) { btn.textContent = '사례가 없습니다'; return; }
    CBOX = box;
    var chips = chipsOf(box.cases);
    var host = document.createElement('div');
    host.className = 'cases';
    host.innerHTML =
      '<div class="note">아래는 같은 Error 로 기록된 <b>' + box.pool +
      '건</b> 중 접근이 서로 다른 <b>' + box.cases.length + '건</b>입니다. ' +
      '많이 나온 순서가 아니라 <b>손댄 곳이 겹치지 않는 순서</b>로 골랐습니다.</div>' +
      (chips.length ? '<div class="chips filt"><button class="chip on" data-f="">전체</button>' +
        chips.map(function (c) {
          return '<button class="chip" data-f="' + esc(c.k) + '">' + esc(c.k) +
            ' <i>' + c.n + '</i></button>';
        }).join('') + '</div>' : '') +
      '<div id="clist">' + casesListHTML(box.cases, '') + '</div>';
    btn.parentNode.replaceChild(host, btn);
    var f = host.querySelector('.filt');
    if (f) {
      f.addEventListener('click', function (ev) {
        var t = ev.target.closest ? ev.target.closest('button') : null;
        if (!t) return;
        var all = f.querySelectorAll('button'), i;
        for (i = 0; i < all.length; i++) all[i].className = 'chip';
        t.className = 'chip on';
        $('#clist', host).innerHTML = casesListHTML(CBOX.cases, t.getAttribute('data-f'));
      });
    }
  }).catch(function () {
    btn.disabled = false;
    btn.textContent = '사례를 불러오지 못했습니다 — 다시 시도';
  });
}

function dataHTML(e) {
  var r = e.recur || {}, b = '';
  if (r.base >= 10) {
    b += '<h4>재발</h4><p>같은 Serial 30일 내 <b>' + r.p30 + '%</b> · 90일 ' + r.p90 +
      '% <span class="muted">(판정 ' + r.base + '건)</span></p>';
  }
  if (e.models) b += '<h4>모델 분포</h4><p>' + esc(e.models) + '</p>';
  var v = (e.valves && e.valves.crm) || e.valve || [];
  if (v.length) {
    b += '<h4>Valve No.</h4><div class="chips">' +
      v.slice(0, 10).map(function (x) { return '<span class="chip">' + esc(x) + '</span>'; }).join('') +
      '</div>';
  }
  if (e.vfn && e.vfn.items && e.vfn.items.length) {
    b += '<h4>Valve 기능 — S/M Ch.2 원문</h4><ul>' +
      e.vfn.items.map(function (x) {
        return '<li><b>' + esc(x[0]) + '</b> — ' + esc(x[1]) + '</li>';
      }).join('') + '</ul>';
  }
  if ((e.crm || {}).skipped) {
    b += '<div class="note">이 Error 로 기록된 방문 중 <b>' + e.crm.skipped +
      '건</b>은 작업 내용에서 이 Error 와 이어지는 구간을 찾지 못해 집계에서 제외했습니다.</div>';
  }
  if (!b) return '';
  return '<details class="acc dat"><summary>Data<span class="src">데이터</span>' +
    '</summary><div class="body">' + b + '</div></details>';
}

/* ── 피드백 ────────────────────────────────────────────
   현장 엔지니어가 틀린 곳을 바로 알려 줄 수 있게 한다.
   서버가 없으므로 mailto 로 연다 — 장비·Error·코드·데이터 버전은 본문에
   미리 박아 둔다. 어느 화면에서 보낸 것인지 되묻지 않아도 되게. */
var FEEDBACK_TO = 'hmson@sysmex.co.kr';   /* 받는 사람 — 바꾸려면 여기만 고친다 */

function fbLink(dev, e, part) {
  /* CN 처럼 코드가 수십 개인 Error 가 있다 — 메일 본문이 길어지면 잘리는
     메일 앱이 있어 앞의 6개만 넣는다. 어느 Error 인지는 이것으로 충분하다. */
  var cs = (e.codes && e.codes.length) ? e.codes : (e.code ? [e.code] : []);
  var codes = cs.length
    ? cs.slice(0, 6).join(' / ') + (cs.length > 6 ? ' 외 ' + (cs.length - 6) + '개' : '')
    : '코드 없음';
  var subj = '[실마리] ' + dev + ' · ' + e.en;
  var body = [
    '아래 줄은 자동으로 채워졌습니다. 그대로 두고 위에 적어 주십시오.',
    '',
    '무엇이 틀렸는지 / 실제로는 어떻게 해결했는지:',
    '',
    '',
    '──────────────────────────',
    '장비   : ' + dev,
    'Error  : ' + e.en + (e.ko ? ' (' + e.ko + ')' : ''),
    'Code   : ' + codes,
    '위치   : ' + (part === '2' ? '전체 Error' : '주요 Error'),
    '데이터 : ' + ((META && META.v) || '?'),
    '기기   : ' + navigator.userAgent
  ].join('\n');
  return 'mailto:' + FEEDBACK_TO +
         '?subject=' + encodeURIComponent(subj) +
         '&body='    + encodeURIComponent(body);
}

function fbHTML(dev, e, part) {
  return '<div class="card fb">' +
    '<p>이 내용이 틀렸거나, 실제로는 다르게 해결하셨습니까?<br>' +
    '알려 주시면 다음 갱신에 반영합니다. 장비·Error·데이터 버전은 자동으로 들어갑니다.</p>' +
    '<a class="fbbtn" href="' + esc(fbLink(dev, e, part)) + '">내용 고쳐주세요</a>' +
    '<p class="muted">메일 앱이 열리지 않으면 <b>' + esc(FEEDBACK_TO) + '</b> 로 보내 주십시오.</p>' +
    '</div>' +
    // 조치 화면마다 한 줄. 홈의 전체 고지와 같은 내용을 줄인 것이다.
    '<p class="discline">CRM 수리 이력 기반 <b>참고자료</b>입니다. ' +
    '최종 조치는 정식 <b>Service Manual · IFU</b> 를 따릅니다.</p>';
}

/* ── 원인 (현장 기록) ──────────────────────────────────
   CRM '원인 및 결과' 열에 엔지니어가 직접 적은 원인. 조치 빈도에서 역산한
   추정과 성격이 다르므로 따로 둔다. 기본은 접어 두어 조치 화면을 안 밀어낸다. */
function notesHTML(e) {
  var ns = e.notes || (e.crm || {}).notes || [];
  if (!ns.length) return '';
  var peek = '<span class="cz">' + esc(ns[0][0].slice(0, 26)) +
    (ns.length > 1 ? ' 외 ' + (ns.length - 1) : '') + '</span>';
  return '<details class="acc crm"><summary>원인 (현장 기록)' + peek +
    '<span class="src">현장</span></summary><div class="body">' +
    '<ul class="cz-list">' + ns.map(function (x) {
      return '<li>' + rich(x[0]) +
        (x[1] > 1 ? ' <span class="dim">— ' + x[1] + '건</span>' : '') + '</li>';
    }).join('') + '</ul>' +
    '<div class="note">CRM 의 <b>원인 및 결과</b> 칸에 엔지니어가 직접 적은 내용입니다. ' +
    '숫자로 거꾸로 짚은 추정이 아니라 <b>사람이 적어 둔 원인</b>이며, 정형 문구는 걸렀습니다.</div>' +
    '</div></details>';
}

function renderError(dev, part, idx) {
  var d = devOf(dev);
  if (!d) return go('');
  backEl.hidden = false;
  homeEl.hidden = false;
  view.innerHTML = '<div class="card"><div class="empty">불러오는 중…</div></div>';

  loadDevice(dev).then(function (j) {
    var key = part === '2' ? 'p2' : 'p1';
    var e = j.detail[key][idx];
    if (!e) { view.innerHTML = '<div class="card"><div class="empty">항목을 찾지 못했습니다</div></div>'; return; }

    titleEl.textContent = e.en;
    titleEl.className = 'long';   // 에러 이름은 잘리면 뜻을 잃는다
    subEl.textContent = d.name + ' · ' + (part === '2' ? '전체 Error' : '주요 Error');
    // 어느 Error 를 실제로 찾아보는지만 익명으로 센다 (js/stat.js 참고).
    // 목록을 스쳐 지나간 것이 아니라 **상세를 연 것**만 센다.
    try { STAT.view(dev, e.en); } catch (ex) { /* 통계는 절대 화면을 막지 않는다 */ }

    var codes = (e.codes && e.codes.length) ? e.codes : (e.code ? [e.code] : []);
    var r = e.recur || {};
    // 이 화면에서 필요한 숫자는 둘뿐이다 — 얼마나 나는가, 다시 나는가.
    // 재발률은 판정 건수 10건 미만이면 흔들리므로 아예 내지 않는다.
    var rp = (r.base >= 10) ? r.p30 : null;
    var sv = sevOf(rp);
    var factsHTML =
      '<div class="qf ' + sv + '">' +
      '<span><i>발생</i><b>' + num(e.n) + '건</b></span>' +
      '<span class="rc"><i>재발률</i><b>' +
      (rp == null ? '자료 부족' : rp + '% <em>' + sevWord(rp) + '</em>') + '</b></span>' +
      '<button type="button" class="qfi" id="qfInfo" aria-expanded="false" aria-controls="qfx">ⓘ 기준</button>' +
      '</div>' +
      '<p class="cap" id="qfx" hidden>' +
      (rp == null
        ? '재발을 판정할 만큼 기록이 쌓이지 않았습니다.'
        : '재발률은 같은 장비를 <b>30일 안에 다시</b> 부른 비율입니다 — ' +
          '앞선 방문이 있어 간격을 잴 수 있는 ' + num(r.base) + '건으로 셌습니다. ' +
          '이 Error 의 조치가 틀렸다는 뜻이 아니라, 같은 장비로 다시 방문한 비율입니다.<br>' +
          '<span class="rule">' + SEV_RULE + '</span>') +
      '</p>' +
      '<p class="basis">현장 기록 기반 순서이며 <b>공식 절차가 아닙니다</b> — 최종 조치는 S/M · IFU 를 따릅니다.</p>';

    var head =
      '<div class="card head">' +
      '<div class="r2" style="margin:0 0 7px">' +
      '<span class="tag dv" style="--dc:' + devColor(dev) + '">' + esc(dev) + '</span>' +
      // 코드가 수십 개인 Error 가 있다 (CN 38101~ 처럼). 머리말에는 앞의 몇 개만
      // 보이고 전체는 S/M Standard 안에 그대로 둔다 — 한 줄이 화면 폭을 밀어냈다.
      (codes.length ? '<span class="tag cd">' +
        esc(codes.slice(0, 3).join(' / ')) +
        (codes.length > 3 ? ' 외 ' + (codes.length - 3) + '개' : '') + '</span>'
                    : '<span class="tag no">코드 없음</span>') +
      (part === '2' ? '<span class="tag p2">전체</span>' : '') + '</div>' +
      '<h1>' + esc(e.en) + '</h1>' +
      (e.ko ? '<p class="ko">' + esc(e.ko) + '</p>' : '') +
      factsHTML +
      // '조치 순서 보기' 버튼은 뺐다 — 바로 밑에 CRM Actual 이 펼쳐진 채로 있어
      // 눌러도 같은 자리로 내려갈 뿐이었다 (현장 지적 2026-08-25).
      '</div>';

    var more = ((j.cn || {})[key] || {})[idx] || 0;
    CK_KEY = dev + '|' + key + '|' + idx;
    FB_CTX = { dev: dev, en: e.en };
    view.innerHTML = head + crmHTML(e) + quickPartsHTML(e) + specsHTML(e) + smHTML(e) + specialHTML(e) + itemsHTML(e) +
      swNoteHTML(e) + notesHTML(e) + partsHTML(e) + diagHTML(e) + relatedHTML(e, dev) + recordsHTML(e, more) + dataHTML(e) +
      fbHTML(dev, e, part);
    ckRestore();
    var mb = $('#moreCases');
    if (mb) {
      mb.addEventListener('click', function () {
        openCases(dev, j.cases_file, key, idx, mb);
      });
    }
    window.scrollTo(0, 0);
  }).catch(fail);
}

/* ── 화면 4: 검색 결과 ─────────────────────────────── */
function renderSearch(q, dev) {
  titleEl.textContent = '검색';
  subEl.textContent = '"' + q + '"' + (dev ? ' · ' + dev + ' 안에서' : '');
  backEl.hidden = false;
  homeEl.hidden = false;
  if (!INDEX) {
    view.innerHTML = '<div class="card"><div class="empty">검색 준비 중…</div></div>';
    ensureIndex().then(function () {
      if (decodeURIComponent(location.hash).indexOf('#/q/' + q) === 0) renderSearch(q, dev);
    }).catch(fail);
    return;
  }
  var rows = search(q, dev || null, 60);
  view.innerHTML =
    '<p class="muted" style="margin:0 0 8px">' + rows.length + '건' +
    (rows.length >= 60 ? ' (상위 60건만 표시)' : '') +
    (dev ? ' · <button class="chip" data-q="' + esc(q) + '">전체 장비에서 찾기</button>' : '') + '</p>' +
    listHTML(rows, '결과가 없습니다. Error 이름 일부 · Code · Part No. · Valve 번호로 찾아보십시오.');
}

/* ── 라우팅 ───────────────────────────────────────── */
function go(hash) { location.hash = hash ? '#/' + hash : '#/'; }

/* 지금 보고 있는 장비 — 장비 화면(#/d/XN)이나 그 장비 안의 검색 결과(#/q/검색어/XN)면 그 장비 */
var PH_DEFAULT = qEl.getAttribute('placeholder') || '';
function curDev() {
  var p = (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (p[0] === 'd' && p[1] && devOf(p[1])) return p[1];
  if (p[0] === 'q' && p[2] && devOf(p[2])) return p[2];
  return '';
}
function route() {
  if (locking) return;   // 잠긴 뒤에는 화면을 그리지 않는다
  var cd = curDev();
  qEl.setAttribute('placeholder', cd ? cd + ' 안에서 Error·코드·증상 찾기' : PH_DEFAULT);
  subEl.className = '';          // 홈에서 붙인 '문구' 서식을 되돌린다
  titleEl.className = '';        // 상세에서 붙인 '두 줄' 서식도 되돌린다
  fabSync();
  var h = (location.hash || '#/').replace(/^#\/?/, '');
  var p = h.split('/').filter(Boolean).map(decodeURIComponent);
  if (!p.length) { qEl.value = ''; qx.hidden = true; return renderHome(); }
  if (p[0] === 'q') { qEl.value = p[1] || ''; qx.hidden = !qEl.value; return renderSearch(p[1] || '', p[2] || ''); }
  if (p[0] === 'd') return renderDevice(p[1], p[2]);
  if (p[0] === 'e') return renderError(p[1], p[2], p[3]);
  if (p[0] === 'pm') return renderPM();
  return renderHome();
}

function fail(err) {
  view.innerHTML = '<div class="card"><div class="empty">데이터를 불러오지 못했습니다.<br>' +
    esc(err && err.message) + '</div></div>';
}

/* ── 이벤트 ───────────────────────────────────────── */
var tmr = null;
qEl.addEventListener('input', function () {
  qx.hidden = !qEl.value;
  clearTimeout(tmr);
  tmr = setTimeout(function () {
    var v = qEl.value.trim(), cd = curDev();
    if (!v) { if (location.hash.indexOf('#/q/') === 0) go(cd ? 'd/' + cd : ''); return; }
    var target = '#/q/' + encodeURIComponent(v) + (cd ? '/' + encodeURIComponent(cd) : '');
    if (location.hash.indexOf('#/q/') === 0) {
      history.replaceState(null, '', target);       // 타이핑 중에는 히스토리를 쌓지 않는다
      renderSearch(v, cd);
    } else {
      location.hash = target;
    }
  }, 120);
});
qEl.addEventListener('change', function () { remember(qEl.value.trim()); });
qEl.addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') { remember(qEl.value.trim()); qEl.blur(); }
});
qx.addEventListener('click', function () { var cd = curDev(); qEl.value = ''; qx.hidden = true; qEl.focus(); go(cd ? 'd/' + cd : ''); });
backEl.addEventListener('click', function () {
  if (history.length > 1) history.back(); else go('');
});
// 몇 단계를 들어갔든 한 번에 처음 화면으로
homeEl.addEventListener('click', function () {
  qEl.value = ''; qx.hidden = true;
  go('');
  window.scrollTo(0, 0);
});

document.addEventListener('click', function (ev) {
  var t = ev.target.closest('[data-go],[data-dev],[data-tab],[data-q],[data-find],#startTs');
  if (!t) return;
  if (t.id === 'startTs') {
    var s = document.querySelector('details.crm');
    if (s) { s.open = true; s.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    return;
  }
  if (t.dataset.go) { go('e/' + t.dataset.go); return; }
  if (t.dataset.dev) { go('d/' + t.dataset.dev); return; }
  if (t.dataset.tab) { go('d/' + location.hash.split('/')[2] + '/' + t.dataset.tab); return; }
  if (t.dataset.q) { qEl.value = t.dataset.q; go('q/' + encodeURIComponent(t.dataset.q)); return; }
  if (t.dataset.find) {
    // 연관 Error 칩은 그 장비 안에서만 찾는다 — 다른 장비의 같은 이름 Error 가 섞여 보이던 것
    qEl.value = t.dataset.find;
    go('q/' + encodeURIComponent(t.dataset.find) +
       (t.dataset.fdev ? '/' + encodeURIComponent(t.dataset.fdev) : ''));
  }
});

document.addEventListener('click', function (ev) {
  if (ev.target.id === 'saveAll') precacheAll(ev.target);
  if (ev.target.id === 'openGuide') openGuide(false);
  if (ev.target.closest('[data-go-pm]')) go('pm');
  if (ev.target.id === 'pmPdf') pmPdf();
  if (ev.target.id === 'pmCsv') pmCsv();
  if (ev.target.id === 'pmClear') {
    if (confirm('체크한 내용을 모두 지웁니다. 계속할까요?')) {
      try { localStorage.removeItem(PM_KEY); } catch (e) { /* 무시 */ }
      renderPM();
    }
  }
});

document.addEventListener('change', function (ev) {
  if (ev.target.matches('.chk input')) {
    ev.target.closest('.chk').classList.toggle('done', ev.target.checked);
    if (ev.target.closest('.stage')) ckSync(true);
  }
});
document.addEventListener('click', function (ev) {
  var id = ev.target.id;
  if (id === 'qfInfo') {
    var x = document.getElementById('qfx'), open = x.hidden;
    x.hidden = !open; ev.target.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  var fbb = ev.target.closest && ev.target.closest('[data-fb]');
  if (fbb) solveSet(fbb.dataset.fb);
  if (id === 'ckReset') {
    document.querySelectorAll('.stage .chk input').forEach(function (b) {
      b.checked = false; b.closest('.chk').classList.remove('done');
    });
    ckSync(true);
  }
  if (id === 'openParts') {
    var d = document.getElementById('relParts');
    if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }
});

window.addEventListener('hashchange', route);

/* ── 잠금 화면 ─────────────────────────────────────── */
/* 2026-12-18 (FS Portal 374): 비밀번호 입력을 없앴다. 실마리는 FS Portal 안에서만 열리고,
   포털이 승인된 직원에게 열쇠(풀린 키)를 이 기기의 같은 자리(sysmex-ts-key)에 넣어 준다.
   데이터 잠금(AES-256-GCM)은 그대로 — 주소만 알아서는 읽을 수 없다.
   비밀번호는 관리자가 FS Portal 「실마리 연결」에서 한 번 넣는다. */
var PORTAL_URL = 'https://balhm12.github.io/fs-talk/#app-silmari';
function inPortal() {
  try { return window.top !== window && /\/fs-talk\//.test(window.parent.location.pathname); }
  catch (e) { return false; }                 // 다른 사이트 안에 넣은 것 — 포털이 아니다
}
var waitT = null;
function askPassword(msg) {
  if (boot.parentNode) boot.remove();
  titleEl.innerHTML = '<span class="ko">실마리</span><span class="en">Sysmex TS Guide</span>';
  subEl.textContent = '';
  backEl.hidden = true;
  homeEl.hidden = true;
  document.body.classList.add('locked');
  if (!inPortal()) {
    view.innerHTML =
      '<div class="card lock">' +
      '<p class="tagline">막혔을 때, 해결의 <b>실마리</b>를 찾다</p>' +
      '<h2>FS Portal에서 열어 주세요</h2>' +
      '<p class="muted">실마리는 FS Portal 안에서 비밀번호 없이 열립니다. FS Portal에 로그인한 뒤 메뉴의 「실마리」를 누르세요.</p>' +
      '<a class="cta" id="goPortal" href="' + PORTAL_URL + '" target="_top" rel="noopener">FS Portal 열기</a>' +
      '<div class="note">데이터는 잠겨 있어 FS Portal에서 승인된 직원만 볼 수 있습니다.</div>' +
      '</div>';
    return;
  }
  view.innerHTML =
    '<div class="card lock">' +
    '<p class="tagline">막혔을 때, 해결의 <b>실마리</b>를 찾다</p>' +
    '<h2 id="lockh">연결 중…</h2>' +
    '<p class="muted" id="lockm">FS Portal에서 실마리 열쇠를 받는 중입니다.</p>' +
    (msg ? '<div class="lockerr">' + esc(msg) + '</div>' : '') +
    '<button class="cta" type="button" id="pwgo" hidden>다시 확인</button>' +
    '</div>';
  var tries = 0;
  function tryKey() {
    return recallKey().then(function (k) {
      if (!k) return false;
      return checkKey(k).then(function (good) {
        if (!good || locking) return false;   // 확인하는 사이 회수됐으면 받지 않는다(Codex 재검토)
        KEY = k;
        document.body.classList.remove('locked');
        clearInterval(waitT); waitT = null;
        start();
        return true;
      });
    }).catch(function () { return false; });
  }
  function giveUp() {
    clearInterval(waitT); waitT = null;
    var h = $('#lockh'), m = $('#lockm'), b = $('#pwgo');
    if (h) h.textContent = '실마리 준비 중';
    if (m) m.textContent = '아직 실마리 열쇠가 없습니다. 관리자가 FS Portal에서 실마리를 연결하면 자동으로 열립니다.';
    if (b) { b.hidden = false; b.onclick = function () { askPassword(''); }; }
  }
  clearInterval(waitT);
  waitT = setInterval(function () {
    tries++;
    tryKey().then(function (ok) { if (!ok && tries >= 20 && waitT) giveUp(); });
  }, 1000);
  tryKey();
}
window.addEventListener('storage', function (e) {   // 포털이 열쇠를 넣으면 바로
  if (e.key === KEY_STORE && document.body.classList.contains('locked') && inPortal()) askPassword('');
});

/* ── 시작 ─────────────────────────────────────────── */
function start() {
  if (locking) return HALT();   // 잠긴 뒤에는 시작하지 않는다
  if (window.__step) window.__step('③ 앱 코드 시작 — 장비 목록 읽는 중');
  return getJSON('devices.json')
    .then(function (m) {
      META = m;
      if (window.__step) window.__step('④ 장비 목록 읽음 — 화면 그리는 중');
      // 접속하면 로딩 화면을 최소 1초 보여 준다(FS Portal 과 같은 느낌). 이미 1초가 지났으면 바로.
      var wait = Math.max(0, 1000 - (window.performance ? performance.now() : 1000));
      return new Promise(function (ok) { setTimeout(ok, wait); });
    })
    .then(function () {
      try { sessionStorage.removeItem('ts-heal'); } catch (e) { /* 무시 */ }
      if (boot.parentNode) boot.remove();
      route();                                  // 홈은 여기서 이미 보인다
      var idle = window.requestIdleCallback ||
                 function (f) { return setTimeout(f, 1); };
      idle(function () { ensureIndex(); initSW(); });   // 검색 인덱스·오프라인 준비는 뒤이어
      // 잠금을 푼 뒤에만 센다 — 비밀번호를 모르는 접근은 사용이 아니다
      try { STAT.open(META.v); } catch (ex) { /* 무시 */ }
      // 처음 연 기기에는 사용 안내를 한 번 보여 준다
      if (!guideSeen()) setTimeout(function () { openGuide(true); }, 300);
    })
    .catch(function (err) {
      if (AUTH) {                               // 키가 상했을 수 있다 — 다시 묻는다
        if (!inPortal()) forgetKey();   // 포털이 넣어 준 열쇠는 지우지 않는다(포털이 다시 넣어 주지 않음)
        KEY = null;
        // 데이터를 새로 만든 직후, 이 기기 저장본에 예전 판과 새 판 파일이 섞이면
        // 비밀번호 확인(_auth.json)은 통과해도 데이터가 열리지 않는다. 같은 화면에서
        // 다시 넣어도 처음 읽은 _auth.json 을 계속 쓰므로, 저장본을 지우고 한 번만 새로 연다.
        var healed = false;
        try { healed = sessionStorage.getItem('ts-heal') === '1'; } catch (e) { healed = true; }
        if (!healed && window.caches && caches.keys) {
          try { sessionStorage.setItem('ts-heal', '1'); } catch (e) { /* 무시 */ }
          caches.keys().then(function (ks) {
            return Promise.all(ks.filter(function (k) { return /^ts-/.test(k); })
              .map(function (k) { return caches.delete(k); }));
          }).catch(function () {}).then(function () { location.reload(); });
          return;
        }
        askPassword(healed ? '최신 데이터를 다시 받았습니다. 잠시 뒤 다시 엽니다.'
                           : '데이터를 열지 못했습니다. 열쇠를 다시 받는 중입니다.');
        return;
      }
      if (boot.parentNode) {
        boot.className = 'boot err';
        boot.innerHTML = '데이터를 불러오지 못했습니다.<br><b>' + esc(err.message) + '</b><br><br>' +
          '<small>' + esc(navigator.userAgent) + '</small><br><br>' +
          'file:// 로 직접 열면 브라우저가 JSON 읽기를 막습니다.<br>' +
          '이 폴더에서 <code>python -m http.server 8000</code> 을 실행한 뒤<br>' +
          '<code>http://localhost:8000/</code> 로 접속하십시오.';
      }
    });
}

// 잠긴 빌드인지 먼저 본다. _auth.json 이 없으면 예전처럼 그냥 연다.
fetch(DATA + '_auth.json', { cache: 'no-cache' })
  .then(function (r) { return r.ok ? r.json() : null; })
  .catch(function () { return null; })
  .then(function (a) {
    if (!a || !window.crypto || !crypto.subtle) return start();
    AUTH = a;
    if (!inPortal()) return askPassword('');   // 포털 밖에서는 열쇠가 있어도 열지 않는다
    return recallKey().then(function (k) {
      if (!k) return askPassword('');
      return checkKey(k).then(function (good) {
        if (locking) return;                  // 확인하는 사이 회수됨 — 곧 새로 열림
        if (!good) { forgetKey(); return askPassword(''); }
        KEY = k;
        return start();
      });
    }).catch(function () { forgetKey(); return askPassword(''); });
  });
