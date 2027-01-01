// 휴대폰 미리보기(start.mjs --phone)의 사진 저장소 흉내 — 앱의 사진 올리기(Firebase Storage)에 답하는 작은 HTTP 서버.
// 휴대폰 브라우저의 요청은 자동 촬영(storage-stub.mjs)처럼 가로챌 수 없어, 휴대폰이 닿는 Tailscale 주소에만 연다.
// 올린 JPEG를 그대로 돌려주어 화면에 보인다. 메모리에만 두고 디스크에 남기지 않으며, 끄면 사라진다.
// Firebase Storage 에뮬레이터는 메모리를 많이 써서 쓰지 않는다.
import http from 'node:http';
import { objectName, storageMetadata } from './storage-stub.mjs';

const MB = 1024 * 1024;
/** 한 장의 상한. 앱은 긴 변을 줄인 JPEG만 올려 실제로는 몇 MB를 넘지 않는다. */
const MAX_UPLOAD_BYTES = 20 * MB;
/** 들고 있는 사진 전체의 상한. 넘으면 오래된 것부터 버린다. */
const MAX_TOTAL_BYTES = 100 * MB;
const METHODS = 'GET, POST, OPTIONS';

/** uploadBytes가 보내는 multipart/related 본문에서 둘째 조각(파일)만 꺼낸다. 모양이 다르면 null. */
export function multipartFile(contentType, body) {
  const boundary = /^multipart\/related;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(
    contentType ?? '',
  );
  if (!boundary) return null;
  const mark = Buffer.from(`\r\n--${boundary[1] ?? boundary[2]}`);
  const second = body.indexOf(mark);
  const head = second < 0 ? -1 : body.indexOf('\r\n\r\n', second + mark.length);
  const end = body.lastIndexOf(Buffer.concat([mark, Buffer.from('--')]));
  return head < 0 || end < head + 4 ? null : body.subarray(head + 4, end);
}

const isJpeg = (file) => file?.[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff;

/** 본문을 읽는다. 상한을 넘으면 더 쌓지 않고 null. */
async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** host의 port에 연다. 열린 뒤 { close }를 돌려준다. 사진을 올리는 화면(allowedOrigin)만 요청할 수 있다. */
export async function startPhoneStorage({
  host,
  port,
  allowedOrigin,
  maxUploadBytes = MAX_UPLOAD_BYTES,
  maxTotalBytes = MAX_TOTAL_BYTES,
}) {
  /** 객체 이름 → JPEG. 넣은 순서가 오래된 순서다. */
  const files = new Map();
  let total = 0;

  const remove = (name) => {
    total -= files.get(name)?.length ?? 0;
    files.delete(name);
  };
  const keep = (name, file) => {
    remove(name);
    files.set(name, file);
    total += file.length;
    for (const oldest of files.keys()) {
      if (total <= maxTotalBytes) break;
      remove(oldest);
    }
  };

  async function handle(req, res) {
    const cors = { 'Access-Control-Allow-Origin': allowedOrigin, Vary: 'Origin' };
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...cors, ...headers });
      res.end(JSON.stringify(body));
    };
    const refuse = (status, message, headers) => json(status, { error: { code: status, message } }, headers);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors,
        'Access-Control-Allow-Methods': METHODS,
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }
    const url = new URL(req.url, `http://${host}:${port}`);
    const bucket = /^\/v0\/b\/([^/]+)\/o(?:\/|$)/.exec(url.pathname)?.[1];
    if (!bucket) return refuse(404, '없는 주소');

    if (req.method === 'POST') {
      const body = await readBody(req, maxUploadBytes);
      // 남은 본문은 받지 않고 연결을 닫는다.
      if (!body) return refuse(413, '사진이 너무 커요', { Connection: 'close' });
      const name = url.searchParams.get('name');
      const file = multipartFile(req.headers['content-type'], body);
      if (!name || !isJpeg(file)) return refuse(400, 'JPEG 사진만 받아요');
      keep(name, file);
      return json(200, storageMetadata(name, bucket));
    }
    if (req.method === 'GET') {
      const name = objectName(url);
      const file = files.get(name);
      if (!file) return refuse(404, '없는 사진');
      if (url.searchParams.get('alt') !== 'media') return json(200, storageMetadata(name, bucket));
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': file.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...cors,
      });
      return res.end(file);
    }
    return refuse(405, '받지 않는 요청', { Allow: METHODS, Connection: 'close' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      // 깨진 주소이거나 올리다 끊긴 요청이다.
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return {
    close() {
      server.close();
      server.closeAllConnections();
      files.clear();
    },
  };
}
