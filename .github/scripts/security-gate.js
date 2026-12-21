#!/usr/bin/env node
/* 보안 변경 독립 검토 게이트 (P0-02, 2026-12-21) — fs-talk·sysmex-ts 에 같은 파일을 둔다(설정만 .github/security-review.json 으로 다름).
 *
 * 하는 일(읽기 + 커밋 상태 1개 쓰기만, PR 코드는 실행하지 않음):
 *  1) PR 의 바뀐 파일·바뀐 줄을 보고 「보안 검토 대상」인지 정한다 — 경로(paths) 또는 바뀐 줄의 낱말(keywords), 라벨 security-review
 *  2) 대상이면 Codex(chatgpt-codex-connector[bot])가 PR 에 남긴 검토 상태(codex-review-state:v1)를 읽어
 *     검토한 커밋 = PR 최종 커밋(head SHA) 이고, 완료됐고, 미해결 지적이 없을 때만 통과
 *  3) 결과를 PR 최종 커밋에 상태 `security-review` 로 남긴다 — 브랜치 보호에서 필수 검사로 걸면 미완료·불일치·지적 미해결이면 머지가 막힌다
 * 일반 UI 변경(대상 아님)은 바로 통과 — 지금 개발 방식 그대로.
 *
 * 환경 변수: GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, (선택) DRY_RUN=1 이면 상태를 쓰지 않고 결과만 출력, CONFIG(기본 .github/security-review.json)
 */
const fs = require('fs'), path = require('path');
const API = 'https://api.github.com';
const BOT = 'chatgpt-codex-connector[bot]';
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

/* glob: ** = 아무 경로, * = 한 단계 안 아무 글자 */
function globRe(g) { return new RegExp('^' + g.split('**').map(s => s.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$'); }

/* 바뀐 줄(+/-)만 — 앞뒤 문맥 줄은 보지 않는다 */
function changedLines(patch) { return String(patch || '').split('\n').filter(l => (l[0] === '+' || l[0] === '-') && !l.startsWith('+++') && !l.startsWith('---')).map(l => l.slice(1)); }

/* Codex 검토 상태 — 봇이 PR 에 남기고 고쳐 쓰는 요약 댓글 안의 <!-- codex-review-state:v1 {...} --> */
function codexStates(comments) {
  const out = [];
  for (const c of comments) {
    if (!c || !c.user || c.user.login !== BOT || c.user.type !== 'Bot') continue;
    const m = /<!--\s*codex-review-state:v1\s*(\{[\s\S]*?\})\s*-->/.exec(c.body || '');
    if (!m) continue;
    try { out.push({ at: c.updated_at || c.created_at, url: c.html_url, state: JSON.parse(m[1]) }); } catch (e) { /* 깨진 값은 무시 */ }
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function decide({ cfg, files, labels, headSha, states }) {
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
  const last = states.length ? states[states.length - 1] : null;
  const cr = last && last.state && last.state.code_review, sr = last && last.state && last.state.security_review;
  if (!cr || !cr.commit_sha) return { sensitive, hits, state: 'pending', desc: '보안 대상 — Codex 독립 검토 필요(PR에 「@codex review」 한 줄)' };
  if (cr.commit_sha !== headSha) return { sensitive, hits, state: 'pending', desc: '검토한 커밋 ' + String(cr.commit_sha).slice(0, 7) + ' ≠ 최종 ' + short + ' — 최종 커밋으로 다시 검토 필요' };
  if (cr.status !== 'completed') return { sensitive, hits, state: 'pending', desc: 'Codex 검토 진행 중(' + short + ')' };
  if (cr.has_unresolved_findings) return { sensitive, hits, state: 'failure', desc: 'Codex 지적 미해결(' + short + ') — 고치거나 답한 뒤 다시 검토' };
  if (sr && sr.commit_sha === headSha && sr.has_unresolved_findings) return { sensitive, hits, state: 'failure', desc: 'Codex 보안 검토 지적 미해결(' + short + ')' };
  return { sensitive, hits, state: 'success', desc: 'Codex 독립 검토 완료 · 최종 커밋 ' + short + ' 일치 · 미해결 지적 없음' };
}

module.exports = { decide, codexStates, changedLines, globRe };

if (require.main === module) (async () => {
  if (!GITHUB_REPOSITORY || !/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPOSITORY)) fail('GITHUB_REPOSITORY 없음');
  if (!/^\d+$/.test(String(PR_NUMBER || ''))) fail('PR_NUMBER 없음');
  if (!GITHUB_TOKEN && !DRY_RUN) fail('GITHUB_TOKEN 없음');
  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const R = '/repos/' + GITHUB_REPOSITORY;
  const pr = await gh(R + '/pulls/' + PR_NUMBER);
  if (pr.state !== 'open') { console.log('열린 PR 아님 — 건너뜀'); return; }
  const headSha = pr.head.sha;
  const files = await all(R + '/pulls/' + PR_NUMBER + '/files');
  const comments = await all(R + '/issues/' + PR_NUMBER + '/comments');
  const res = decide({ cfg, files, labels: (pr.labels || []).map(l => l.name), headSha, states: codexStates(comments) });
  const desc = res.desc.length > 140 ? res.desc.slice(0, 139) + '…' : res.desc;
  console.log('PR #' + PR_NUMBER + ' head ' + headSha + ' → ' + res.state + ' : ' + desc);
  res.hits.slice(0, 40).forEach(h => console.log('  - ' + h.file + ' : ' + h.why));
  if (GITHUB_STEP_SUMMARY) {
    const md = ['### 보안 변경 독립 검토', '', '| 항목 | 값 |', '|---|---|', '| PR 최종 커밋 | `' + headSha.slice(0, 10) + '` |', '| 보안 검토 대상 | ' + (res.sensitive ? '예' : '아니오') + ' |', '| 결과 | ' + res.state + ' — ' + desc + ' |', '',
      res.hits.length ? '대상으로 본 이유:\n\n' + res.hits.slice(0, 40).map(h => '- `' + h.file + '` : ' + h.why).join('\n') : ''];
    fs.appendFileSync(GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  }
  if (DRY_RUN) return;
  await gh(R + '/statuses/' + headSha, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: res.state, context: CONTEXT, description: desc, target_url: GITHUB_SERVER_URL && GITHUB_RUN_ID ? GITHUB_SERVER_URL + '/' + GITHUB_REPOSITORY + '/actions/runs/' + GITHUB_RUN_ID : undefined }) });
})().catch(e => fail(e.message));
