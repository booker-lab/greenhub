import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { DeliveryPhotosService } from './delivery-photos.service';

/**
 * 회차 직배송 사진 업로드(`POST /stores/:storeId/orders/:orderId/delivery-photos`)의 담당 기사 확인을
 * multipart 파싱 전에 한다.
 *
 * Nest는 가드를 인터셉터보다 먼저 실행하므로, 이 가드가 거절하면 FileInterceptor(multer)가 사진
 * 바이트(최대 5MB)를 메모리에 받지 않는다. 상태·보류·재시도 판정과 최종 판정은 서비스가 다시 한다
 * (후기 사진의 ReviewPhotoOwnerGuard와 같은 구조).
 */
@Injectable()
export class DeliveryPhotoUploaderGuard implements CanActivate {
  constructor(private readonly deliveryPhotos: DeliveryPhotosService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<{ user?: JwtPayload; params?: Record<string, string | undefined> }>();
    const requesterId = req.user?.sub;
    if (typeof requesterId !== 'string' || !requesterId) throw new ForbiddenException();
    await this.deliveryPhotos.assertCanUpload({
      storeId: req.params?.['storeId'] ?? '',
      orderId: req.params?.['orderId'] ?? '',
      requesterId,
    });
    return true;
  }
}
