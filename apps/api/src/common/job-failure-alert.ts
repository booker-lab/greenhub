import { Inject, Logger, Optional } from '@nestjs/common';
import { OPS_ALERT_LINKS } from '../ops-alerts/ops-alert-links';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';

const OPS_ALERTS_PROPERTY = '__jobFailureOpsAlerts';
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const logger = new Logger('JobFailureAlert');

/** 알림에 싣는 오류 종류. 메시지 원문에는 문서 값이 섞일 수 있어 이름과 짧은 코드만 쓴다. */
export function describeJobError(error: unknown): string {
  const name = error instanceof Error && SAFE_NAME.test(error.name) ? error.name : 'UnknownError';
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'number') return `${name} (코드 ${code})`;
  return typeof code === 'string' && SAFE_NAME.test(code) ? `${name} (코드 ${code})` : name;
}

/**
 * 정기 작업이 예외로 끝나면 작업 이름과 오류 종류를 운영 알림(텔레그램)으로 보내고 예외를 그대로 다시 던진다.
 * 같은 작업은 30분에 한 번만 알린다. `@Cron` 바로 아래에 붙인다(`@Cron`이 감싼 메서드를 등록하게).
 * OpsAlertService는 Nest가 속성으로 넣어 주므로 생성자를 바꾸지 않는다. 직접 만든 인스턴스는 알림 없이 돈다.
 */
export function AlertOnJobFailure(jobTitle: string): MethodDecorator {
  return (target, _propertyKey, descriptor) => {
    if (!Object.hasOwn(target, OPS_ALERTS_PROPERTY)) {
      Object.defineProperty(target, OPS_ALERTS_PROPERTY, { value: undefined, writable: true });
      Optional()(target, OPS_ALERTS_PROPERTY);
      Inject(OpsAlertService)(target, OPS_ALERTS_PROPERTY);
    }
    const original = descriptor.value as unknown as (...args: unknown[]) => Promise<unknown>;
    const wrapped = async function (this: Record<string, unknown>, ...args: unknown[]) {
      try {
        return await original.apply(this, args);
      } catch (error) {
        await alertJobFailure(
          this[OPS_ALERTS_PROPERTY] as OpsAlertService | undefined,
          jobTitle,
          error,
        );
        throw error;
      }
    };
    Object.defineProperty(wrapped, 'name', { value: original.name });
    descriptor.value = wrapped as never;
  };
}

async function alertJobFailure(
  opsAlerts: OpsAlertService | undefined,
  jobTitle: string,
  error: unknown,
): Promise<void> {
  if (!opsAlerts?.enabled) return;
  try {
    await opsAlerts.send({
      level: 'critical',
      title: `정기 작업 실패: ${jobTitle}`,
      lines: [`오류 ${describeJobError(error)}`, '계속 오면 서버 로그를 확인하세요.'],
      links: [OPS_ALERT_LINKS.operations],
      dedupeKey: `job-failure:${jobTitle}`,
    });
  } catch {
    logger.warn(`정기 작업 실패 알림을 보내지 못했습니다: ${jobTitle}`);
  }
}
