export type SessionRead<S> = {
    kind: 'session';
    session: S;
}
/** 서버가 정상으로 답했고 세션이 없다(손님·끝난 세션). */
 | {
    kind: 'empty';
}
/** 네트워크 오류·5xx·시간 초과·읽을 수 없는 응답. 로그인 여부를 모른다. */
 | {
    kind: 'failed';
};
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
/** 세션 조회 응답을 가른다. 본문이 null이거나 빈 객체일 때만 세션 없음이다. 본문은 복사해 읽는다. */
export declare function classifySessionResponse<S>(response: Response): Promise<SessionRead<S>>;
/** 세션을 조회해 결과를 가른다. 던지지 않는다. */
export declare function readSession<S>(fetchImpl: FetchLike, { sessionUrl, timeoutMs, }?: {
    sessionUrl?: string;
    timeoutMs?: number;
}): Promise<SessionRead<S>>;
export {};
//# sourceMappingURL=session-read.d.ts.map