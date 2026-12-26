/**
 * 겹치지 않는 ID(UUID v4). `crypto.randomUUID`는 https 화면과 2022년 뒤 브라우저에만 있다. 없으면 같은 모양을 같은 난수
 * 원천(`getRandomValues`)으로 만들어, 찍은 사진을 저장하지 못하는 일이 없게 한다.
 */
export function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
