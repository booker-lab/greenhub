import type { ConfigService } from '@nestjs/config';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { AligoClient, type AlimtalkResult } from './aligo.client';
import { NoticeWatchService } from './notice-watch.service';
import { NotificationsService } from './notifications.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse('2027-01-17T01:00:00.000Z');
const variables = { orderId: 'order-1', name: '홍길동' };

function clientWith(reply: () => unknown) {
  const values: Record<string, string> = {
    ALIGO_API_KEY: 'k',
    ALIGO_USER_ID: 'u',
    ALIGO_SENDER_KEY: 's',
    ALIGO_SENDER_PHONE: '0212345678',
    ALIGO_TEMPLATE_CODES_JSON: JSON.stringify({ ORDER_ACCEPTED: 'X' }),
  };
  const calls: Array<{ url: string; body: URLSearchParams }> = [];
  global.fetch = jest.fn(async (url: string, init: { body: URLSearchParams }) => {
    calls.push({ url, body: init.body });
    return { status: 200, json: async () => reply() } as unknown as Response;
  }) as never;
  const client = new AligoClient({
    get: (key: string, fallback: string) => values[key] ?? fallback,
  } as unknown as ConfigService);
  return { client, calls };
}

const detail = (row: Record<string, unknown>) => ({ code: 0, message: 'ok', list: [row] });

describe('알림톡 대체문자와 결과 조회 요청', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('알림톡 요청에 같은 본문의 대체문자를 싣고, 접수되면 코드가 문자를 따로 보내지 않는다', async () => {
    const { client, calls } = clientWith(() => ({ code: 0, info: { mid: 77 } }));
    await expect(
      client.sendAlimtalk('01012345678', 'ORDER_ACCEPTED', variables),
    ).resolves.toMatchObject({ outcome: 'ACCEPTED', channel: 'alimtalk', smsAttempts: 0 });
    expect(calls).toHaveLength(1);
    const { body } = calls[0];
    expect(body.get('failover')).toBe('Y');
    expect(body.get('fsubject_1')).toBe('그린러브 주문 안내');
    expect(body.get('fmessage_1')).toBe(body.get('message_1'));
  });

  it('바로 거절되면 접수되지 않아 대체문자도 없으므로 코드가 문자를 한 번만 보낸다', async () => {
    let first = true;
    const { client, calls } = clientWith(() => {
      if (first) {
        first = false;
        return { code: -99, message: '템플릿이 없습니다' };
      }
      return { result_code: 1, msg_id: 5 };
    });
    await expect(
      client.sendAlimtalk('01012345678', 'ORDER_ACCEPTED', variables),
    ).resolves.toMatchObject({ outcome: 'ACCEPTED', channel: 'sms', smsAttempts: 1 });
    expect(calls.map(({ url }) => new URL(url).pathname)).toEqual([
      '/akv10/alimtalk/send/',
      '/send/',
    ]);
  });

  it.each<[string, unknown, Partial<AlimtalkResult>]>([
    ['전달됨', detail({ msgid: '9', rslt: '0', rslt_message: '', smid: '0' }), { state: 'DELIVERED' }],
    ['전송 중', detail({ msgid: 'Q9', rslt: '', smid: '0' }), { state: 'PENDING' }],
    ['목록에 없음', { code: 0, message: 'ok', list: [] }, { state: 'PENDING' }],
    [
      '실패',
      detail({ msgid: '9', rslt: 'U', rslt_message: '메시지가 템플릿과 일치하지않음', smid: '0' }),
      { state: 'FAILED', reason: '메시지가 템플릿과 일치하지않음', smsFallbackSent: false },
    ],
    [
      '실패 뒤 문자',
      detail({ msgid: '9', rslt: 'K', rslt_message: '카카오톡 미사용', smid: '123' }),
      { state: 'FAILED', smsFallbackSent: true },
    ],
    [
      '사유를 알 수 없어도 대체문자가 나갔으면 실패',
      detail({ msgid: '9', rslt: 'Z', rslt_message: '', smid: '123' }),
      { state: 'FAILED', smsFallbackSent: true },
    ],
    ...['수신 차단', '전송 실패', '카카오톡 미가입자 없음', '유효시간 초과', '발신 프로필 만료'].map(
      (reason): [string, unknown, Partial<AlimtalkResult>] => [
        reason,
        detail({ msgid: '9', rslt: 'M', rslt_message: reason, smid: '0' }),
        { state: 'FAILED', reason, smsFallbackSent: false },
      ],
    ),
    [
      '모르는 값',
      detail({ msgid: '9', rslt: 'R', rslt_message: '수신확인 010-1234-5678', smid: '0' }),
      { state: 'UNREADABLE', rslt: 'R', reason: '수신확인 ***' },
    ],
    [
      '문제가 없다는 문구는 실패가 아니다',
      detail({ msgid: '9', rslt: 'R', rslt_message: '오류 없음', smid: '0' }),
      { state: 'UNREADABLE' },
    ],
    ['조회 거절', { code: -101, message: '인증오류입니다.' }, { state: 'UNAVAILABLE' }],
  ])('결과 조회 응답을 읽는다: %s', async (_label, reply, expected) => {
    const { client, calls } = clientWith(() => reply);
    await expect(client.fetchAlimtalkResult('77')).resolves.toMatchObject(expected);
    expect(calls[0].url).toBe('https://kakaoapi.aligo.in/akv10/history/detail/');
    expect(calls[0].body.get('mid')).toBe('77');
  });
});

