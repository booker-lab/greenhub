import type { ConfigService } from '@nestjs/config';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { AligoClient } from './aligo.client';
import { NotificationsService } from './notifications.service';

// 실제 undici와 로컬 중계 서버로 "알리고에 닿기 전에 끊긴 것이 확실한" 실패와 "닿았는지 모르는" 실패를 가른다.
// 외부로 나가는 요청은 없다(중계 서버가 모두 127.0.0.1이고 CONNECT를 이어 주지 않는다).
const variables = { orderId: 'order-1', reason: '연락 불가' };

function makeClient(proxy: string) {
  const values: Record<string, string> = {
    ALIGO_API_KEY: 'k',
    ALIGO_USER_ID: 'u',
    ALIGO_SENDER_KEY: 's',
    ALIGO_SENDER_PHONE: '0212345678',
    ALIGO_TEMPLATE_CODES_JSON: JSON.stringify({ ORDER_DELIVERY_HELD: 'X' }),
    ALIGO_OUTBOUND_PROXY_URL: proxy,
  };
  return new AligoClient({
    get: (key: string, fallback: string) => values[key] ?? fallback,
  } as unknown as ConfigService);
}

async function proxyServer(reply: (socket: import('node:stream').Duplex) => void) {
  let connects = 0;
  const server = http.createServer();
  // CONNECT로 넘겨받은 소켓은 server.close가 닫아 주지 않으므로 직접 모아 닫는다.
  const sockets = new Set<import('node:stream').Duplex>();
  server.on('connect', (_request, socket) => {
    connects += 1;
    sockets.add(socket);
    socket.on('error', () => undefined);
    reply(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return {
    url: `http://user:secret-pass@127.0.0.1:${(server.address() as AddressInfo).port}`, // trufflehog:ignore
    connects: () => connects,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

async function closedPortUrl() {
  const server = await proxyServer(() => undefined);
  await server.close();
  return server.url;
}

function makeService(client: AligoClient) {
  const memory = createInMemoryFirestore({
    'users/user-1': { id: 'user-1', phone: '01011112222' },
    'orders/order-1': {
      id: 'order-1',
      storeId: 'store-1',
      userId: 'user-1',
      status: 'DELIVERY_HELD',
      deliveryPhone: '01012345678',
    },
  });
  const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const writer = new OperationIssueWriterService(memory.firestore as never, alerts as never);
  const service = new NotificationsService(
    memory.firestore as never,
    client,
    {} as never,
    writer,
    alerts as never,
  );
  const issues = () =>
    [...memory.records.entries()]
      .filter(([path]) => path.startsWith('operationIssues/'))
      .map(([, data]) => data);
  return { service, memory, alerts, issues };
}

describe('알리고에 연결하지 못했을 때', () => {
  it('중계 서버가 꺼져 있으면 닿지 않은 것이 확실하므로 다시 보내고, 문자까지 시도한 뒤 실패로 끝낸다', async () => {
    const result = await makeClient(await closedPortUrl()).sendAlimtalk(
      '01012345678',
      'ORDER_DELIVERY_HELD',
      variables,
    );
    expect(result).toMatchObject({
      outcome: 'REJECTED',
      needsVerify: false,
      alimtalkAttempts: 3,
      smsAttempts: 1,
      providerUnreachable: true,
    });
  });

  it.each([407, 429, 402])('중계 서버가 %i로 거절해도 같다', async (status) => {
    const proxy = await proxyServer((socket) =>
      socket.end(`HTTP/1.1 ${status} X\r\nContent-Length: 0\r\n\r\n`),
    );
    const result = await makeClient(proxy.url).sendAlimtalk(
      '01012345678',
      'ORDER_DELIVERY_HELD',
      variables,
    );
    expect(result).toMatchObject({
      outcome: 'REJECTED',
      alimtalkAttempts: 3,
      smsAttempts: 1,
      providerUnreachable: true,
    });
    expect(result.errorMessage).toContain(String(status));
    expect(JSON.stringify(result)).not.toContain('secret-pass');
    expect(proxy.connects()).toBe(4);
    await proxy.close();
  });

  it('연결한 뒤 끊기면 닿았는지 모르므로 다시 보내지 않는다', async () => {
    const proxy = await proxyServer((socket) => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      setTimeout(() => socket.destroy(), 20);
    });
    const result = await makeClient(proxy.url).sendAlimtalk(
      '01012345678',
      'ORDER_DELIVERY_HELD',
      variables,
    );
    expect(result).toMatchObject({ outcome: 'UNKNOWN', alimtalkAttempts: 1, smsAttempts: 0 });
    await proxy.close();
  });

  it('연결 실패로 끝나면 운영 기록을 열고 계정 전체 문제로 바로 알린다', async () => {
    const h = makeService(makeClient(await closedPortUrl()));
    await h.service.sendToUser('user-1', 'ORDER_DELIVERY_HELD', variables, 'order-1', 'key-1');
    expect(h.issues()).toHaveLength(1);
    expect(h.issues()[0]).toMatchObject({ type: 'CUSTOMER_NOTICE_FAILED', status: 'OPEN' });
    expect(h.alerts.send).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'critical',
        title: '알림톡 발송 막힘: 알리고 연결 실패',
        dedupeKey: 'aligo-account:PROVIDER_UNREACHABLE',
      }),
    );
  });
});

describe('보냈는지 알 수 없는 결과', () => {
  const unknown = {
    sendAlimtalk: jest.fn().mockResolvedValue({
      success: false,
      outcome: 'UNKNOWN',
      errorClass: 'UNKNOWN',
      channel: null,
      message: '본문',
      alimtalkAttempts: 1,
      smsAttempts: 0,
      providerReceipt: null,
      attemptId: 'attempt-1',
      needsVerify: true,
      errorMessage: '시간 초과',
    }),
  } as unknown as AligoClient;

  it('다시 보내지 않고 운영 기록과 텔레그램을 남긴다', async () => {
    const h = makeService(unknown);
    const send = () =>
      h.service.sendToUser('user-1', 'ORDER_DELIVERY_HELD', variables, 'order-1', 'key-1');
    await send();
    await new Promise((resolve) => setImmediate(resolve));

    expect(h.issues()).toHaveLength(1);
    expect(h.issues()[0]).toMatchObject({
      type: 'CUSTOMER_NOTICE_FAILED',
      status: 'OPEN',
      title: '고객 안내 확인 필요',
      latestSnapshot: { failureStage: 'delivery_unknown', templateCode: 'ORDER_DELIVERY_HELD' },
    });
    // 문자 재발송이 원래 알림을 찾을 수 있게 기록을 잇는다.
    const snapshot = h.issues()[0]['latestSnapshot'] as Record<string, unknown>;
    expect(h.memory.read(`notifications/${String(snapshot['notificationId'])}`)).toBeDefined();
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
    expect(h.alerts.send.mock.calls[0][0].title).toBe('운영 확인: 고객 안내 확인 필요');

    await send();
    expect(unknown.sendAlimtalk).toHaveBeenCalledTimes(1);
  });

  it('운영 기록을 남기지 못하면 텔레그램으로 바로 알린다', async () => {
    const h = makeService(unknown);
    jest
      .spyOn(OperationIssueWriterService.prototype, 'createOrMergeIssue')
      .mockRejectedValueOnce(new Error('14 UNAVAILABLE'));
    await h.service.sendToUser('user-1', 'ORDER_DELIVERY_HELD', variables, 'order-1', 'key-2');
    expect(h.alerts.send).toHaveBeenCalledWith(
      expect.objectContaining({ title: '고객 안내 확인 필요' }),
    );
  });

  it('주문이 없는 알림도 텔레그램으로 알린다', async () => {
    const h = makeService(unknown);
    await h.service.sendToUser('user-1', 'ORDER_DELIVERY_HELD', variables, undefined, 'key-3');
    expect(h.issues()).toHaveLength(0);
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
  });
});
