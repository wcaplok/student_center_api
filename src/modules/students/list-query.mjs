export function studentListParameters(query) {
  const bounded = (key, fallback, maximum) => Math.min(maximum, Math.max(1, Math.floor(Number(query.get(key)) || fallback)));
  return { search: (query.get('search') || '').trim().toLowerCase(), status: query.get('status') || '', major: query.get('major') || '', current: bounded('current', 1, Number.MAX_SAFE_INTEGER), pageSize: bounded('pageSize', 10, 100) };
}
