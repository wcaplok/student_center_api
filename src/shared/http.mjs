
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new ApiError(status, message); };
export async function readBody(req, limit = 64 * 1024) {
  if (Object.hasOwn(req, 'parsedBody')) return req.parsedBody;
  if (Number(req.headers?.['content-length']) > limit) fail(413, 'Request body is too large');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'Request body is too large');
    chunks.push(chunk);
  }
  try {
    const body = Buffer.concat(chunks).toString('utf8');
    const data = JSON.parse(body || '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Expected a JSON object');
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(400, 'Invalid JSON');
  }
}

export const apiResult = (data, message = 'OK') => ({ data, message });
