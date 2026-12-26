import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DOCUMENT_ID_PATTERN } from '../document-id';

export const PATH_ID_NOT_FOUND_MESSAGE = '요청한 내용을 찾을 수 없어요.';

/** 문서 ID와 길이가 다른 경로 칸. 후기 ID는 `{orderId}_{productId}`라 문서 ID 두 개 길이까지 간다. */
const PATTERN_BY_PARAM: Readonly<Record<string, RegExp>> = {
  reviewId: /^(?!__.*__$)[A-Za-z0-9_-]{1,257}$/,
};
/** 문서 ID가 아닌 경로 칸. 형식은 그 경로의 파이프(CalendarDatePipe)가 확인한다. */
const NON_ID_PARAMS: ReadonlySet<string> = new Set(['date']);

/** 경로 칸의 값이 문서 ID로 쓸 수 있는 모양인지. */
export function isDocumentIdParam(param: string, value: unknown): boolean {
  return typeof value === 'string' && (PATTERN_BY_PARAM[param] ?? DOCUMENT_ID_PATTERN).test(value);
}

/**
 * 모든 경로의 ID 형식을 한곳에서 확인한다. 문서 ID가 될 수 없는 값이면 그런 문서가 없다는 뜻이므로 404로 답한다.
 * 서비스는 경로 ID를 그대로 Firestore 문서 경로에 넣는다. 파이프가 아니라 전역 가드인 까닭은 사진 업로드처럼
 * 컨트롤러 가드가 파이프보다 먼저 경로 ID를 읽는 경로가 있어서다.
 */
@Injectable()
export class PathIdGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const { params } = context.switchToHttp().getRequest<{ params?: Record<string, unknown> }>();
    for (const [param, value] of Object.entries(params ?? {})) {
      if (!NON_ID_PARAMS.has(param) && !isDocumentIdParam(param, value)) {
        throw new NotFoundException(PATH_ID_NOT_FOUND_MESSAGE);
      }
    }
    return true;
  }
}
