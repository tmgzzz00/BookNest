export function apiErrorMessage(response, context = '책장을 불러오지 못했어요.') {
  const explanations = {
    400:'서버가 요청을 처리하지 못했어요.',
    401:'로그인이 만료됐어요.',
    403:'접근 권한을 확인해 주세요.',
    404:'NAS 확장과 요청 경로를 확인해 주세요.',
    429:'요청이 많아요. 잠시 후 다시 시도해 주세요.',
    500:'NAS 동기화 처리 중 오류가 발생했어요.',
    502:'프록시가 Calibre-Web에 연결하지 못했어요.',
    503:'서버가 잠시 요청을 처리할 수 없어요.',
    504:'프록시의 서버 응답 대기 시간이 초과됐어요.'
  };
  const status = Number(response.status);
  if (status === 403 && response.body?.error === 'VIEWER_PERMISSION_REQUIRED') {
    return `${context} (HTTP 403)\nCalibre-Web 계정에 뷰어 권한이 없습니다. 자동 요청을 중단했어요.`;
  }
  const errorId = response.body?.errorId;
  const reference = typeof errorId === 'string' && /^[a-f0-9]{12}$/.test(errorId) ? ` · 오류 번호 ${errorId}` : '';
  return `${context} (HTTP ${status})\n${explanations[status] || '서버 응답을 확인해 주세요.'}${reference}`;
}
