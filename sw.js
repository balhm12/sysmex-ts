/* Sysmex TS Guide — Service Worker (build_mobile.py 가 생성한다. 직접 고치지 않는다) */
var VERSION = 'enc-edc7e29d-20261111-fef8c461-e3e31a';
var SHELL_VERSION = 'enc-edc7e29d-20261111-fef8c461-e3e31a-cf39b69';
var SHELL_CACHE = 'ts-shell-' + SHELL_VERSION;
var DATA_CACHE = 'ts-data-' + VERSION;
var SHELL = ["./", "./index.html", "./css/app.css", "./js/stat.js", "./js/app.js", "./manifest.webmanifest", "./fonts/brand.woff2", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png"];
var DATA = ["./data/devices.json.enc", "./data/search-index.json.enc", "./data/device/XN.json.enc", "./data/device/XN-L.json.enc", "./data/device/CN.json.enc", "./data/device/SP-50.json.enc", "./data/device/UF.json.enc", "./data/device/UC.json.enc", "./data/device/HISCL.json.enc", "./data/device/G11.json.enc", "./data/device/TS-10.json.enc", "./data/device/CS-1600.json.enc", "./data/device/CA-620.json.enc", "./data/cases/XN.json.enc", "./data/cases/XN-L.json.enc", "./data/cases/CN.json.enc", "./data/cases/SP-50.json.enc", "./data/cases/UF.json.enc", "./data/cases/UC.json.enc", "./data/cases/HISCL.json.enc", "./data/cases/G11.json.enc", "./data/cases/TS-10.json.enc", "./data/pm.json.enc", "./data/_auth.json"];
var EXTRA = ["./img/diag/CN_anerroroccurredinejectionfro.jpg", "./img/diag/CN_anerroroccurredinejectionfro.webp", "./img/diag/CN_anerroroccurredinthehydrauli.jpg", "./img/diag/CN_anerroroccurredinthehydrauli.webp", "./img/diag/CN_anerroroccurredintheoperatio.jpg", "./img/diag/CN_anerroroccurredintheoperatio.webp", "./img/diag/CN_anerroroccurredwhilefeedingw.jpg", "./img/diag/CN_anerroroccurredwhilefeedingw.webp", "./img/diag/CN_arackisremainingintheanalysi.jpg", "./img/diag/CN_arackisremainingintheanalysi.webp", "./img/diag/CN_the0055mpapressureiserroneou.jpg", "./img/diag/CN_the0055mpapressureiserroneou.webp", "./img/diag/CN_the0230mpapressureiserroneou.jpg", "./img/diag/CN_the0230mpapressureiserroneou.webp", "./img/diag/HISCL_fluidsystemerroroverflow.webp", "./img/diag/HISCL_pressureerror0033mpanegative.jpg", "./img/diag/HISCL_pressureerror0033mpanegative.webp", "./img/diag/HISCL_pressureerror0053mpanegative.jpg", "./img/diag/HISCL_pressureerror0053mpanegative.webp", "./img/diag/HISCL_r2reagentarmerror134.jpg", "./img/diag/HISCL_r2reagentarmerror134.webp", "./img/diag/HISCL_r2reagentarmerror135.jpg", "./img/diag/HISCL_r2reagentarmerror135.webp", "./img/diag/HISCL_r3reagentarmerror163.webp", "./img/diag/SP-50_004mpapressureerror.jpg", "./img/diag/SP-50_004mpapressureerror.webp", "./img/diag/SP-50_chambermoveerror.jpg", "./img/diag/SP-50_chambermoveerror.webp", "./img/diag/SP-50_outofstainsolution1.jpg", "./img/diag/SP-50_outofstainsolution1.webp", "./img/diag/SP-50_samplehandupdownerror.webp", "./img/diag/SP-50_slideconveyorrlmotorerrorsme.jpg", "./img/diag/SP-50_slideconveyorrlmotorerrorsme.webp", "./img/diag/SP-50_staininghand1lrmotorerror.jpg", "./img/diag/SP-50_staininghand1lrmotorerror.webp", "./img/diag/SP-50_staininghand1udmotorerror.jpg", "./img/diag/SP-50_staininghand1udmotorerror.webp", "./img/diag/SP-50_staininghand2udmotorerror.jpg", "./img/diag/SP-50_staininghand2udmotorerror.webp", "./img/diag/SP-50_stainingpoolnotsetcorrectly.jpg", "./img/diag/SP-50_stainingpoolnotsetcorrectly.webp", "./img/diag/SP-50_wastechamber2notdraining.webp", "./img/diag/SP-50_waterleakdetected.jpg", "./img/diag/SP-50_waterleakdetected.webp", "./img/diag/SP-50_waterleakdetectedpreparation.jpg", "./img/diag/SP-50_waterleakdetectedpreparation.webp", "./img/diag/SP-50_x.jpg", "./img/diag/SP-50_x.webp", "./img/diag/UC_badsampling.webp", "./img/diag/UC_flowcelloverflow.jpg", "./img/diag/UC_flowcelloverflow.webp", "./img/diag/UC_samplerpressureerr.jpg", "./img/diag/UC_samplerpressureerr.webp", "./img/diag/UC_samplingpumpmotor.jpg", "./img/diag/UC_samplingpumpmotor.webp", "./img/diag/UC_washingsolutionempty.jpg", "./img/diag/UC_washingsolutionempty.webp", "./img/diag/UF_024mpapressureerror.jpg", "./img/diag/UF_024mpapressureerror.webp", "./img/diag/UF_abnormalpressureloss.jpg", "./img/diag/UF_abnormalpressureloss.webp", "./img/diag/UF_data.jpg", "./img/diag/UF_data.webp", "./img/diag/UF_mixingaspirationunitprobecra.jpg", "./img/diag/UF_mixingaspirationunitprobecra.webp", "./img/diag/UF_mixingmotormbrspeederror.jpg", "./img/diag/UF_mixingmotormbrspeederror.webp", "./img/diag/UF_outofufcellsheath.jpg", "./img/diag/UF_outofufcellsheath.webp", "./img/diag/UF_shortsampledespensing.jpg", "./img/diag/UF_shortsampledespensing.webp", "./img/diag/UF_shortsampledispensing.jpg", "./img/diag/UF_shortsampledispensing.webp", "./img/diag/UF_shortsamplemixing.jpg", "./img/diag/UF_shortsamplemixing.webp", "./img/diag/UF_ufcellsheathaspirationerrorr.jpg", "./img/diag/UF_ufcellsheathaspirationerrorr.webp", "./img/diag/UF_vacuumpressureerror.jpg", "./img/diag/UF_vacuumpressureerror.webp", "./img/diag/UF_wastechamber2drainerror.jpg", "./img/diag/UF_wastechamber2drainerror.webp", "./img/diag/UF_waterleakdetected.jpg", "./img/diag/UF_waterleakdetected.webp", "./img/diag/XN-L_data.webp", "./img/diag/XN-L_handopencloseerror.webp", "./img/diag/XN-L_hgberror.jpg", "./img/diag/XN-L_hgberror.webp", "./img/diag/XN-L_insufficientbloodvolumeshort.jpg", "./img/diag/XN-L_insufficientbloodvolumeshort.webp", "./img/diag/XN-L_rbchgbchambernotdraining.jpg", "./img/diag/XN-L_rbchgbchambernotdraining.webp", "./img/diag/XN-L_rbcsheathfluidaspirationerro.jpg", "./img/diag/XN-L_rbcsheathfluidaspirationerro.webp", "./img/diag/XN-L_replaceairpump.webp", "./img/diag/XN-L_wastechamber1notdraining.jpg", "./img/diag/XN-L_wastechamber1notdraining.webp", "./img/diag/XN-L_wdfsamplingerror.jpg", "./img/diag/XN-L_wdfsamplingerror.webp", "./img/diag/XN_004mpapressureerror.jpg", "./img/diag/XN_004mpapressureerror.webp", "./img/diag/XN_007mpapressureerror.jpg", "./img/diag/XN_007mpapressureerror.webp", "./img/diag/XN_bloodcannotbeaspirated.jpg", "./img/diag/XN_bloodcannotbeaspirated.webp", "./img/diag/XN_data.webp", "./img/diag/XN_datasample.webp", "./img/diag/XN_fcmsheathmotorerror.jpg", "./img/diag/XN_fcmsheathmotorerror.webp", "./img/diag/XN_handupdownerror.jpg", "./img/diag/XN_handupdownerror.webp", "./img/diag/XN_hgberror.jpg", "./img/diag/XN_hgberror.webp", "./img/diag/XN_insufficientbloodvolumeshort.jpg", "./img/diag/XN_insufficientbloodvolumeshort.webp", "./img/diag/XN_piercerreplacementisrequired.jpg", "./img/diag/XN_piercerreplacementisrequired.webp", "./img/diag/XN_pltsamplingerror.jpg", "./img/diag/XN_pltsamplingerror.webp", "./img/diag/XN_rbcdetectorclog.jpg", "./img/diag/XN_rbcdetectorclog.webp", "./img/diag/XN_rbchgbchambernotdraining.jpg", "./img/diag/XN_rbchgbchambernotdraining.webp", "./img/diag/XN_rbcsamplingerror.jpg", "./img/diag/XN_rbcsamplingerror.webp", "./img/diag/XN_rbcsheathfluidaspirationerro.jpg", "./img/diag/XN_rbcsheathfluidaspirationerro.webp", "./img/diag/XN_tubeholdermoveerror.jpg", "./img/diag/XN_tubeholdermoveerror.webp", "./img/diag/XN_tubepickuperror.jpg", "./img/diag/XN_tubepickuperror.webp", "./img/diag/XN_wastechamber1notdraining.jpg", "./img/diag/XN_wastechamber1notdraining.webp", "./img/diag/XN_wastechamber2notdraining.jpg", "./img/diag/XN_wastechamber2notdraining.webp", "./img/diag/XN_waterleakdetected.jpg", "./img/diag/XN_waterleakdetected.webp", "./img/diag/XN_wdfsamplingerror.jpg", "./img/diag/XN_wdfsamplingerror.webp", "./img/diag/XN_wdfscattergramsensitivityerr.jpg", "./img/diag/XN_wdfscattergramsensitivityerr.webp", "./img/diag/XN_wnrsamplingerror.jpg", "./img/diag/XN_wnrsamplingerror.webp"];   // 도면 — '오프라인 전체 저장' 때만 받는다

self.addEventListener('install', function (e) {
  // 앱 껍데기 + 첫 화면 데이터만 먼저 받는다 (설치가 빨리 끝나도록)
  e.waitUntil(
    caches.open(SHELL_CACHE).then(function (c) {
      /* shell-fresh */ return Promise.all(SHELL.map(function (u) {
        return fetch(new Request(u, { cache: 'reload' })).then(function (r) {
          if (!r.ok) throw new Error(u + ' ' + r.status);
          return c.put(u, r);
        });
      })).then(function () { return c.addAll(DATA.slice(0, 2)); });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL_CACHE && k !== DATA_CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      if (hit) {
        // 캐시로 먼저 응답하고, 온라인이면 조용히 갱신해 둔다
        fetch(e.request, { cache: 'no-cache' }).then(function (res) {
          if (res && res.ok) {
            caches.open(res.url.indexOf('/data/') >= 0 ? DATA_CACHE : SHELL_CACHE)
              .then(function (c) { c.put(e.request, res.clone()); });
          }
        }).catch(function () {});
        return hit;
      }
      return fetch(e.request).then(function (res) {
        if (res && res.ok) {
          var clone = res.clone();
          caches.open(e.request.url.indexOf('/data/') >= 0 ? DATA_CACHE : SHELL_CACHE)
            .then(function (c) { c.put(e.request, clone); });
        }
        return res;
      });
    })
  );
});

/* 앱에서 보내는 명령 */
self.addEventListener('message', function (e) {
  var msg = e.data || {};
  if (msg.type === 'PRECACHE_ALL') {
    // 오프라인용 전체 저장 — 진행 상황을 앱에 알려 준다
    // 도면(EXTRA)도 함께 받는다. 도면을 볼 자리는 대개 전파가 나쁜 현장이다.
    var done = 0, total = DATA.length + EXTRA.length;
    Promise.all([caches.open(DATA_CACHE), caches.open(SHELL_CACHE)]).then(function (cs) {
      var jobs = DATA.map(function (u) { return [cs[0], u]; })
                     .concat(EXTRA.map(function (u) { return [cs[1], u]; }));
      return Promise.all(jobs.map(function (j) {
        return fetch(j[1], { cache: 'reload' }).then(function (r) {
          if (r && r.ok) return j[0].put(j[1], r);
        }).catch(function () {}).then(function () {
          done++;
          if (e.source) e.source.postMessage({ type: 'PRECACHE', done: done, total: total });
        });
      }));
    }).then(function () {
      if (e.source) e.source.postMessage({ type: 'PRECACHE_DONE', version: VERSION });
    });
  }
  if (msg.type === 'VERSION') {
    if (e.source) e.source.postMessage({ type: 'VERSION', version: VERSION });
  }
  if (msg.type === 'SKIP_WAITING') self.skipWaiting();
});

/* key-purge */
// 열쇠 회수 때(앱 lockNow·포털 silPurge 가 PURGE_DATA 를 보냄) 암호문 캐시를 서비스워커가 직접 지우고,
// 그 뒤 2분 동안은 이미 떠난 받기(갱신 포함)가 끝나도 /data/ 를 캐시에 다시 쓰지 않는다(Codex 재검토).
// sw.js 는 build_mobile.py 가 다시 만든다 — tools/sync_shell.py 가 이 블록을 다시 넣는다. 직접 고치지 않는다.
var PURGED_AT = 0;
function keyPurgeIsData(r) { try { return /\/data\//.test(new URL(typeof r === 'string' ? r : r.url, self.location.href).pathname); } catch (e) { return false; } }
function keyPurgeOn() { return PURGED_AT > 0 && Date.now() - PURGED_AT < 120000; }
(function () {
  var put = Cache.prototype.put, addAll = Cache.prototype.addAll;
  Cache.prototype.put = function (req) { if (keyPurgeOn() && keyPurgeIsData(req)) return Promise.resolve(); return put.apply(this, arguments); };
  Cache.prototype.addAll = function (reqs) { return addAll.call(this, keyPurgeOn() ? [].slice.call(reqs).filter(function (r) { return !keyPurgeIsData(r); }) : reqs); };
})();
function keyPurgeData() {
  return caches.keys().then(function (ks) {
    return Promise.all(ks.map(function (k) {
      if (/^ts-data-/.test(k)) return caches.delete(k);
      if (!/^ts-shell-/.test(k)) return null;
      return caches.open(k).then(function (c) {
        return c.keys().then(function (rs) { return Promise.all(rs.filter(keyPurgeIsData).map(function (r) { return c.delete(r); })); });
      });
    }));
  });
}
self.addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'PURGE_DATA') return;
  PURGED_AT = Date.now();
  e.waitUntil(keyPurgeData().catch(function () {}).then(function () { if (e.source) e.source.postMessage({ type: 'PURGED' }); }));
});
