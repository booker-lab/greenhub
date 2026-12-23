'use strict';
/**
 * dev:local 전용 사전 로드 — 서버를 이 컴퓨터(127.0.0.1)에만 연다.
 *
 * launcher.mjs가 API와 Next 개발 서버의 NODE_OPTIONS에 `--require`로 넣을 때만 실행된다.
 * API(`app.listen(port)`)와 `next dev`는 주소를 정하지 않아 모든 네트워크 주소로 열리므로,
 * 주소가 없거나 "모든 주소"(0.0.0.0, ::)인 listen만 127.0.0.1로 바꾼다.
 * 서비스 코드와 운영·스테이징·컨테이너 실행은 이 파일을 읽지 않아 접속 주소가 그대로다.
 */
const net = require('node:net');

const LOOPBACK = '127.0.0.1';
const isWildcard = (host) => !host || host === '0.0.0.0' || host === '::';
const isPort = (value) =>
  value == null || typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value));

function toLoopback(args) {
  const [first, ...rest] = args;
  if (typeof first === 'function') return [0, LOOPBACK, first];
  if (isPort(first)) {
    const hasHost = typeof rest[0] === 'string' || rest[0] == null;
    const host = hasHost ? rest.shift() : undefined;
    return [first ?? 0, isWildcard(host) ? LOOPBACK : host, ...rest];
  }
  // 포트로 여는 옵션 객체만 바꾼다. 파이프(path)·이미 열린 handle/fd는 그대로 둔다.
  if (typeof first === 'object' && first.port !== undefined && isWildcard(first.host)) {
    return [{ ...first, host: LOOPBACK }, ...rest];
  }
  return args;
}

const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function listen(...args) {
  return originalListen.apply(this, toLoopback(args));
};
