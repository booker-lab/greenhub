'use client';

import { Alert, AlertDescription } from '@greenhub/ui/components/alert';
import { Badge } from '@greenhub/ui/components/badge';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import { LoadingButton } from '@/components/LoadingButton';
import PageFrame from '@/components/PageFrame';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { CONNECTION_UNSTABLE_MESSAGE, isConnectionFailure } from '@/lib/load-error-message';
import { MyPageBackButton } from '../../_back-button';
import { currentMyPageLoginUrl } from '../../_login';

const API_URL = getApiBaseUrl();
const MARKETING_NOT_USED_IN_PILOT = true;

const TEXT_SM = 'm-0 p-0 text-[15px] leading-[1.45]';
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;

type MarketingChannel = 'alimtalk' | 'sms';

interface MarketingPreferences {
  alimtalk: boolean;
  sms: boolean;
}

type Requester = (input: string, init: RequestInit) => Promise<Response>;

const CHANNELS: Array<{
  id: MarketingChannel;
  title: string;
  description: string;
}> = [
  {
    id: 'alimtalk',
    title: '카카오톡 마케팅',
    description: '신상품과 할인 정보를 카카오톡으로 받는 선택 동의입니다.',
  },
  {
    id: 'sms',
    title: '문자 마케팅',
    description: '신상품과 할인 정보를 문자로 받는 선택 동의입니다.',
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPreferencePair(value: unknown): MarketingPreferences | null {
  if (
    !isRecord(value) ||
    typeof value['alimtalk'] !== 'boolean' ||
    typeof value['sms'] !== 'boolean'
  ) {
    return null;
  }
  return {
    alimtalk: value['alimtalk'],
    sms: value['sms'],
  };
}

function readMarketingPreferences(value: unknown): MarketingPreferences | null {
  if (!isRecord(value)) return null;
  return readPreferencePair(value['notificationPreferences']);
}

/**
 * 화면에 보일 실패 안내. 연결이 끊긴 실패는 브라우저 원문("Failed to fetch") 대신 앱 공통 연결 안내를 쓰고,
 * 그 밖에는 이 화면이 만든 한국어 문구를 그대로 쓴다.
 */
function settingsErrorMessage(cause: unknown, fallback: string): string {
  if (isConnectionFailure(cause)) return CONNECTION_UNSTABLE_MESSAGE;
  return cause instanceof Error ? cause.message : fallback;
}

async function fetchMarketingPreferences(
  accessToken: string,
  request: Requester = fetch,
): Promise<MarketingPreferences> {
  if (!accessToken) throw new Error('로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.');

  const response = await request(`${API_URL}/auth/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error('지금 마케팅 동의 상태를 불러오지 못했어요.');
  }

  const body: unknown = await response.json().catch(() => null);
  const preferences = readMarketingPreferences(body);
  if (!preferences) {
    throw new Error('지금 마케팅 동의 상태를 확인하지 못했어요.');
  }
  return preferences;
}

async function withdrawMarketingPreference(
  channel: MarketingChannel,
  accessToken: string,
  request: Requester = fetch,
): Promise<MarketingPreferences> {
  if (!accessToken) throw new Error('로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.');

  const response = await request(`${API_URL}/notifications/me/preferences`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ [channel]: false }),
  });
  if (!response.ok) {
    throw new Error('마케팅 동의를 철회하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }

  const body: unknown = await response.json().catch(() => null);
  const preferences = readPreferencePair(body);
  if (!preferences || preferences[channel] !== false) {
    throw new Error('마케팅 동의 철회 결과를 확인하지 못했어요. 새로고침해 상태를 확인해 주세요.');
  }
  return preferences;
}

function MarketingChannelCard({
  channel,
  agreed,
  pending,
  onWithdraw,
}: {
  channel: (typeof CHANNELS)[number];
  agreed: boolean;
  pending: boolean;
  onWithdraw: () => void;
}) {
  return (
    <div className="rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4">
      <div className="flex flex-row flex-nowrap items-start justify-between gap-4">
        <div>
          <p className={TEXT_SM} style={BOLD}>
            {channel.title}
          </p>
          <p className={`${TEXT_SM} mt-1`} style={{ color: 'var(--color-text-secondary)' }}>
            {channel.description}
          </p>
        </div>
        <Badge variant="secondary" className="shrink-0 rounded-sm">
          {agreed ? '동의함' : '동의하지 않음'}
        </Badge>
      </div>

      {agreed && (
        <LoadingButton
          type="button"
          variant="secondary"
          className="mt-4 w-full"
          loading={pending}
          disabled={pending}
          onClick={onWithdraw}
        >
          {channel.title} 즉시 철회
        </LoadingButton>
      )}
    </div>
  );
}

function SettingsFrame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <PageFrame title="마케팅 알림 설정" back={<MyPageBackButton onBack={onBack} />} column>
      <div className="flex flex-col items-stretch justify-start gap-4">{children}</div>
    </PageFrame>
  );
}

export default function NotificationSettingsPage() {
  const router = useRouter();

  if (MARKETING_NOT_USED_IN_PILOT) {
    return (
      <SettingsFrame onBack={() => router.back()}>
        <Alert role="alert" variant="secondary">
          <AlertDescription>
            <p className={`${TEXT_SM} mb-1`} style={BOLD}>
              지금은 마케팅 알림을 보내지 않아요.
            </p>
            <p className={TEXT_SM}>
              주문·결제·배송에 필요한 정보성 연락은 마케팅 동의와 상관없이 계속 보내 드려요.
            </p>
          </AlertDescription>
        </Alert>
      </SettingsFrame>
    );
  }

  return <LegacyNotificationSettingsPage />;
}

function LegacyNotificationSettingsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [preferences, setPreferences] = useState<MarketingPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingChannel, setPendingChannel] = useState<MarketingChannel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const accessToken = session?.user?.accessToken;

  useEffect(() => {
    void reloadKey;
    if (status === 'unauthenticated') {
      router.replace(currentMyPageLoginUrl());
      return;
    }
    if (status !== 'authenticated') return;
    if (!accessToken) {
      setPreferences(null);
      setError('로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotice(null);
    fetchMarketingPreferences(accessToken)
      .then((nextPreferences) => {
        if (!cancelled) setPreferences(nextPreferences);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setPreferences(null);
        setError(settingsErrorMessage(cause, '지금 상태를 확인하지 못했어요.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, reloadKey, router, status]);

  async function handleWithdraw(channel: MarketingChannel) {
    if (!accessToken || !preferences?.[channel] || pendingChannel) return;

    setPendingChannel(channel);
    setError(null);
    setNotice(null);
    try {
      const nextPreferences = await withdrawMarketingPreference(channel, accessToken);
      setPreferences(nextPreferences);
      const label = CHANNELS.find((candidate) => candidate.id === channel)?.title ?? '마케팅';
      setNotice(`${label} 동의를 철회했어요.`);
    } catch (cause: unknown) {
      setError(
        settingsErrorMessage(cause, '마케팅 동의를 철회하지 못했어요. 잠시 후 다시 시도해 주세요.'),
      );
    } finally {
      setPendingChannel(null);
    }
  }

  return (
    <SettingsFrame onBack={() => router.back()}>
      <div className="rounded-lg p-4" style={{ background: 'var(--color-surface-muted)' }}>
        <p className={`${TEXT_SM} mb-1`} style={BOLD}>
          정보성 연락은 계속 제공됩니다
        </p>
        <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
          주문·결제·배송을 위한 정보성 연락은 선택 마케팅과 별개이며, 마케팅 동의 여부와 관계없이
          필요한 안내를 받을 수 있습니다.
        </p>
      </div>

      <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
        아래 상태는 로그인한 계정의 서버 저장값을 새로 확인한 결과입니다.
      </p>

      {loading && (
        <p
          className="m-0 p-0 py-8 text-center text-[16px] leading-[1.55]"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          현재 동의 상태를 확인하는 중...
        </p>
      )}

      {error && (
        <Alert role="alert" variant="destructive">
          <AlertDescription>
            <div className="flex flex-col items-stretch justify-start gap-3">
              <p className={TEXT_SM}>{error}</p>
              {!preferences && status === 'authenticated' && (
                <Button
                  type="button"
                  variant="plain"
                  onClick={() => setReloadKey((value) => value + 1)}
                >
                  다시 확인
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert role="alert" variant="secondary">
          <AlertDescription>
            <p className={TEXT_SM}>{notice}</p>
          </AlertDescription>
        </Alert>
      )}

      {!loading &&
        preferences &&
        CHANNELS.map((channel) => (
          <MarketingChannelCard
            key={channel.id}
            channel={channel}
            agreed={preferences[channel.id]}
            pending={pendingChannel === channel.id}
            onWithdraw={() => handleWithdraw(channel.id)}
          />
        ))}

      {!loading && preferences && (
        <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
          동의·철회 증거와 보관은 서버 정책에 따라 처리되며 이 화면은 해당 기록에 직접 접근하지
          않습니다.
        </p>
      )}
    </SettingsFrame>
  );
}
