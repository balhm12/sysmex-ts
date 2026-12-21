#!/usr/bin/env node
/* 보안 변경 독립 검토 게이트 (P0-02, 2026-12-21) — fs-talk·sysmex-ts 에 같은 파일을 둔다(설정만 .github/security-review.json 으로 다름).
 *
 * 하는 일(읽기 + 커밋 상태 1개 쓰기만, PR 코드는 실행하지 않음):
 *  1) PR 의 바뀐 파일·바뀐 줄을 보고 「보안 검토 대상」인지 정한다 — 경로(paths) 또는 바뀐 줄의 낱말(keywords), 라벨 security-review
 *  2) 대상이면 Codex 검토를 「댓글 문구」가 아니라 GitHub 가 기록한 근거로 확인한다(Codex 재검토 4, 2026-12-21):
 *     - 검토 상태는 Codex 앱(앱 id·봇 계정 id 고정)이 만든 「요약 댓글」 하나(가장 먼저 만든 것)만 읽는다
 *       — 같은 봇이 작업 요청에 답한 다른 댓글에 표시를 넣어도 쓰지 않는다
 *     - 요약 댓글이 최종 커밋을 푸시한 뒤에 고쳐졌는지 GitHub 의 푸시 기록(activity)으로 확인
 *     - 미해결 여부는 리뷰 스레드의 해결 상태(GraphQL)를 직접 세고, 검토 상태의 「미해결 있음」도 그대로 막는다(둘 다 없어야 통과)
 *     - 최종 커밋 검토 기록이 푸시 뒤에 하나 있어야 한다: 봇의 PR 리뷰(commit_id = 최종 커밋) · 👍 반응 · 앱이 남긴
 *       검토 영수증 댓글(「Reviewed commit: 최종 커밋」) 중 하나 — Codex 는 지적이 없을 때 👍 나 영수증 댓글만 남긴다
 *     하나라도 확인되지 않으면 통과시키지 않는다(대기)
 *  3) 결과를 PR 최종 커밋에 상태 `security-review` 로 남긴다 — 브랜치 보호에서 필수 검사로 걸면 미완료·불일치·지적 미해결이면 머지가 막힌다
 * 일반 UI 변경(대상 아님)은 바로 통과 — 지금 개발 방식 그대로.
 *
 * 환경 변수: GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, (선택) HEAD_SHA(이벤트가 알려 준 최종 커밋 — 먼저 「판정 중」으로), (선택) DRY_RUN=1 이면 상태를 쓰지 않고 결과만 출력, CONFIG(기본 .github/security-review.json)
 */
const fs = require('fs'), path = require('path');
const API = 'https://api.github.com';
const BOT = 'chatgpt-codex-connector[bot]';
const BOT_ID = 199175422;      // 봇 계정 숫자 id — 이름은 바꿀 수 있어도 id 는 바뀌지 않는다
const APP_ID = 1144995;        // Codex GitHub 앱 id — 댓글의 performed_via_github_app 은 GitHub 가 붙인다
const SUMMARY = '<!-- codex-pull-request-review-summary -->';
const RECEIPT = '<!-- codex-review-receipt:v1 -->';
const CONTEXT = 'security-review';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, DRY_RUN, GITHUB_STEP_SUMMARY, GITHUB_SERVER_URL, GITHUB_RUN_ID } = process.env;
const CONFIG = process.env.CONFIG || path.join(__dirname, '..', 'security-review.json');

function fail(msg) { console.error('::error::' + msg); process.exit(1); }

async function gh(p, opt = {}) {
  const r = await fetch(API + p, Object.assign({}, opt, { headers: Object.assign({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'security-review-gate' }, GITHUB_TOKEN ? { Authorization: 'Bearer ' + GITHUB_TOKEN } : {}, opt.headers || {}) }));
  if (!r.ok) throw new Error('GitHub API ' + r.status + ' ' + p);
  return r.status === 204 ? null : r.json();
}
async function all(p) { const out = []; for (let page = 1; page <= 30; page++) { const a = await gh(p + (p.includes('?') ? '&' : '?') + 'per_page=100&page=' + page); out.push(...a); if (a.length < 100) break; } return out; }

