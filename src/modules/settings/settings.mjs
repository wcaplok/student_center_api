import { apiResult, fail, readBody } from '../../shared/http.mjs';

export const tuitionModes = Object.freeze(['per_session', 'fixed_period']);
const salaryModes = ['hourly', 'per_session'];

export function systemSettings(state) {
  return { tuitionMode: 'per_session', salaryMode: 'hourly', ...state.systemSettings };
}

export async function handleSystemSettings({ db, user, req, method }) {
  if (method === 'GET' && ['admin', 'manager'].includes(user.role)) {
    const settings = systemSettings(db.state);
    return apiResult(user.role === 'admin' ? settings : { tuitionMode: settings.tuitionMode });
  }
  if (user.role !== 'admin') fail(403, 'Only administrators can change system settings');
  if (method !== 'PUT') fail(405, 'Method not allowed');

  const { tuitionMode, salaryMode } = await readBody(req);
  if (!tuitionModes.includes(tuitionMode) || !salaryModes.includes(salaryMode)) fail(400, 'Invalid calculation method');
  db.state.systemSettings = { tuitionMode, salaryMode };
  db.save();
  return apiResult(systemSettings(db.state));
}
