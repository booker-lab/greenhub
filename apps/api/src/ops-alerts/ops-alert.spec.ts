import { ConfigService } from '@nestjs/config';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OPS_ALERT_LINKS, orderAlertLink } from './ops-alert-links';
import { OPS_ALERT_RETRY_DELAYS_MS, OpsAlertService } from './ops-alert.service';
import { OpsDigestService } from './ops-digest.service';

function config(values: Record<string, string>) {
  return new ConfigService(values);
}

const configured = { OPS_TELEGRAM_BOT_TOKEN: 'bot-token', OPS_TELEGRAM_CHAT_ID: '12345' };

function okFetch() {
  return jest.fn(async () => new Response('{}', { status: 200 })) as unknown as jest.Mock;
}

describe('OpsAlertService', () => {
  it('토큰·채팅 ID가 없거나 로컬·E2E 실행이면 보내지 않는다', async () => {
    const cases: Array<Record<string, string>> = [
      {},
      { OPS_TELEGRAM_BOT_TOKEN: 'bot-token' },
      {
        ...configured,
        GREENHUB_LOCAL_PROVIDER_OUTBOUND_POLICY: 'DENY_ALL_EXTERNAL_PROVIDER_DISPATCH',
      },
      { ...configured, ROUND_DIRECT_E2E_ENABLED: 'true' },
    ];
    for (const values of cases) {
      const fetchImpl = okFetch();
      const service = new OpsAlertService(config(values), fetchImpl as never);
      expect(service.enabled).toBe(false);
      await expect(service.send({ level: 'info', title: 't', links: [] })).resolves.toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('텔레그램 sendMessage로 제목·본문을 보내고 운영 외 환경은 이름을 붙인다', async () => {
    const fetchImpl = okFetch();
    const service = new OpsAlertService(
      config({ ...configured, RAILWAY_ENVIRONMENT_NAME: 'staging' }),
      fetchImpl as never,
    );
    await expect(
      service.send({
        level: 'critical',
        title: '알리고 잔액 부족',
        lines: ['충전하세요.'],
        links: [],
      }),
    ).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/botbot-token/sendMessage');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ chat_id: '12345', disable_web_page_preview: true });
    expect(body.text).toBe('🔴 그린러브 [staging] · 알리고 잔액 부족\n충전하세요.');
  });

  it('Railway 밖 배포 환경 이름도 제목에 붙이고 운영은 붙이지 않는다', async () => {
    const stagingFetch = okFetch();
    await new OpsAlertService(
      config({ ...configured, GREENHUB_ENVIRONMENT_NAME: 'staging' }),
      stagingFetch as never,
    ).send({ level: 'info', title: '확인', links: [] });
    expect(JSON.parse(stagingFetch.mock.calls[0][1].body).text).toBe(
      '🟢 그린러브 [staging] · 확인',
    );

    const productionFetch = okFetch();
    await new OpsAlertService(
      config({ ...configured, GREENHUB_ENVIRONMENT_NAME: 'production' }),
      productionFetch as never,
    ).send({ level: 'info', title: '확인', links: [] });
    expect(JSON.parse(productionFetch.mock.calls[0][1].body).text).toBe('🟢 그린러브 · 확인');
  });

  it('같은 dedupeKey는 창 안에서 한 번만 보내고 창이 지나면 다시 보낸다', async () => {
    const fetchImpl = okFetch();
    let now = 1_000_000;
    const service = new OpsAlertService(config(configured), fetchImpl as never, () => now);
    await service.send({ level: 'warning', title: 'a', links: [], dedupeKey: 'k' });
    await service.send({ level: 'warning', title: 'a', links: [], dedupeKey: 'k' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    now += 31 * 60_000;
    await service.send({ level: 'warning', title: 'a', links: [], dedupeKey: 'k' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('전송 실패·오류 응답은 throw하지 않고 false를 돌려준다', async () => {
    const failing = new OpsAlertService(
      config(configured),
      jest.fn(async () => {
        throw new Error('network');
      }) as never,
      Date.now,
      async () => undefined,
    );
    await expect(failing.send({ level: 'info', title: 't', links: [] })).resolves.toBe(false);
    const rejected = new OpsAlertService(
      config(configured),
      jest.fn(async () => new Response('', { status: 401 })) as never,
    );
    await expect(rejected.send({ level: 'info', title: 't', links: [] })).resolves.toBe(false);
  });

  it('잠깐 실패하면 짧게 쉬고 다시 보내 한 번만 도착한다', async () => {
    const sleeps: number[] = [];
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(new Response('', { status: 502 }))
      .mockResolvedValue(new Response('{}', { status: 200 }));
    const service = new OpsAlertService(
      config(configured),
      fetchImpl as never,
      Date.now,
      async (ms) => void sleeps.push(ms),
    );
    await expect(service.send({ level: 'info', title: 't', links: [] })).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([...OPS_ALERT_RETRY_DELAYS_MS]);
  });

  it('설정 오류(4xx)는 다시 보내지 않는다', async () => {
    const fetchImpl = jest.fn(async () => new Response('', { status: 400 }));
    const service = new OpsAlertService(config(configured), fetchImpl as never);
    await expect(service.send({ level: 'info', title: 't', links: [] })).resolves.toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('끝내 실패한 알림은 보낸 것으로 치지 않아 같은 알림이 다음에 나간다', async () => {
    let up = false;
    const fetchImpl = jest.fn(async () => new Response('{}', { status: up ? 200 : 503 }));
    const service = new OpsAlertService(
      config(configured),
      fetchImpl as never,
      () => 1_000_000,
      async () => undefined,
    );
    const alert = { level: 'warning', title: 'a', links: [], dedupeKey: 'k' } as const;
    await expect(service.send(alert)).resolves.toBe(false);
    up = true;
    await expect(service.send(alert)).resolves.toBe(true);
    await expect(service.send(alert)).resolves.toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('같은 dedupeKey를 보내는 중이면 겹쳐 보내지 않는다', async () => {
    const fetchImpl = okFetch();
    const service = new OpsAlertService(config(configured), fetchImpl as never);
    const alert = { level: 'warning', title: 'a', links: [], dedupeKey: 'k' } as const;
    await Promise.all([service.send(alert), service.send(alert)]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('운영 알림의 처리할 화면 링크', () => {
  const sellerOrigins = {
    CORS_ORIGIN: 'https://shop.example.test, https://seller.example.test',
  };

  async function sentText(
    values: Record<string, string>,
    input: Partial<Parameters<OpsAlertService['send']>[0]> = {},
  ) {
    const fetchImpl = okFetch();
    await new OpsAlertService(config({ ...configured, ...values }), fetchImpl as never).send({
      level: 'info',
      title: '새 주문',
      lines: ['· 호접란 × 1'],
      links: [orderAlertLink('order-1')],
      ...input,
    });
    return JSON.parse(fetchImpl.mock.calls[0][1].body).text as string;
  }

  it('판매자 앱 주소를 붙여 끝에 싣는다', async () => {
    await expect(sentText(sellerOrigins)).resolves.toBe(
      '🟢 그린러브 · 새 주문\n· 호접란 × 1\n주문 보기: https://seller.example.test/orders/order-1',
    );
    await expect(
      sentText(sellerOrigins, { links: [OPS_ALERT_LINKS.operations, OPS_ALERT_LINKS.orders] }),
    ).resolves.toMatch(
      /\n운영 확인: https:\/\/seller\.example\.test\/operations\n주문 목록: https:\/\/seller\.example\.test\/orders$/,
    );
  });

  it('판매자 앱 주소 설정이 없으면 링크 없이 지금처럼 보낸다', async () => {
    await expect(sentText({ CORS_ORIGIN: '' })).resolves.toBe(
      '🟢 그린러브 · 새 주문\n· 호접란 × 1',
    );
    await expect(sentText({ CORS_ORIGIN: 'https://shop.example.test' })).resolves.not.toContain(
      'http',
    );
  });

  it('본문이 길어 잘려도 링크는 남는다', async () => {
    const text = await sentText(sellerOrigins, { lines: ['가'.repeat(5_000)] });
    expect(text).toHaveLength(3_500);
    expect(text.endsWith('\n주문 보기: https://seller.example.test/orders/order-1')).toBe(true);
  });

  it('주문 ID가 없으면 목록으로 잇고, 있으면 주소에 맞게 바꿔 쓴다', () => {
    expect(orderAlertLink('')).toBe(OPS_ALERT_LINKS.orders);
    expect(orderAlertLink(undefined, OPS_ALERT_LINKS.operations)).toBe(OPS_ALERT_LINKS.operations);
    expect(orderAlertLink('a/b?c').path).toBe('/orders/a%2Fb%3Fc');
  });

  it('링크가 여는 화면이 판매자 앱에 실제로 있다', () => {
    const { existsSync } = require('node:fs') as typeof import('node:fs');
    const { join } = require('node:path') as typeof import('node:path');
    const app = join(__dirname, '../../../seller/src/app');
    const paths = [...Object.values(OPS_ALERT_LINKS).map((link) => link.path), '/orders/[id]', '/sale-rounds/[id]'];
    for (const path of paths) {
      expect({ path, exists: existsSync(join(app, path, 'page.tsx')) }).toEqual({
        path,
        exists: true,
      });
    }
  });
});

describe('운영 기록이 열릴 때 알림', () => {
  function setup() {
    const memory = createInMemoryFirestore();
    const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    const writer = new OperationIssueWriterService(memory.firestore as never, alerts as never);
    return { memory, alerts, writer };
  }
  const issue = {
    storeId: 'store-1',
    orderId: 'order-1',
    type: 'PAYMENT_LOOKUP_FAILED',
    severity: 'critical',
    title: '결제 조회 최종 실패',
    message: '결제 상태를 확인하지 못해 운영 확인이 필요합니다.',
    idempotencyKey: 'payment-lookup-failed:order-1',
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('새 기록은 알리고, 열린 기록에 합쳐질 때는 다시 알리지 않는다', async () => {
    const { writer, alerts } = setup();
    await writer.createOrMergeIssue(issue);
    await flush();
    expect(alerts.send).toHaveBeenCalledTimes(1);
    expect(alerts.send.mock.calls[0][0]).toMatchObject({
      level: 'critical',
      title: '운영 확인: 결제 조회 최종 실패',
    });
    await writer.createOrMergeIssue(issue);
    await flush();
    expect(alerts.send).toHaveBeenCalledTimes(1);
  });

  it('함께 쓸 알림 키를 주면 주문이 달라도 같은 키로 알린다', async () => {
    const { writer, alerts } = setup();
    for (const orderId of ['order-1', 'order-2']) {
      await writer.createOrMergeIssue(
        { ...issue, orderId, idempotencyKey: `payment-lookup-failed:${orderId}` },
        undefined,
        { alertDedupeKey: 'PAYMENT_LOOKUP_FAILED' },
      );
    }
    await flush();
    expect(alerts.send.mock.calls.map(([alert]) => alert.dedupeKey)).toEqual([
      'PAYMENT_LOOKUP_FAILED',
      'PAYMENT_LOOKUP_FAILED',
    ]);
  });

  it('해결된 기록이 다시 열리면 알린다', async () => {
    const { writer, alerts, memory } = setup();
    const created = await writer.createOrMergeIssue(issue);
    await flush();
    memory.records.set(`operationIssues/${created.id}`, { ...created, status: 'RESOLVED' });
    await writer.createOrMergeIssue(issue);
    await flush();
    expect(alerts.send).toHaveBeenCalledTimes(2);
  });

  it('호출자 트랜잭션에서 준비한 기록은 커밋 뒤 alertIfOpened로 한 번 알린다', async () => {
    const { writer, alerts, memory } = setup();
    const save = () =>
      memory.firestore.runTransaction(async (tx: any) => {
        const staged = await writer.stageIssue({ ...issue, idempotencyKey: 'staged-1' }, tx);
        staged.write();
        return staged;
      });

    const first = await save();
    expect(alerts.send).not.toHaveBeenCalled();
    writer.alertIfOpened(first);
    writer.alertIfOpened(await save());
    writer.alertIfOpened(null);
    await flush();

    expect(alerts.send).toHaveBeenCalledTimes(1);
    expect(memory.records.get(`operationIssues/${first.issue.id}`)).toMatchObject({
      status: 'OPEN',
      title: issue.title,
    });
  });

  it('info 기록과 호출자 트랜잭션 안의 기록은 알리지 않는다', async () => {
    const { writer, alerts, memory } = setup();
    await writer.createOrMergeIssue({ ...issue, severity: 'info', idempotencyKey: 'info-1' });
    await memory.firestore.runTransaction((tx: any) =>
      writer.createOrMergeIssue({ ...issue, idempotencyKey: 'tx-1' }, tx),
    );
    await flush();
    expect(alerts.send).not.toHaveBeenCalled();
  });

  it('주문이 없는 기록은 운영 확인 목록으로 잇는다', async () => {
    const { writer, alerts } = setup();
    await writer.createOrMergeIssue({ ...issue, orderId: '', idempotencyKey: 'no-order-1' });
    await flush();
    expect(alerts.send.mock.calls[0][0].links).toEqual([OPS_ALERT_LINKS.operations]);
  });

  it('알림에는 제목·메시지·유형·주문 링크만 싣고 결제 식별자와 스냅샷의 고객 정보는 싣지 않는다', async () => {
    const { writer, alerts } = setup();
    await writer.createOrMergeIssue({
      ...issue,
      paymentId: 'payment-secret-1',
      idempotencyKey: 'pii-1',
      latestSnapshot: {
        orderStatus: 'CANCELLED',
        buyerName: '홍길동',
        buyerPhone: '010-1234-5678',
        address: '경기도 이천시 백사면 1',
      },
    });
    await flush();
    // 주문 ID는 주문 상세 링크에만 있다.
    const { links, ...body } = alerts.send.mock.calls[0][0];
    expect(links).toEqual([{ label: '주문 보기', path: '/orders/order-1' }]);
    expect(JSON.stringify(body)).not.toContain('order-1');
    const sent = JSON.stringify(alerts.send.mock.calls[0][0]);
    for (const leaked of ['payment-secret-1', '홍길동', '010-1234-5678', '이천시', 'store-1']) {
      expect(sent).not.toContain(leaked);
    }
  });

  it('운영 기록을 만드는 모든 호출의 title·message는 고정 문자열이다', () => {
    // 알림 본문은 기록의 title·message를 그대로 보낸다. 값에 고객 정보가 끼지 않도록
    // 호출부의 두 필드가 문자열 리터럴인지 소스에서 확인한다.
    const { readdirSync, readFileSync, statSync } = require('node:fs') as typeof import('node:fs');
    const { join } = require('node:path') as typeof import('node:path');
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.ts') && !path.endsWith('.spec.ts')) files.push(path);
      }
    };
    walk(root);
    let calls = 0;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/(?:createOrMergeIssue|stageIssue)\(\s*\{([\s\S]*?)\n\s*\}/g)) {
        calls += 1;
        const body = match[1];
        for (const field of ['title', 'message']) {
          // 필드 값은 다음 `키:` 줄 전까지다(여러 줄 조건식 포함).
          const value =
            body.match(new RegExp(`\\b${field}:([\\s\\S]*?)(?=\\n\\s*\\w+:|$)`))?.[1] ?? '';
          const withoutLiterals = value.replace(/'[^'\\]*'/g, 'L');
          // 문자열 리터럴이거나 "조건 ? 리터럴 : 리터럴"만 허용한다. 템플릿·연결·변수 값은 거부한다.
          expect({ file, field, value: withoutLiterals.trim() }).toEqual({
            file,
            field,
            value: expect.stringMatching(/^(?:[\w.!]+\s*\?\s*L\s*:\s*)?L,?$/),
          });
        }
      }
    }
    expect(calls).toBeGreaterThanOrEqual(8);
  });

  it('알림 서비스가 없어도 기록은 그대로 저장된다', async () => {
    const memory = createInMemoryFirestore();
    const writer = new OperationIssueWriterService(memory.firestore as never);
    await expect(writer.createOrMergeIssue(issue)).resolves.toMatchObject({ status: 'OPEN' });
  });
});

describe('아침 운영 요약', () => {
  it('열린 운영 기록·오래된 결제 대기·배송 보류·지급 대기 정산을 센다', async () => {
    const now = Date.parse('2026-11-02T00:00:00.000Z');
    const memory = createInMemoryFirestore({
      'operationIssues/a': { status: 'OPEN', severity: 'critical' },
      'operationIssues/b': { status: 'OPEN', severity: 'warning' },
      'operationIssues/c': { status: 'RESOLVED', severity: 'critical' },
      'orders/p1': { status: 'PENDING', createdAt: new Date(now - 30 * 60_000) },
      'orders/p2': { status: 'PENDING', createdAt: new Date(now - 5 * 60_000) },
      'orders/h1': { status: 'DELIVERY_HELD' },
      'settlements/s1': { status: 'confirmed', netAmount: 28500 },
      'settlements/s2': { status: 'confirmed', netAmount: 23750 },
      'settlements/s3': { status: 'pending', netAmount: 1000 },
    });
    const service = new OpsDigestService(memory.firestore as never, { enabled: true } as never);
    const digest = await service.collect(now);
    expect(digest).toEqual({
      openIssues: { critical: 1, warning: 1, info: 0 },
      stalePendingOrders: 1,
      heldOrders: 1,
      redeliveryPaymentOrders: 0,
      redeliveryPaidOrders: 0,
      confirmedSettlements: { count: 2, netAmount: 52250 },
      heldSettlements: { count: 0, netAmount: 0 },
    });
    const formatted = OpsDigestService.format(digest);
    expect(formatted.level).toBe('critical');
    expect(formatted.lines[0]).toBe('운영 확인 필요 2건 (긴급 1 · 주의 1)');
    expect(formatted.lines[3]).toBe('지급 대기 정산 2건 · 52,250원');
    expect(formatted.lines).toHaveLength(4);
    expect(formatted.links.map((link) => link.path)).toEqual([
      '/operations',
      '/orders',
      '/admin/settlements',
    ]);
  });

  it('결제사 취소·분쟁이 열려 있는 지급 대기 정산은 지급 보류로 따로 센다', async () => {
    const reversal = { type: 'PROVIDER_REVERSAL_DETECTED', severity: 'critical' };
    const memory = createInMemoryFirestore({
      'operationIssues/open': { ...reversal, status: 'OPEN', orderId: 's1' },
      // 해결된 기록, 다른 유형, 확정 전 정산은 지급 보류가 아니다.
      'operationIssues/closed': { ...reversal, status: 'RESOLVED', orderId: 's2' },
      'operationIssues/other': {
        type: 'CUSTOMER_NOTICE_FAILED',
        severity: 'warning',
        status: 'OPEN',
        orderId: 's2',
      },
      'operationIssues/pending': { ...reversal, status: 'OPEN', orderId: 's3' },
      'settlements/s1': { orderId: 's1', status: 'confirmed', netAmount: 36900 },
      'settlements/s2': { orderId: 's2', status: 'confirmed', netAmount: 23750 },
      'settlements/s3': { orderId: 's3', status: 'pending', netAmount: 1000 },
    });
    const service = new OpsDigestService(memory.firestore as never, { enabled: true } as never);
    const digest = await service.collect();
    expect(digest).toMatchObject({
      confirmedSettlements: { count: 1, netAmount: 23750 },
      heldSettlements: { count: 1, netAmount: 36900 },
    });
    expect(OpsDigestService.format(digest).lines.slice(3)).toEqual([
      '지급 대기 정산 1건 · 23,750원',
      '지급 보류 1건 · 36,900원',
    ]);
  });

  it('배송 보류 가운데 재배송비 결제를 기다리는 주문과 결제돼 재배송할 주문을 나눠 센다', async () => {
    const heldAt = '2027-01-26T00:00:00.000Z';
    const hold = { heldAt, customerResponsible: true, redeliveryFee: 5000, resolvedAt: null };
    const owner = { storeId: 'store-1', userId: 'user-1' };
    const linked = (id: string, status: string) => ({
      [`orders/${id}`]: {
        ...owner,
        status: 'PREPARING',
        deliveryHold: hold,
        redeliveryChargeId: `charge-${id}`,
        redeliveryChargeHoldAt: heldAt,
      },
      [`orderCharges/charge-${id}`]: {
        ...owner,
        id: `charge-${id}`,
        orderId: id,
        type: 'REDELIVERY_FEE',
        customerResponsible: true,
        holdAt: heldAt,
        amount: 5000,
        portonePaymentId: `order-charge-charge-${id}`,
        status,
      },
    });
    const memory = createInMemoryFirestore({
      'orders/waiting': { status: 'PREPARING', deliveryHold: hold },
      ...linked('opened', 'PENDING'),
      ...linked('paid', 'PAID'),
      'orders/resolved': {
        status: 'PREPARING',
        deliveryHold: { ...hold, resolvedAt: '2027-01-26T01:00:00.000Z' },
      },
      'orders/free': { status: 'PREPARING', deliveryHold: { ...hold, redeliveryFee: 0 } },
      'orders/first': { status: 'PREPARING' },
      'orders/held': { status: 'DELIVERY_HELD', deliveryHold: hold },
      'orders/weather': { status: 'DELIVERY_HELD', deliveryHold: { heldAt, resolvedAt: null } },
    });
    const service = new OpsDigestService(memory.firestore as never, { enabled: true } as never);
    const digest = await service.collect();
    expect(digest).toMatchObject({
      heldOrders: 5,
      redeliveryPaymentOrders: 3,
      redeliveryPaidOrders: 1,
    });
    expect(OpsDigestService.format(digest).lines.slice(2, 4)).toEqual([
      '배송 보류 주문 5건 (재배송비 결제 대기 3건 포함)',
      '재배송비 결제됨 · 재배송 필요 1건',
    ]);
  });

  it('이상이 없으면 info 수준으로 보내고 홈을 잇는다', () => {
    const formatted = OpsDigestService.format({
      openIssues: { critical: 0, warning: 0, info: 0 },
      stalePendingOrders: 0,
      heldOrders: 0,
      redeliveryPaymentOrders: 0,
      redeliveryPaidOrders: 0,
      confirmedSettlements: { count: 0, netAmount: 0 },
      heldSettlements: { count: 0, netAmount: 0 },
    });
    expect(formatted.level).toBe('info');
    expect(formatted.links).toEqual([OPS_ALERT_LINKS.home]);
  });

  it('알림이 꺼져 있으면 조회하지 않는다', async () => {
    const firestore = { collection: jest.fn() };
    const service = new OpsDigestService(firestore as never, { enabled: false } as never);
    await service.sendDailyDigest();
    expect(firestore.collection).not.toHaveBeenCalled();
  });
});

describe('알리고 계정 수준 실패 알림', () => {
  // NotificationsService의 다른 의존성은 이 경로에서 쓰지 않는다.
  function makeService(alerts: unknown) {
    const { NotificationsService } = require('../notifications/notifications.service');
    return new NotificationsService({}, {}, {}, {}, alerts);
  }

  it.each([
    ['INSUFFICIENT_BALANCE', '알리고 잔액 부족'],
    ['UNAUTHORIZED_IP', '알리고 허용 IP 아님'],
    ['AUTH_FAILED', '알리고 인증 실패'],
    ['SENDER_NOT_REGISTERED', '발신번호 미등록'],
  ])('%s는 critical로 1시간에 한 번 알린다', async (reason, title) => {
    const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    await makeService(alerts).alertAccountLevelFailure(reason);
    expect(alerts.send).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'critical',
        title: `알림톡 발송 막힘: ${title}`,
        links: [OPS_ALERT_LINKS.operations],
        dedupeKey: `aligo-account:${reason}`,
        dedupeWindowMs: 60 * 60_000,
      }),
    );
  });

  it('주문·번호 단위 실패나 사유 없음은 알리지 않는다', async () => {
    const alerts = { enabled: true, send: jest.fn() };
    const service = makeService(alerts);
    await service.alertAccountLevelFailure('INVALID_RECIPIENT');
    await service.alertAccountLevelFailure(null);
    expect(alerts.send).not.toHaveBeenCalled();
  });
});