/* 리뷰 스레드의 해결 상태 — REST 에는 없어서 GraphQL(읽기)로 본다 */
async function reviewThreads(owner, name, number) {
  const q = 'query($o:String!,$r:String!,$n:Int!,$c:String){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100,after:$c){pageInfo{hasNextPage endCursor} nodes{isResolved comments(first:1){nodes{databaseId}}}}}}}';
  const out = []; let c = null;
  for (let i = 0; i < 20; i++) {
    const r = await gh('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q, variables: { o: owner, r: name, n: number, c } }) });
    if (r.errors || !r.data || !r.data.repository || !r.data.repository.pullRequest) throw new Error('GraphQL ' + JSON.stringify(r.errors || 'no data').slice(0, 200));
    const t = r.data.repository.pullRequest.reviewThreads;
    t.nodes.forEach(n => out.push({ isResolved: !!n.isResolved, firstCommentId: n.comments.nodes[0] && n.comments.nodes[0].databaseId }));
    if (!t.pageInfo.hasNextPage) return out;
    c = t.pageInfo.endCursor;
  }
  throw new Error('리뷰 스레드가 너무 많음');
}

/* 최종 커밋을 이 저장소 브랜치에 푸시한 시각 — GitHub 활동 기록(작성자가 고칠 수 없는 시각). 다른 저장소(포크)면 null */
async function pushedAt(R, pr, headSha) {
  if (!pr.head.repo || pr.head.repo.full_name !== GITHUB_REPOSITORY) return null;
  const a = await gh(R + '/activity?per_page=100&ref=' + encodeURIComponent('refs/heads/' + pr.head.ref));
  const hit = (a || []).filter(x => x.after === headSha).sort((x, y) => ts(y.timestamp) - ts(x.timestamp))[0];
  return hit ? hit.timestamp : null;
}

/* glob: ** = 아무 경로, * = 한 단계 안 아무 글자 */
function globRe(g) { return new RegExp('^' + g.split('**').map(s => s.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$'); }

/* 바뀐 줄(+/-)만 — 앞뒤 문맥 줄은 보지 않는다 */
function changedLines(patch) { return String(patch || '').split('\n').filter(l => (l[0] === '+' || l[0] === '-') && !l.startsWith('+++') && !l.startsWith('---')).map(l => l.slice(1)); }

const isBot = u => !!u && u.id === BOT_ID;   // 숫자 id 로만(반응 API 는 이 봇의 type 을 'User' 로 돌려준다)
const ts = x => Date.parse(x || '') || 0;

/* Codex 앱이 만든 요약 댓글(하나를 계속 고쳐 씀) — 가장 먼저 만든 것만. 그 밖의 봇 댓글에 든 표시는 쓰지 않는다 */
function codexSummary(comments) {
  const own = (comments || []).filter(c => c && isBot(c.user) && c.performed_via_github_app && c.performed_via_github_app.id === APP_ID &&
    String(c.body || '').trimStart().startsWith(SUMMARY)).sort((a, b) => ts(a.created_at) - ts(b.created_at) || a.id - b.id);
  const c = own[0]; if (!c) return null;
  const m = /<!--\s*codex-review-state:v1\s*(\{[\s\S]*?\})\s*-->/.exec(c.body || '');
  if (!m) return null;
  try { return { state: JSON.parse(m[1]), updatedAt: c.updated_at || c.created_at, url: c.html_url }; } catch (e) { return null; }
}

/* 근거 모으기(순수 함수 — 시험에서 합성 자료로 부름)
 *  reviews: PR 리뷰 목록, threads: [{isResolved, firstCommentId}], reviewComments: PR 줄 댓글 목록(REST),
 *  reactions: PR 반응 목록, pushedAt: 최종 커밋을 푸시한 시각(GitHub 기록, 모르면 null) */
function codexEvidence({ comments, reviews, threads, reviewComments, reactions, pushedAt }) {
  const botLine = new Set((reviewComments || []).filter(c => isBot(c.user)).map(c => c.id));
  return {
    summary: codexSummary(comments),
    reviews: (reviews || []).filter(r => isBot(r.user) && String(r.body || '').includes(RECEIPT)).map(r => ({ commit: r.commit_id, at: r.submitted_at })),
    unresolved: Array.isArray(threads) ? threads.filter(t => !t.isResolved && botLine.has(t.firstCommentId)).length : null,
    thumbs: (reactions || []).filter(x => isBot(x.user) && x.content === '+1').map(x => x.created_at),
    receipts: (comments || []).filter(c => c && isBot(c.user) && c.performed_via_github_app && c.performed_via_github_app.id === APP_ID && String(c.body || '').trimStart().startsWith(RECEIPT))
      .map(c => { const m = /Reviewed commit:\**\s*`([0-9a-f]{7,40})`/.exec(c.body || ''); return { commit: m ? m[1] : '', at: c.created_at }; }),
    pushedAt: pushedAt || null,
  };
}

function decide({ cfg, files, labels, headSha, codex }) {
  const hits = [];
  const pathRes = (cfg.paths || []).map(g => [g, globRe(g)]);
  const scanRes = (cfg.scan || []).map(g => [g, globRe(g)]);
  const kwRes = (cfg.keywords || []).map(k => [k, new RegExp(k)]);
  for (const f of files) {
    const names = [f.filename].concat(f.previous_filename ? [f.previous_filename] : []);
    for (const n of names) { const p = pathRes.find(([, re]) => re.test(n)); if (p) hits.push({ file: n, why: '경로 ' + p[0] }); }
    if (!names.some(n => scanRes.some(([, re]) => re.test(n)))) continue;
    if (f.patch == null) { hits.push({ file: f.filename, why: '바뀐 줄을 받지 못함(변경이 커서 생략됨) — 안전하게 대상으로 봄' }); continue; }
    const lines = changedLines(f.patch);
    for (const [k, re] of kwRes) { const l = lines.find(x => re.test(x)); if (l) hits.push({ file: f.filename, why: '바뀐 줄의 낱말 /' + k + '/' }); }
  }
  if ((labels || []).includes('security-review')) hits.push({ file: '(라벨)', why: 'security-review 라벨' });
  const sensitive = hits.length > 0;
  if (!sensitive) return { sensitive, hits, state: 'success', desc: '보안 검토 대상 아님 — 일반 변경' };
  const short = headSha.slice(0, 7);
  const ev = codex || {}, sum = ev.summary, P = (desc, why) => ({ sensitive, hits, state: 'pending', desc, why });
  const cr = sum && sum.state && sum.state.code_review, sr = sum && sum.state && sum.state.security_review;
  if (!cr || !cr.commit_sha) return P('보안 대상 — Codex 독립 검토 필요(PR에 「@codex review」 한 줄)');
  if (cr.commit_sha !== headSha) return P('검토한 커밋 ' + String(cr.commit_sha).slice(0, 7) + ' ≠ 최종 ' + short + ' — 최종 커밋으로 다시 검토 필요');
  if (cr.status !== 'completed') return P('Codex 검토 진행 중(' + short + ')');
  if (!ev.pushedAt) return P('최종 커밋 푸시 기록을 확인하지 못함(' + short + ') — 다시 실행하거나 사람이 확인');
  if (ts(sum.updatedAt) < ts(ev.pushedAt)) return P('검토 상태가 최종 커밋 푸시 전 것(' + short + ') — 다시 검토 필요');
  if (ev.unresolved == null) return P('Codex 지적 스레드를 확인하지 못함(' + short + ') — 다시 실행');
  if (ev.unresolved > 0) return { sensitive, hits, state: 'failure', desc: 'Codex 지적 미해결 ' + ev.unresolved + '건(' + short + ') — 고치거나 답한 뒤 해결 처리, 다시 검토' };
  if (cr.has_unresolved_findings === true) return { sensitive, hits, state: 'failure', desc: 'Codex 검토 상태에 미해결 지적이 남아 있음(' + short + ') — 줄 댓글 밖의 지적도 확인 후 다시 검토' };   // 스레드로 안 잡히는 지적(Codex 재검토)
  if (sr && sr.commit_sha === headSha && sr.has_unresolved_findings) return { sensitive, hits, state: 'failure', desc: 'Codex 보안 검토 지적 미해결(' + short + ')' };
  const after = at => ts(at) >= ts(ev.pushedAt);
  const receipt = (ev.reviews || []).some(r => r.commit === headSha && after(r.at)) || (ev.thumbs || []).some(after) ||
    (ev.receipts || []).some(r => r.commit.length >= 7 && headSha.startsWith(r.commit) && after(r.at));
  if (!receipt) return P('최종 커밋 ' + short + ' 의 Codex 검토 기록(PR 리뷰·👍·검토 영수증)을 푸시 뒤에서 찾지 못함 — 다시 검토 필요', 'thumbs');
  return { sensitive, hits, state: 'success', desc: 'Codex 독립 검토 완료 · 최종 커밋 ' + short + ' 일치 · 미해결 지적 없음' };
}

module.exports = { decide, codexEvidence, codexSummary, changedLines, globRe, BOT_ID, APP_ID };

if (require.main === module) (async () => {
  if (!GITHUB_REPOSITORY || !/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPOSITORY)) fail('GITHUB_REPOSITORY 없음');
  if (!/^\d+$/.test(String(PR_NUMBER || ''))) fail('PR_NUMBER 없음');
  if (!GITHUB_TOKEN && !DRY_RUN) fail('GITHUB_TOKEN 없음');
  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const R = '/repos/' + GITHUB_REPOSITORY;
  const setStatus = (sha, state, d) => DRY_RUN ? Promise.resolve() : gh(R + '/statuses/' + sha, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, context: CONTEXT, description: d.length > 140 ? d.slice(0, 139) + '…' : d, target_url: GITHUB_SERVER_URL && GITHUB_RUN_ID ? GITHUB_SERVER_URL + '/' + GITHUB_REPOSITORY + '/actions/runs/' + GITHUB_RUN_ID : undefined }) });
  /* 먼저 「판정 중」으로 바꿔 둔다 — 근거를 모으다 실패해도 예전 통과 상태가 남지 않게(Codex 재검토). 이벤트가 알려 준 커밋이 있으면 PR 을 읽기 전에도 */
  const EV_HEAD = /^[0-9a-f]{40}$/.test(String(process.env.HEAD_SHA || '')) ? process.env.HEAD_SHA : '';
  if (EV_HEAD) await setStatus(EV_HEAD, 'pending', '보안 검토 판정 중');
  const pr = await gh(R + '/pulls/' + PR_NUMBER);
  if (pr.state !== 'open') { console.log('열린 PR 아님 — 건너뜀'); return; }
  const headSha = pr.head.sha;
  if (headSha !== EV_HEAD) await setStatus(headSha, 'pending', '보안 검토 판정 중');
  const files = await all(R + '/pulls/' + PR_NUMBER + '/files');
  const [owner, name] = GITHUB_REPOSITORY.split('/');
  let res;
  for (let t = 0; t < 3; t++) {   // 👍 반응은 요약 댓글보다 조금 늦게 달릴 수 있다 — 그때만 20초 간격으로 두 번 더 본다
    const codex = codexEvidence({
      comments: await all(R + '/issues/' + PR_NUMBER + '/comments'),
      reviews: await all(R + '/pulls/' + PR_NUMBER + '/reviews'),
      reviewComments: await all(R + '/pulls/' + PR_NUMBER + '/comments'),
      reactions: await all(R + '/issues/' + PR_NUMBER + '/reactions'),
      threads: await reviewThreads(owner, name, Number(PR_NUMBER)).catch(e => { console.log('리뷰 스레드 확인 실패: ' + e.message); return null; }),
      pushedAt: await pushedAt(R, pr, headSha).catch(e => { console.log('푸시 기록 확인 실패: ' + e.message); return null; }),
    });
    res = decide({ cfg, files, labels: (pr.labels || []).map(l => l.name), headSha, codex });
    if (res.why !== 'thumbs' || t === 2) break;
    await new Promise(r => setTimeout(r, 20e3));
  }
  const desc = res.desc.length > 140 ? res.desc.slice(0, 139) + '…' : res.desc;
  console.log('PR #' + PR_NUMBER + ' head ' + headSha + ' → ' + res.state + ' : ' + desc);
  res.hits.slice(0, 40).forEach(h => console.log('  - ' + h.file + ' : ' + h.why));
  if (GITHUB_STEP_SUMMARY) {
    const md = ['### 보안 변경 독립 검토', '', '| 항목 | 값 |', '|---|---|', '| PR 최종 커밋 | `' + headSha.slice(0, 10) + '` |', '| 보안 검토 대상 | ' + (res.sensitive ? '예' : '아니오') + ' |', '| 결과 | ' + res.state + ' — ' + desc + ' |', '',
      res.hits.length ? '대상으로 본 이유:\n\n' + res.hits.slice(0, 40).map(h => '- `' + h.file + '` : ' + h.why).join('\n') : ''];
    fs.appendFileSync(GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  }
  await setStatus(headSha, res.state, desc);
})().catch(e => fail(e.message));
