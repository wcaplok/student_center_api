// Preserve the existing Number/clamp contract, including flooring, defaults and Infinity.
export function deliveryPagination(query) {
  return {current: Math.max(1, Math.floor(Number(query.get('current')) || 1)),
    pageSize: Math.min(100, Math.max(1, Math.floor(Number(query.get('pageSize')) || 20)))};
}
export function deliveryWindow(page) {
  const start = Math.floor((page.current - 1) * page.pageSize);
  const end = Math.floor(page.current * page.pageSize);
  if (!Number.isFinite(start) || !Number.isFinite(end) || BigInt(start) > 9223372036854775807n) return {offset: '0', limit: '0'};
  return {offset: BigInt(start).toString(), limit: BigInt(end - start).toString()};
}
