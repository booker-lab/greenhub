/**
 * 비밀값 job의 job 수준 실행자 조건 계약 spec(2026-11-28 야간 감사 CI-3).
 *
 * 실행자 검사(github.triggering_actor)를 두는 workflow에서, 실패한 job만 다시 실행하면 앞선 검사 job은
 * 다시 돌지 않는다. 그래서 비밀값(secrets.)을 읽는 job은 job 수준 `if`에도 실행자 조건을 둬,
 * 다른 사람이 다시 실행하면 job 자체가 시작되지 않게 한다(e2e.yml과 같은 방식).
 *
 * Deterministic only: workflow 파일을 텍스트로 읽는다. 네트워크·secret·외부 변경 없음.
 *   node --test scripts/secret-job-gate.spec.mjs
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOWS = path.resolve(HERE, '..', '.github', 'workflows');

/** `jobs:` 아래 2칸 들여쓴 job 이름별로 본문을 자른다. */
function splitJobs(source) {
  const start = source.indexOf('\njobs:\n');
  assert.ok(start >= 0, 'workflow must have a jobs: block');
  const body = source.slice(start + '\njobs:\n'.length);
  const jobs = [];
  const re = /^ {2}([A-Za-z0-9_-]+):\n/gm;
  const marks = [...body.matchAll(re)];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : body.length;
    jobs.push({ name: m[1], text: body.slice(m.index, end) });
  });
  return jobs;
}

/** steps 앞(job 머리)의 4칸 들여쓴 `if:` 값. */
function jobLevelIf(jobText) {
  const steps = jobText.indexOf('\n    steps:');
  const header = steps >= 0 ? jobText.slice(0, steps) : jobText;
  const lines = header.split('\n');
  const i = lines.findIndex((l) => l.startsWith('    if: '));
  if (i < 0) return '';
  const first = lines[i].slice('    if: '.length);
  if (first !== '>-' && first !== '>' && first !== '|') return first;
  // 여러 줄(`if: >-`)이면 더 깊게 들여쓴 다음 줄들을 잇는다.
  const rest = [];
  for (const l of lines.slice(i + 1)) {
    if (!l.startsWith('      ')) break;
    rest.push(l.trim());
  }
  return rest.join(' ');
}

const gatedWorkflows = readdirSync(WORKFLOWS)
  .filter((f) => f.endsWith('.yml'))
  .map((f) => ({ file: f, source: readFileSync(path.join(WORKFLOWS, f), 'utf8') }))
  // 실행자 정책이 있는 workflow만(검사 job·step이 triggering_actor를 읽는다).
  .filter(({ source }) => source.includes('github.triggering_actor'));

describe('비밀값 job의 job 수준 실행자 조건(CI-3)', () => {
  it('실행자 정책이 있는 workflow를 찾는다', () => {
    assert.ok(gatedWorkflows.length >= 10, `found only ${gatedWorkflows.length} workflows`);
  });

  for (const { file, source } of gatedWorkflows) {
    for (const job of splitJobs(source)) {
      if (!job.text.includes('secrets.')) continue;
      it(`${file} ${job.name}: job 수준 if에 실행자·triggering actor 조건이 있다`, () => {
        const cond = jobLevelIf(job.text);
        for (const fragment of [
          'github.actor == github.repository_owner',
          'github.triggering_actor == github.repository_owner',
        ]) {
          assert.ok(
            cond.includes(fragment),
            `${file} ${job.name} job-level if must contain ${fragment}`,
          );
        }
      });
    }
  }
});
