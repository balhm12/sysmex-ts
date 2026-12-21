# AGENTS.md — 실마리(Sysmex TS Guide) 코드 에이전트 지침

공개 저장소다. 데이터(`data/*.enc`)는 AES-256-GCM으로 잠겨 있다. 앱 화면 원본은 `app-src/`이다. **배포본(루트 `index.html`·`js/`·`css/`·`sw.js`)도 같은 PR 안에 넣는다**: `python tools/sync_shell.py .`를 돌려 커밋하면 「PR 검사」가 둘이 맞는지 확인하고, 머지하면 GitHub Pages가 main을 그대로 배포한다. 봇이 main에 직접 쓰지 않는다(2026-12-21 사용자 결정 「PR 방식」).

## 반드시 지킬 것
- 커밋, PR, 댓글, 시험 자료에 다음을 넣지 않는다: 기관(병원) 이름, 사람 이름, 전화번호, 비밀번호·열쇠, 운영 화면 캡처. 시험은 합성 데이터만 쓴다(`tests/key_access.js`처럼 무작위 열쇠로 잠근 가짜 데이터).
- 루트의 배포본은 손으로 고치지 않는다. `app-src/`를 고치고 `tools/sync_shell.py`로 옮긴다.
- 머지와 배포는 소유자만 한다.

## 열쇠 약속 (FS Portal `balhm12/fs-talk`과 같아야 함)
- 실마리는 FS Portal 안(iframe, 같은 출처)에서만 열린다. 비밀번호 입력 화면은 없다.
- 포털이 IndexedDB `sysmex-ts-key` / 저장소 `k` / 열쇠 `cur`에 꺼낼 수 없는 키를 넣는다: `{key, salt, until, ok, by, fp}`. `until` = 마지막 온라인 승인 확인 + 30분(오프라인 유예 없음).
- 승인 취소나 열쇠 회수가 일어나면 포털이 `BroadcastChannel('sysmex-ts-key')`로 `{t:'revoke'}`를 보낸다. 앱은 바로 잠그고, 메모리를 비우고, 암호문 캐시(`ts-data-*`)를 지운다. 알림을 놓쳐도 5분마다, 그리고 화면으로 돌아올 때 다시 확인한다.
- 회수 때 앱(`lockNow`)과 포털(`silPurge`)은 서비스워커에 `{type:'PURGE_DATA'}`를 보낸다. 서비스워커는 `ts-data-*`와 `ts-shell-*` 안의 `/data/`를 지우고, 2분 동안 `/data/`를 캐시에 다시 쓰지 않는다. 이 블록(`/* key-purge */`)은 `tools/sync_shell.py`가 `sw.js`에 넣는다. `build_mobile.py`가 `sw.js`를 새로 만들어도 sync 때 다시 들어간다.
- 앱은 열쇠를 저장하지 않는다. 예전 자리(localStorage `sysmex-ts-key`)는 넘어가는 동안 읽기만 한다.
- 이 약속을 바꾸면 fs-talk의 `index.html`(`SIL_DB`·`silKeyStore`·`silPurge`)과 `tests/security/`도 함께 바꾼다.

## 검토
- 보안 변경(열쇠, 잠금, 캐시, `sw.js`, `tools/`, `.github/`)은 Codex 독립 검토를 **PR 최종 커밋**에 대해 받는다. 게이트 `security-review`가 그 일치를 확인한다(기준 `.github/security-review.json`, 절차는 fs-talk `docs/security-review.md`).
- 지적은 심각도, `파일:줄`, 재현 조건, 가장 작은 수정안으로 적는다. 검토만 요청받았으면 고치지 않는다.
- 시험: `node --check app-src/js/*.js`, `python tools/gate_shell.py app-src`, `cd tests && npm ci && node key_access.js`.
