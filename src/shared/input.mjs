import { fail } from './http.mjs';

export const text = (value, name, max = 200, optional = false) => {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${name} is required and must be at most ${max} characters`);
  return value.trim();
};
export const email = value => {
  const result = text(value, 'Email', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, 'Enter a valid email address');
  return result;
};
