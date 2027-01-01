/** 만든 CSV 글을 파일로 내려받는다(브라우저에서만 부른다). */
export function downloadCsv(csv: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  // 클릭 처리 전에 임시 주소를 지우면 일부 브라우저에서 내려받기가 실패할 수 있어 조금 뒤에 정리한다.
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}
