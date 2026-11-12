
export const effectiveTime = date => Date.parse(date + 'T00:00:00+07:00');
export function centerDate(time = Date.now()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(time));
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}
export function enrollmentHoldsSeat(enrollment, time = Date.now()) {
  const at = typeof time === 'number' ? time : Date.parse(time);
  return !!enrollment?.active && Number.isFinite(at) && (!enrollment.joinedAt || Date.parse(enrollment.joinedAt) <= at) &&
    !(enrollment.lifecycle ?? []).some(change => change.type === 'withdraw' && effectiveTime(change.effectiveDate) <= at);
}
export function enrollmentActiveOn(enrollment, time = Date.now()) {
  const at = typeof time === 'number' ? time : Date.parse(time);
  return enrollmentHoldsSeat(enrollment, at) &&
    !(enrollment.lifecycle ?? []).some(change => change.type === 'pause' &&
      effectiveTime(change.effectiveDate) <= at && at < effectiveTime(change.resumeDate));
}
export function enrollmentStatus(enrollment, time = Date.now()) {
  if (!enrollment.active) return 'archived';
  if (!enrollmentHoldsSeat(enrollment, time)) return 'withdrawn';
  return enrollmentActiveOn(enrollment, time) ? 'active' : 'paused';
}
