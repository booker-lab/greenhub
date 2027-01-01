import { type ProductPhotoKind } from './benchmark.types.js';
import { type ColorOption, type StemType } from './product.types.js';
import { type VarietyCareGuide, type VarietyOccasion } from './variety.types.js';
export declare const DETAIL_PACKAGE_FORMAT = "greenlove.detail-package";
export declare const DETAIL_PACKAGE_VERSION = 1;
export declare const DETAIL_PACKAGE_MAX_BYTES: number;
export declare const DETAIL_PACKAGE_PHOTO_MAX = 5;
export declare const DETAIL_PACKAGE_PHOTO_MAX_BYTES: number;
export declare const DETAIL_PACKAGE_PHOTO_MAX_EDGE = 2048;
/** 서버 한도는 없다. 화면에서 줄이 넘치지 않는 길이다. */
export declare const DETAIL_PACKAGE_NAME_MAX_LENGTH = 30;
export declare const DETAIL_PACKAGE_COLOR_MAX = 3;
export declare const DETAIL_PACKAGE_STEM_TYPES: readonly ["외대", "쌍대", "가지", "3대"];
/** 크기 칸마다 넣을 수 있는 가장 큰 값(정수, 1부터). 서버 `ProductSizeDto`와 같다. */
export declare const DETAIL_PACKAGE_SIZE_MAX: {
    readonly heightCm: 500;
    readonly potDiameterCm: 200;
    readonly bloomCount: 500;
};
export interface DetailPackageSize {
    heightCm?: number;
    potDiameterCm?: number;
    bloomCount?: number;
}
export interface DetailPackageProduct {
    name?: string;
    colors?: ColorOption[];
    stemType?: StemType;
    size?: DetailPackageSize;
    pickCriteria?: string[];
}
export interface DetailPackageVariety {
    name?: string;
    intro?: string;
    careGuide?: VarietyCareGuide;
    occasions?: VarietyOccasion[];
}
export interface DetailPackagePhoto {
    kind: ProductPhotoKind;
    /** 사진 파일에 실제로 적힌 크기(px) */
    width: number;
    height: number;
    /** JPEG 파일 내용 */
    base64: string;
}
export interface DetailPackage {
    /** 파일을 만든 때(ISO 8601, 시간대 포함) */
    createdAt: string;
    product: DetailPackageProduct;
    variety: DetailPackageVariety;
    roundNote?: string;
    photos: DetailPackagePhoto[];
    /** 약속에 없어 넣지 않은 칸의 이름(예: `product.price`) */
    unknownFields: string[];
}
/** 어느 칸이 왜 틀렸는지. 사람에게 보일 말은 `describeDetailPackageProblem`이 만든다. */
export type DetailPackageProblem = {
    reason: 'file-too-large' | 'not-json' | 'not-package' | 'unsupported-version';
} | {
    reason: 'missing' | 'wrong-type' | 'blank';
    field: string;
} | {
    reason: 'too-long';
    field: string;
    max: number;
    actual: number;
} | {
    reason: 'wrong-count';
    field: string;
    max: number;
    actual: number;
} | {
    reason: 'not-allowed' | 'duplicate';
    field: string;
    value: string;
} | {
    reason: 'out-of-range';
    field: string;
    max: number;
} | {
    reason: 'photo-not-jpeg' | 'photo-too-large' | 'photo-too-long-edge' | 'photo-size-mismatch';
    field: string;
} | {
    reason: 'whole-not-first';
    field: string;
};
export type DetailPackageResult = {
    ok: true;
    value: DetailPackage;
} | {
    ok: false;
    problem: DetailPackageProblem;
};
/**
 * 꾸러미 파일의 글자를 읽고 약속의 규칙을 모두 검사한다. 틀린 곳이 여럿이면 처음 만난 하나를 알린다.
 * 글은 앞뒤 공백을 걷고, 색과 고르는 기준의 겹친 값은 하나로 합친다.
 * 없는 칸은 결과에도 없다. 약속에 없는 칸은 파일을 물리치지 않고 `unknownFields`로 알린다.
 */
export declare function readDetailPackage(text: string): DetailPackageResult;
/** 틀린 이유를 사람에게 보일 한 문장으로 바꾼다. */
export declare function describeDetailPackageProblem(problem: DetailPackageProblem): string;
//# sourceMappingURL=detail-package.d.ts.map