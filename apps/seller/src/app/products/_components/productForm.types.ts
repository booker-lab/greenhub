import { defaultMarketRefForm, type MarketRefForm } from '@/lib/market-price';
import type { PhotoByKind } from './photoKind';
import { defaultExtras, type ProductExtrasForm } from './productExtras';
import { defaultSelection, type SelectionForm } from './TouchSelector';

export const CATEGORIES = [
  { value: 'cut_flower', label: '절화' },
  { value: 'orchid', label: '난' },
  { value: 'foliage', label: '관엽' },
] as const;

export const DELIVERY_SIZES = [
  { value: 'small', label: '소형' },
  { value: 'medium', label: '중형' },
  { value: 'large', label: '대형' },
] as const;

export interface GroupConfigForm {
  minQuantity: string;
  targetQuantity: string;
  maxPerPerson: string;
  recruitDeadline: string;
  groupDeliveryDate: string;
  groupDeliveryMethod: 'direct' | 'parcel';
}

export interface ProductFormData {
  name: string;
  category: string;
  deliverySize: string;
  price: string;
  saleType: 'normal' | 'group';
  groupConfig: GroupConfigForm;
  images: string[];
  /** 사진 종류마다 images에 있는 주소 하나. 순서를 바꿔도 사진을 따라간다. */
  photoByKind: PhotoByKind;
  varietyId: string;
  selection: SelectionForm;
  /** 고르는 기준. 경매에서 이 기준에 맞는 꽃만 골라 보낸다는 약속이다. */
  pickCriteria: string[];
  /**
   * 팔도감 벤치마킹 비교용 추가 정보(기능 토글이 켜졌을 때만 화면에 보이고 제출된다).
   * 단, 상품정보제공고시(extras.notice)는 법정 표시라 토글과 상관없이 항상 보이고 제출된다.
   */
  extras: ProductExtrasForm;
  /** 따라 볼 경매 시세(판매자 전용, 기능 토글과 상관없이 항상 보이고 제출된다). */
  marketRef: MarketRefForm;
}

export interface ProductFormProps {
  mode: 'create' | 'edit';
  productId?: string;
  storeId: string;
  token: string;
  initialData?: Partial<ProductFormData>;
  /** 불러온 상품에 photoByKind가 저장돼 있었는지. 종류를 모두 지웠을 때 빈 객체를 보낼지 정한다. */
  hasStoredPhotoByKind?: boolean;
  onSuccess: () => void;
}

export function defaultForm(): ProductFormData {
  return {
    name: '',
    category: 'cut_flower',
    deliverySize: 'small',
    price: '',
    saleType: 'normal',
    groupConfig: {
      minQuantity: '10',
      targetQuantity: '50',
      maxPerPerson: '5',
      recruitDeadline: '',
      groupDeliveryDate: '',
      groupDeliveryMethod: 'direct',
    },
    images: [],
    photoByKind: {},
    varietyId: '',
    selection: defaultSelection(),
    pickCriteria: [],
    extras: defaultExtras('cut_flower'),
    marketRef: defaultMarketRefForm(),
  };
}
