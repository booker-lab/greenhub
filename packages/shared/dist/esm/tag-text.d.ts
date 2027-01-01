/**
 * 문구 택(화분에 다는 3D 출력 명찰)에 새길 글의 공통 규칙(2027-01-01 사용자 결정).
 * 택은 상품의 유료 옵션이고, 고른 화분마다 큰 줄과 작은 줄을 받는다. 손님 앱의 입력 안내와 API 검증이 같이 쓴다.
 */
/** 화분 하나의 택에 새길 글. 작은 줄이 없으면 빈 문자열이다. */
export interface TagText {
    main: string;
    sub: string;
}
/** 큰 줄 최대 글자 수. 글자 폭 75mm인 택에서 한글 10자가 약 15mm 크기로 들어간다. */
export declare const TAG_TEXT_MAIN_MAX_LENGTH = 10;
/** 작은 줄 최대 글자 수(띄어쓰기 포함). 한글 약 7mm 크기다. */
export declare const TAG_TEXT_SUB_MAX_LENGTH = 20;
export type TagLine = keyof TagText;
export declare const TAG_LINE_LABELS: Record<TagLine, string>;
export declare const TAG_LINE_MAX_LENGTHS: Record<TagLine, number>;
/**
 * 한 줄로 정리한 택 글. 보이지 않는 글자를 지우고, 나눠진 한글(NFD)을 합치고, 줄바꿈과 이어진 공백을 한 칸으로 만든다.
 * 글자 수와 받을 수 있는 글자는 이 결과로 센다.
 */
export declare function normalizeTagLine(value: string): string;
export type TagLineProblem = {
    kind: 'empty';
} | {
    kind: 'too_long';
    maxLength: number;
} | {
    kind: 'unsupported';
    characters: string[];
};
/** 택 한 줄에서 고칠 점. 없으면 null. 작은 줄은 비워도 된다. */
export declare function tagLineProblem(line: TagLine, value: string): TagLineProblem | null;
/** 손님에게 보일 말. 입력 칸과 API 오류가 같은 말을 쓴다. */
export declare function tagLineProblemMessage(line: TagLine, problem: TagLineProblem): string;
/** 문구를 받는 선택지가 옵션 묶음 두 개 이상에 있을 때의 안내. 판매자 화면과 API가 같은 말을 쓴다. */
export declare const TAG_TEXT_GROUP_CONFLICT_MESSAGE = "\uD0DD \uBB38\uAD6C\uB97C \uBC1B\uB294 \uC120\uD0DD\uC9C0\uB294 \uC635\uC158 \uBB36\uC74C \uD558\uB098\uC5D0\uB9CC \uB458 \uC218 \uC788\uC5B4\uC694.";
/**
 * 문구를 받는 선택지(asksTagText)가 옵션 묶음 두 개 이상에 있는지. 묶음마다 하나씩 고르므로 두 묶음에 두면
 * 택 값은 두 번 받고 문구는 한 벌만 받는다. 한 묶음 안에 여러 개는 괜찮다.
 */
export declare function hasTagTextGroupConflict(options: ReadonlyArray<{
    choices: ReadonlyArray<{
        asksTagText?: boolean;
    }>;
}>): boolean;
/** 저장된 값에서 택 글을 읽는다. 모양이 다르면 빈 배열이다. 순서가 화분 순서라 일부만 읽지 않는다. */
export declare function readTagTexts(value: unknown): TagText[];
//# sourceMappingURL=tag-text.d.ts.map