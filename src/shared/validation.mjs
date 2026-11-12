
export function textValue(value, label, limit, fail, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) fail(400, `Invalid ${label}`);
  return value.trim();
}
export function isoDate(value, label, fail) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail(400, `Invalid ${label}`);
  return new Date(value).toISOString();
}