describe('보낸 알림톡의 실제 결과 확인', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick'] }));
  afterEach(() => jest.useRealTimers());

  async function setup(channel: 'alimtalk' | 'sms' = 'alimtalk') {
    const memory = createInMemoryFirestore({
      'users/user-1': { id: 'user-1', phone: '01011112222' },
      'orders/order-1': { id: 'order-1', storeId: 'store-1', userId: 'user-1', status: 'ACCEPTED' },
    });
    const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    const fetchAlimtalkResult = jest.fn<Promise<AlimtalkResult>, [string]>();
    const aligo = {
      sendAlimtalk: jest.fn().mockResolvedValue({
        success: true,
        outcome: 'ACCEPTED',
        channel,
        message: '본문',
        alimtalkAttempts: 1,
        smsAttempts: 0,
        providerReceipt: '77',
        attemptId: 'a',
        needsVerify: false,
      }),
      fetchAlimtalkResult,
    };
    const writer = new OperationIssueWriterService(memory.firestore as never, alerts as never);
    const notifications = new NotificationsService(
      memory.firestore as never,
      aligo as never,
      {} as never,
      writer,
      alerts as never,
    );
    const watch = new NoticeWatchService(
      memory.firestore as never,
      aligo as never,
      notifications,
      writer,
      alerts as never,
    );
    await notifications.sendToUser('user-1', 'ORDER_ACCEPTED', variables, 'order-1', 'key-1');
    const list = (prefix: string) =>
      [...memory.records.entries()]
        .filter(([path]) => path.startsWith(prefix))
        .map(([, data]) => data);
    const at = async (elapsedMs: number) => {
      jest.setSystemTime(NOW + elapsedMs);
      await watch.checkAlimtalkResults();
      await new Promise((resolve) => setImmediate(resolve));
    };
    const send = (key: string) =>
      notifications.sendToUser('user-1', 'ORDER_ACCEPTED', variables, 'order-1', key);
    return {
      alerts,
      fetchAlimtalkResult,
      at,
      send,
      notice: () => list('notifications/')[0],
      issues: () => list('operationIssues/'),
    };
  }

  it('몇 분 뒤 한 번 조회해 전달됐으면 끝낸다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({ state: 'DELIVERED' });
    await h.at(1 * MINUTE);
    expect(h.fetchAlimtalkResult).not.toHaveBeenCalled();
    await h.at(5 * MINUTE);
    await h.at(15 * MINUTE);
    expect(h.fetchAlimtalkResult.mock.calls).toEqual([['77']]);
    expect(h.notice()['resultCheck']).toMatchObject({ status: 'DELIVERED' });
    expect(h.issues()).toHaveLength(0);
  });

  it('문자로도 이어지지 않은 실패는 대체문자가 늦을 수 있어 한 번 더 본 뒤 운영 기록을 연다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({
      state: 'FAILED',
      reason: '메시지가 템플릿과 일치하지않음',
      smsFallbackSent: false,
    });
    await h.at(5 * MINUTE);
    expect(h.issues()).toHaveLength(0);
    await h.at(20 * MINUTE);
    await h.at(60 * MINUTE);
    expect(h.fetchAlimtalkResult).toHaveBeenCalledTimes(2);
    expect(h.issues()).toHaveLength(1);
    expect(h.issues()[0]).toMatchObject({
      type: 'CUSTOMER_NOTICE_FAILED',
      status: 'OPEN',
      latestSnapshot: { failureStage: 'alimtalk_result', notificationId: h.notice()['id'] },
    });
    expect(h.notice()['resultCheck']).toMatchObject({
      status: 'FAILED',
      reason: '메시지가 템플릿과 일치하지않음',
    });
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
  });

  it('대체문자로 이어졌으면 운영 기록 없이 사유만 한 번 알린다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({
      state: 'FAILED',
      reason: '카카오톡 미사용',
      smsFallbackSent: true,
    });
    await h.at(5 * MINUTE);
    expect(h.issues()).toHaveLength(0);
    expect(h.notice()['resultCheck']).toMatchObject({ status: 'SMS_FALLBACK' });
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
    expect(h.alerts.send.mock.calls[0][0]).toMatchObject({
      title: '알림톡 대신 문자가 나갔어요',
      dedupeKey: 'alimtalk-sms-fallback',
    });
  });

  it('결과가 늦으면 점점 드물게 여섯 번까지만 보고, 끝내 모르면 텔레그램으로 알린다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({ state: 'PENDING' });
    for (let elapsed = 0; elapsed <= 30 * HOUR; elapsed += 10 * MINUTE) await h.at(elapsed);
    expect(h.fetchAlimtalkResult).toHaveBeenCalledTimes(6);
    expect(h.notice()['resultCheck']).toMatchObject({ status: 'UNCONFIRMED' });
    expect(h.issues()).toHaveLength(0);
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
    expect(h.alerts.send.mock.calls[0][0].title).toBe('알림톡 결과를 확인하지 못했어요');
  });

  it('모르는 결과 값은 운영 기록 없이 받은 값을 남기고, 텔레그램은 하루 한 번 묶어 보낸다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({ state: 'UNREADABLE', rslt: 'R', reason: '수신확인' });
    // 첫 조회 뒤 대체문자 번호가 늦게 붙을 수 있어 한 번 더 본다.
    await h.at(5 * MINUTE);
    expect(h.alerts.send).not.toHaveBeenCalled();
    await h.at(20 * MINUTE);
    expect(h.issues()).toHaveLength(0);
    expect(h.notice()['resultCheck']).toMatchObject({
      status: 'UNCONFIRMED',
      rslt: 'R',
      reason: '수신확인',
    });
    const texts = () => h.alerts.send.mock.calls.map(([input]) => input);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toMatchObject({
      title: '알림톡 결과 값을 읽지 못했어요',
      lines: ["값 'R' (사유 '수신확인') 1건", '알리고 전송 내역에서 실제로 갔는지 확인하세요.'],
    });

    // 같은 날 더 생긴 것은 다음 날 아침에 한 번에 보낸다.
    for (const id of ['late-1', 'late-2', 'late-3']) {
      await h.send(id);
    }
    h.fetchAlimtalkResult.mockImplementation(async () => ({
      state: 'UNREADABLE',
      rslt: h.fetchAlimtalkResult.mock.calls.length % 2 ? 'R' : 'T',
      reason: null,
    }));
    for (let elapsed = 30 * MINUTE; elapsed <= 22 * HOUR; elapsed += 10 * MINUTE) {
      await h.at(elapsed);
    }
    expect(texts()).toHaveLength(1);
    await h.at(23 * HOUR);
    await h.at(25 * HOUR);
    expect(texts()).toHaveLength(2);
    const counts = (texts()[1].lines as string[]).slice(0, -1).map((line) => /(\d+)건$/.exec(line)?.[1]);
    expect(counts.reduce((sum, count) => sum + Number(count), 0)).toBe(3);
    expect(JSON.stringify(texts())).not.toMatch(/본문|010\d{8}/);
    expect(h.issues()).toHaveLength(0);
  });

  it('모르는 결과 값 알림이 닿지 않으면 다음 실행이 다시 보낸다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({ state: 'UNREADABLE', rslt: 'R', reason: null });
    h.alerts.send.mockResolvedValueOnce(false);
    await h.at(5 * MINUTE);
    await h.at(20 * MINUTE);
    await h.at(30 * MINUTE);
    await h.at(40 * MINUTE);
    expect(h.alerts.send).toHaveBeenCalledTimes(2);
  });

  it('조회가 모두 거절되면 작업 실패로 드러낸다', async () => {
    const h = await setup();
    h.fetchAlimtalkResult.mockResolvedValue({ state: 'UNAVAILABLE', reason: '인증오류입니다.' });
    await expect(h.at(5 * MINUTE)).rejects.toThrow('알림톡 결과 조회');
    expect(h.notice()['resultCheck']).toMatchObject({ status: 'PENDING', attempts: 1 });
  });

  it('문자로 나간 알림은 조회하지 않는다', async () => {
    const h = await setup('sms');
    await h.at(5 * MINUTE);
    expect(h.fetchAlimtalkResult).not.toHaveBeenCalled();
    expect(h.notice()['resultCheck']).toBeNull();
  });
});

