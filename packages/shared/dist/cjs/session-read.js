"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifySessionResponse = classifySessionResponse;
exports.readSession = readSession;
/**
 * 화면의 세션 조회(GET /api/auth/session) 결과 판정. 소비자·판매자 앱 공용 (DOM·next-auth 없음).
 *
 * next-auth의 getSession()은 세션이 없는 것과 조회 실패를 모두 null로 돌려줘 둘을 가릴 수 없다.
 */
const session_keepalive_js_1 = require("./session-keepalive.js");
/** 세션 조회 응답을 가른다. 본문이 null이거나 빈 객체일 때만 세션 없음이다. 본문은 복사해 읽는다. */
async function classifySessionResponse(response) {
    if (!response.ok)
        return { kind: 'failed' };
    try {
        const body = await response.clone().json();
        if (body === null)
            return { kind: 'empty' };
        if (typeof body !== 'object' || Array.isArray(body))
            return { kind: 'failed' };
        if ('user' in body && body.user)
            return { kind: 'session', session: body };
        return Object.keys(body).length === 0 ? { kind: 'empty' } : { kind: 'failed' };
    }
    catch {
        return { kind: 'failed' };
    }
}
/** 세션을 조회해 결과를 가른다. 던지지 않는다. */
async function readSession(fetchImpl, { sessionUrl = '/api/auth/session', timeoutMs = session_keepalive_js_1.SESSION_PROBE_TIMEOUT_MS, } = {}) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    try {
        return await classifySessionResponse(await fetchImpl(sessionUrl, { signal: timeout.signal }));
    }
    catch {
        return { kind: 'failed' };
    }
    finally {
        clearTimeout(timer);
    }
}
