import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configuredSellerAppOrigin } from '../common/cors-origin';
import { resolveDeploymentEnvironmentName } from '../config/runtime-config';
import type { OpsAlertLink } from './ops-alert-links';

// 운영자 휴대폰 알림(텔레그램 봇). 알리고(고객 알림톡)와 다른 경로라 알리고 잔액·IP 문제도 알릴 수 있다.
// OPS_TELEGRAM_BOT_TOKEN·OPS_TELEGRAM_CHAT_ID가 둘 다 있을 때만 보내고, 없으면 아무것도 하지 않는다.
// 알림 실패는 업무 흐름을 막지 않는다(로그만 남김). 고객 이름·전화·주소는 싣지 않는다.

const TELEGRAM_API = 'https://api.telegram.org';
const SEND_TIMEOUT_MS = 5_000;
// 텔레그램이 잠깐 답하지 않을 때 다시 보내기 전 쉬는 시간. 모두 세 번까지 보낸다.
export const OPS_ALERT_RETRY_DELAYS_MS: readonly number[] = [500, 2_000];
const DEFAULT_DEDUPE_WINDOW_MS = 30 * 60_000;
const MAX_TEXT_LENGTH = 3_500;

export type OpsAlertLevel = 'critical' | 'warning' | 'info';

const LEVEL_MARK: Record<OpsAlertLevel, string> = {
  critical: '🔴',
  warning: '🟡',
  info: '🟢',
};

@Injectable()
export class OpsAlertService {
  private readonly logger = new Logger(OpsAlertService.name);
  private readonly token: string;
  private readonly chatId: string;
  private readonly disabledReason: string | null;
  private readonly environmentLabel: string;
  private readonly sellerOrigin: string | null;
  private readonly recent = new Map<string, number>();
  private readonly sending = new Set<string>();

  constructor(
    config: ConfigService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.token = config.get<string>('OPS_TELEGRAM_BOT_TOKEN', '')?.trim() ?? '';
    this.chatId = config.get<string>('OPS_TELEGRAM_CHAT_ID', '')?.trim() ?? '';
    const outboundDenied =
      config.get<string>('GREENHUB_LOCAL_PROVIDER_OUTBOUND_POLICY', '') ===
      'DENY_ALL_EXTERNAL_PROVIDER_DISPATCH';
    const e2e = config.get<string>('ROUND_DIRECT_E2E_ENABLED', 'false') === 'true';
    this.disabledReason =
      !this.token || !this.chatId
        ? 'not_configured'
        : outboundDenied
          ? 'local_outbound_denied'
          : e2e
            ? 'e2e_runtime'
            : null;
    const environment = resolveDeploymentEnvironmentName({
      GREENHUB_ENVIRONMENT_NAME: config.get<string>('GREENHUB_ENVIRONMENT_NAME', ''),
      RAILWAY_ENVIRONMENT_NAME: config.get<string>('RAILWAY_ENVIRONMENT_NAME', ''),
    });
    this.environmentLabel = environment && environment !== 'production' ? ` [${environment}]` : '';
    this.sellerOrigin = configuredSellerAppOrigin({
      CORS_ORIGIN: config.get<string>('CORS_ORIGIN', ''),
    });
  }

  get enabled(): boolean {
    return this.disabledReason === null;
  }

  /**
   * 알림 한 건. dedupeKey가 같으면 기본 30분 안에는 한 번만 보낸다(같은 장애가 매분 반복될 때).
   * 전송이 실패하면 짧게 다시 보내고, 끝내 실패하면 보낸 것으로 치지 않아 다음 알림이 막히지 않는다.
   * links는 처리할 화면이다. 끝에 한 줄씩 붙고, 판매자 앱 주소 설정이 없으면 링크 없이 보낸다.
   * 절대 throw하지 않는다.
   */
  async send(input: {
    level: OpsAlertLevel;
    title: string;
    lines?: string[];
    links: readonly OpsAlertLink[];
    dedupeKey?: string;
    dedupeWindowMs?: number;
  }): Promise<boolean> {
    if (!this.enabled) return false;
    const key = input.dedupeKey;
    if (!key) return this.deliver(this.compose(input));
    const last = this.recent.get(key);
    const window = input.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
    if (last !== undefined && this.now() - last < window) return false;
    // 같은 알림을 보내는 중이면 겹쳐 보내지 않는다.
    if (this.sending.has(key)) return false;
    this.sending.add(key);
    try {
      const sent = await this.deliver(this.compose(input));
      if (sent) {
        this.recent.delete(key);
        this.recent.set(key, this.now());
        if (this.recent.size > 500) this.recent.delete(this.recent.keys().next().value as string);
      }
      return sent;
    } finally {
      this.sending.delete(key);
    }
  }

  private compose(input: {
    level: OpsAlertLevel;
    title: string;
    lines?: string[];
    links: readonly OpsAlertLink[];
  }): string {
    const linkText = this.sellerOrigin
      ? input.links.map((link) => `\n${link.label}: ${this.sellerOrigin}${link.path}`).join('')
      : '';
    const body = [
      `${LEVEL_MARK[input.level]} 그린러브${this.environmentLabel} · ${input.title}`,
      ...(input.lines ?? []),
    ]
      .join('\n')
      .slice(0, MAX_TEXT_LENGTH - linkText.length);
    return `${body}${linkText}`;
  }

  private async deliver(text: string): Promise<boolean> {
    for (let attempt = 0; ; attempt += 1) {
      const result = await this.deliverOnce(text);
      if (result !== 'retry') return result === 'sent';
      if (attempt >= OPS_ALERT_RETRY_DELAYS_MS.length) return false;
      await this.sleep(OPS_ALERT_RETRY_DELAYS_MS[attempt]);
    }
  }

  private async deliverOnce(text: string): Promise<'sent' | 'retry' | 'rejected'> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(`${TELEGRAM_API}/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        this.logger.warn(`[OpsAlert] 텔레그램 응답 ${res.status}`);
        // 토큰·채팅 ID·본문 문제(4xx)는 다시 보내도 같다. 몰림(429)과 서버 오류만 다시 보낸다.
        return res.status === 429 || res.status >= 500 ? 'retry' : 'rejected';
      }
      return 'sent';
    } catch (error) {
      // 토큰이 든 URL을 로그에 남기지 않는다.
      this.logger.warn(
        `[OpsAlert] 텔레그램 전송 실패: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      return 'retry';
    } finally {
      clearTimeout(timer);
    }
  }
}
