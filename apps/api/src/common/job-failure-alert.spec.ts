import { Injectable } from '@nestjs/common';
import { Cron, ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { AlertOnJobFailure, describeJobError } from './job-failure-alert';

@Injectable()
class SampleJobs {
  failure: Error | null = null;

  @Cron('0 0 1 1 *', { name: 'sample' })
  @AlertOnJobFailure('시험 작업')
  async run(value = 1): Promise<number> {
    if (this.failure) throw this.failure;
    return value;
  }

  @Cron('0 0 1 1 *', { name: 'other' })
  @AlertOnJobFailure('다른 작업')
  async other(): Promise<void> {
    if (this.failure) throw this.failure;
  }
}

async function setup(withAlerts = true) {
  const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const moduleRef = await Test.createTestingModule({
    imports: [ScheduleModule.forRoot()],
    providers: [SampleJobs, ...(withAlerts ? [{ provide: OpsAlertService, useValue: alerts }] : [])],
  }).compile();
  moduleRef.useLogger(false);
  await moduleRef.init();
  return { alerts, moduleRef, jobs: moduleRef.get(SampleJobs) };
}

describe('AlertOnJobFailure', () => {
  it('실패하면 작업 이름과 오류 종류만 알리고 예외를 그대로 던진다', async () => {
    const { alerts, jobs, moduleRef } = await setup();
    const failure = Object.assign(new Error('9 FAILED_PRECONDITION: orders/고객-비밀 색인 없음'), {
      code: 9,
    });
    jobs.failure = failure;
    await expect(jobs.run()).rejects.toBe(failure);
    await expect(jobs.other()).rejects.toBe(failure);
    expect(alerts.send.mock.calls.map(([input]) => [input.title, input.dedupeKey])).toEqual([
      ['정기 작업 실패: 시험 작업', 'job-failure:시험 작업'],
      ['정기 작업 실패: 다른 작업', 'job-failure:다른 작업'],
    ]);
    expect(alerts.send.mock.calls[0][0].lines[0]).toBe('오류 Error (코드 9)');
    expect(JSON.stringify(alerts.send.mock.calls)).not.toContain('비밀');
    await moduleRef.close();
  });

  it('성공하면 결과를 그대로 주고 알리지 않으며, 예약 실행도 감싼 메서드를 부른다', async () => {
    const { alerts, jobs, moduleRef } = await setup();
    await expect(jobs.run(7)).resolves.toBe(7);
    expect(alerts.send).not.toHaveBeenCalled();
    jobs.failure = new Error('x');
    await moduleRef.get(SchedulerRegistry).getCronJob('sample').fireOnTick();
    await new Promise((resolve) => setImmediate(resolve));
    expect(alerts.send).toHaveBeenCalledTimes(1);
    await moduleRef.close();
  });

  it('알림 서비스가 없거나 알림이 실패해도 원래 예외만 드러난다', async () => {
    const failure = new Error('boom');
    const without = await setup(false);
    without.jobs.failure = failure;
    await expect(without.jobs.run()).rejects.toBe(failure);
    await without.moduleRef.close();

    const { alerts, jobs, moduleRef } = await setup();
    alerts.send.mockRejectedValue(new Error('telegram'));
    jobs.failure = failure;
    await expect(jobs.run()).rejects.toBe(failure);
    await moduleRef.close();
  });

  it('오류 종류에는 메시지를 싣지 않는다', () => {
    expect(describeJobError('문자열 오류')).toBe('UnknownError');
    expect(describeJobError(Object.assign(new TypeError('m'), { code: 'ECONNREFUSED' }))).toBe(
      'TypeError (코드 ECONNREFUSED)',
    );
  });

  it('모든 정기 작업에 실패 알림이 붙어 있다', () => {
    const root = join(__dirname, '..');
    const files = (readdirSync(root, { recursive: true }) as string[])
      .map((name) => join(root, name))
      .filter((path) => path.endsWith('.ts') && !path.endsWith('.spec.ts'))
      .filter((path) => statSync(path).isFile());
    let count = 0;
    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (!line.trim().startsWith('@Cron(')) return;
        count += 1;
        expect(`${file}: ${lines[index + 1].trim()}`).toContain('@AlertOnJobFailure(');
      });
    }
    expect(count).toBeGreaterThanOrEqual(10);
  });
});