describe('보내다 멈춘 알림', () => {
  const LEASE_EXPIRED = new Date(Date.now() - 10 * MINUTE).toISOString();
  const LEASE_ACTIVE = new Date(Date.now() + 4 * MINUTE).toISOString();
  const base = {
    status: 'PROCESSING',
    orderId: 'order-1',
    templateCode: 'ORDER_DELIVERING',
    userId: 'user-1',
    leaseId: 'lease-1',
    lastOutcome: null,
  };

  function setup(records: Record<string, Record<string, unknown>>) {
    const memory = createInMemoryFirestore({
      'orders/order-1': { id: 'order-1', storeId: 'store-1', userId: 'user-1' },
      ...records,
    });
    const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    const writer = new OperationIssueWriterService(memory.firestore as never, alerts as never);
    const aligo = { sendAlimtalk: jest.fn(), fetchAlimtalkResult: jest.fn() };
    const notifications = new NotificationsService(
      memory.firestore as never,
      aligo as never,
      {} as never,
      writer,
      alerts as never,
    );
    const watch = new NoticeWatchService(
      memory.firestore as never,
      aligo as never,
      notifications,
      writer,
      alerts as never,
    );
    const issues = () =>
      [...memory.records.entries()]
        .filter(([path]) => path.startsWith('operationIssues/'))
        .map(([, data]) => data);
    return { memory, watch, aligo, issues };
  }

  it('소유 기한이 지난 것만 확인 대상으로 닫고 운영 기록을 연다. 다시 보내지는 않는다', async () => {
    const h = setup({
      'notificationDeliveries/stuck': {
        ...base,
        idempotencyKey: 'key-stuck',
        leaseExpiresAt: LEASE_EXPIRED,
      },
      'notificationDeliveries/active': {
        ...base,
        templateCode: 'ORDER_DELIVERED',
        idempotencyKey: 'key-active',
        leaseExpiresAt: LEASE_ACTIVE,
      },
      'notifications/n-1': { id: 'n-1', idempotencyKey: 'key-stuck' },
    });
    await h.watch.closeStuckDeliveries();
    await h.watch.closeStuckDeliveries();
    expect(h.memory.read('notificationDeliveries/stuck')).toMatchObject({
      status: 'NEEDS_VERIFY',
      needsVerify: true,
    });
    expect(h.memory.read('notificationDeliveries/active')).toMatchObject({ status: 'PROCESSING' });
    expect(h.issues()).toHaveLength(1);
    expect(h.issues()[0]).toMatchObject({
      title: '고객 안내 확인 필요',
      latestSnapshot: { templateCode: 'ORDER_DELIVERING', notificationId: 'n-1' },
    });
    expect(h.aligo.sendAlimtalk).not.toHaveBeenCalled();
  });

  it('접수까지 확인된 알림은 보낸 것으로 닫고 기록을 열지 않는다', async () => {
    const h = setup({
      'notificationDeliveries/accepted': {
        ...base,
        idempotencyKey: 'key-accepted',
        lastOutcome: 'ACCEPTED',
        leaseExpiresAt: LEASE_EXPIRED,
      },
    });
    await h.watch.closeStuckDeliveries();
    expect(h.memory.read('notificationDeliveries/accepted')).toMatchObject({ status: 'SENT' });
    expect(h.issues()).toHaveLength(0);
  });
});
