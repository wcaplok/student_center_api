import { fail } from '../../shared/http.mjs';
import { text, email } from '../../shared/input.mjs';

export function studentInput(data) {
  const studentCode = text(data.studentCode, 'Student ID', 30).toUpperCase();
  if (!/^[A-Z0-9_-]+$/.test(studentCode)) fail(400, 'Student ID can contain only letters, digits, underscores, and hyphens');
  const status = data.status;
  if (!['active', 'graduated', 'suspended'].includes(status)) fail(400, 'Invalid student status');
  const gender = data.gender || 'other';
  if (!['male', 'female', 'other'].includes(gender)) fail(400, 'Invalid gender');
  const enrollmentYear = Number(data.enrollmentYear);
  if (!Number.isInteger(enrollmentYear) || enrollmentYear < 1950 || enrollmentYear > new Date().getFullYear() + 1) fail(400, 'Invalid enrollment year');
  const dateOfBirth = text(data.dateOfBirth, 'Date of birth', 10);
  const parsed = new Date(`${dateOfBirth}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateOfBirth || parsed > new Date()) fail(400, 'Enter a valid date of birth');
  const phone = text(data.phone, 'Phone', 30, true);
  if (phone && !/^\+?[\d\s().-]{7,30}$/.test(phone)) fail(400, 'Enter a valid phone number');
  return {
    studentCode, fullName: text(data.fullName, 'Full name', 120), email: email(data.email), phone,
    dateOfBirth, gender, major: text(data.major, 'Major', 100), className: text(data.className, 'Class', 60),
    enrollmentYear, status, address: text(data.address, 'Address', 300, true), notes: text(data.notes, 'Notes', 2000, true),
  };
}
