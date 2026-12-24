import {
  ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH,
  type AdminOrderSearchRequest,
} from '@greenhub/shared';
import { IsString, Matches, MaxLength } from 'class-validator';

/** POST /admin/orders/search 본문. 한 글자 검색은 맞는 주문이 너무 많아 받지 않는다. */
export class SearchAdminOrdersDto implements AdminOrderSearchRequest {
  @IsString()
  @MaxLength(ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH)
  @Matches(/\S.*\S/, { message: '검색어는 두 글자 이상이어야 합니다.' })
  query: string;
}
