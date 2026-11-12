import { randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { textValue, isoDate } from '../../shared/validation.mjs';
import { classForRecord, ownsStudent, classAccess } from '../access/policy.mjs';
import { notifyFamily } from '../notifications/service.mjs';
import { studyStaff, studyAuthor, studyGrader, enrolledForStudy, visibleStudy, announceStudy } from './policy.mjs';

const fileInfo = file => ({ id: file.id, name: file.name, mime: file.mime, size: file.size });
function validateFile(input, fail) {
  const name = textValue(input?.name, 'file name', 120, fail);
  if (/[\/\\\x00-\x1f]/.test(name)) fail(400, 'Invalid file name');
  const mime = input.mime;
  if (!['image/jpeg', 'image/png', 'application/pdf'].includes(mime)) fail(400, 'Use JPG, PNG or PDF files');
  if (typeof input.base64 !== 'string' || input.base64.length > 2800000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)) fail(400, 'Invalid file data');
  const buffer = Buffer.from(input.base64, 'base64');
  if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024 || buffer.toString('base64') !== input.base64) fail(400, 'Each file must be at most 2 MB');
  const valid = mime === 'image/jpeg' ? buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
    : mime === 'image/png' ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : buffer.subarray(0, 5).toString() === '%PDF-';
  if (!valid) fail(400, 'File content does not match its type');
  return { id: randomUUID(), name, mime, size: buffer.length, base64: input.base64 };
}

export function handleHomework({ db, user, path, method, input, fail }) {
  const state = db.state;
  const assignmentById = id => rows(state, 'assignments').find(row => row.id === id);
  const rootByStudent = (assignmentId, studentId) => rows(state, 'submissions').find(row => row.assignmentId === assignmentId && row.studentId === studentId);
  const staffAccess = assignment => studyStaff(user) && classAccess(user, classForRecord(state, assignment), state);
  const submissionView = root => {
    const assignment = assignmentById(root.assignmentId);
    const staff = staffAccess(assignment);
    const owner = user.role === 'student' && root.studentId === user.studentId;
    const files = ids => ids.map(id => fileInfo(rows(state, 'submissionFiles').find(file => file.id === id)));
    return { id: root.id, assignmentId: root.assignmentId, studentId: root.studentId,
      studentName: state.students.find(row => row.id === root.studentId)?.fullName ?? root.studentId,
      revision: root.revision, draft: owner && root.draft ? { ...root.draft, files: files(root.draft.fileIds), fileIds: undefined } : null,
      versions: root.versions.map(version => ({ ...version, fileIds: undefined, files: files(version.fileIds),
        gradeHistory: staff ? version.gradeHistory : undefined,
        publishedGrade: undefined,
        gradeRevision: staff ? version.gradeRevision : undefined,
        grade: staff ? version.grade : version.publishedGrade ?? (version.grade?.publishedAt ? version.grade : null) })),
      canGrade: studyGrader(user, assignment, state) };
  };
  const assignmentView = row => ({ ...row, className: classForRecord(state, row)?.name,
    canManage: studyAuthor(user, row, state), canSubmit: user.role === 'student' && !!row.publishedAt && enrolledForStudy(state, row, user.studentId) });
  if (path === '/api/v1/assignments' && method === 'GET') return rows(state, 'assignments').filter(row => visibleStudy(user, row, state)).map(assignmentView);
  const assignmentMatch = path.match(/^\/api\/v1\/assignments\/([^/]+)$/);
  if (assignmentMatch && method === 'DELETE') {
    const row = assignmentById(assignmentMatch[1]);
    if (!row || !studyAuthor(user, row, state)) fail(404, 'Assignment not found');
    if (row.publishedAt) fail(409, 'Published assignments are retained');
    return save(db, () => { state.center.assignments = rows(state, 'assignments').filter(item => item.id !== row.id); return null; });
  }
  if ((path === '/api/v1/assignments' && method === 'POST') || (assignmentMatch && method === 'PUT')) {
    const existing = assignmentMatch && assignmentById(assignmentMatch[1]);
    if (assignmentMatch && (!existing || !studyAuthor(user, existing, state))) fail(404, 'Assignment not found');
    if (existing?.publishedAt) fail(409, 'Published assignments are retained unchanged');
    if (existing && (input.revision !== existing.revision || existing.classId !== input.classId)) fail(409, 'Draft changed or class was replaced');
    const group = classForRecord(state, input);
    if (!group?.active || !studyAuthor(user, input, state)) fail(403, 'Only assigned teachers and Admin can create assignments');
    const dueAt = isoDate(input.dueAt, 'deadline', fail);
    if (Date.parse(dueAt) <= Date.now()) fail(400, 'Deadline must be in the future');
    if (!Number.isFinite(input.maxScore) || input.maxScore <= 0 || input.maxScore > 1000) fail(400, 'Invalid maximum score');
    if (typeof input.allowLate !== 'boolean' || typeof input.allowResubmit !== 'boolean') fail(400, 'Invalid submission policy');
    const row = { id: existing?.id ?? randomUUID(), revision: (existing?.revision ?? 0) + 1, classId: group.id, title: textValue(input.title, 'title', 200, fail),
      instructions: textValue(input.instructions, 'instructions', 10000, fail), dueAt, maxScore: input.maxScore,
      allowLate: input.allowLate, allowResubmit: input.allowResubmit, publishedAt: null,
      createdAt: existing?.createdAt ?? new Date().toISOString(), createdBy: existing?.createdBy ?? user.id };
    return save(db, () => { state.center = { ...state.center, assignments: [...rows(state, 'assignments').filter(item => item.id !== row.id), row] }; return assignmentView(row); });
  }
  const publishMatch = path.match(/^\/api\/v1\/assignments\/([^/]+)\/publish$/);
  if (publishMatch && method === 'POST') {
    const row = assignmentById(publishMatch[1]);
    if (!row || !studyAuthor(user, row, state)) fail(404, 'Assignment not found');
    if (row.publishedAt) return assignmentView(row);
    if (!classForRecord(state, row)?.active) fail(409, 'Class is no longer active');
    if (Date.parse(row.dueAt) <= Date.now()) fail(409, 'The assignment deadline has passed');
    return save(db, () => {
      row.publishedAt = new Date().toISOString();
      announceStudy(state, row, `New assignment: ${row.title}.`, 'homework');
      return assignmentView(row);
    });
  }
  const submissionMatch = path.match(/^\/api\/v1\/assignments\/([^/]+)\/submission(\/submit)?$/);
  if (submissionMatch) {
    const assignment = assignmentById(submissionMatch[1]);
    if (!assignment?.publishedAt || user.role !== 'student' || !enrolledForStudy(state, assignment, user.studentId)) fail(404, 'Assignment not found');
    const root = rootByStudent(assignment.id, user.studentId);
    if (method === 'GET' && !submissionMatch[2]) return root ? submissionView(root) : null;
    if ((method !== 'PUT' || submissionMatch[2]) && (method !== 'POST' || !submissionMatch[2])) fail(405, 'Method not allowed');
    if (submissionMatch[2] && root?.versions.some(row => row.requestId === input.requestId)) return submissionView(root);
    if (input.revision !== (root?.revision ?? 0)) fail(409, 'Your draft changed. Reload before saving');
    if (Date.now() > Date.parse(assignment.dueAt) && !assignment.allowLate) fail(409, 'The assignment deadline has passed');
    if (root?.versions.length && !assignment.allowResubmit) fail(409, 'Resubmission is disabled');
    if (!submissionMatch[2]) {
      const content = textValue(input.content, 'answer', 20000, fail, true);
      if (!Array.isArray(input.files) || input.files.length > 5) fail(400, 'Attach up to five files');
      const existingFileIds = new Set([...(root?.draft?.fileIds ?? []), ...(root?.versions.flatMap(row => row.fileIds) ?? [])]);
      const uploaded = [];
      const fileIds = input.files.map(file => {
        if (file?.id) {
          if (!existingFileIds.has(file.id)) fail(403, 'File is outside your submission');
          return file.id;
        }
        const validated = validateFile(file, fail);
        uploaded.push(validated);
        return validated.id;
      });
      if (new Set(fileIds).size !== fileIds.length) fail(400, 'Duplicate files');
      const total = fileIds.reduce((sum, id) => sum + (uploaded.find(file => file.id === id) ?? rows(state, 'submissionFiles').find(file => file.id === id)).size, 0);
      if (total > 8 * 1024 * 1024) fail(400, 'Attachments must total at most 8 MB');
      return save(db, () => {
        const row = root ?? { id: randomUUID(), assignmentId: assignment.id, studentId: user.studentId, revision: 0, versions: [] };
        row.draft = { content, fileIds, updatedAt: new Date().toISOString() };
        row.revision++;
        state.center = { ...state.center, submissions: [...rows(state, 'submissions').filter(item => item.id !== row.id), row],
          submissionFiles: [...rows(state, 'submissionFiles'), ...uploaded.map(file => ({ ...file, submissionId: row.id }))] };
        // Keep submitted versions and the current draft; discard unattached uploads.
        const retained = new Set([...row.versions.flatMap(version => version.fileIds), ...fileIds]);
        state.center.submissionFiles = state.center.submissionFiles.filter(file => file.submissionId !== row.id || retained.has(file.id));
        return submissionView(row);
      });
    }
    textValue(input.requestId, 'submission request ID', 100, fail);
    if (!root?.draft || (!root.draft.content && !root.draft.fileIds.length)) fail(400, 'Save an answer or attach a file first');
    return save(db, () => {
      root.versions.push({ id: randomUUID(), content: root.draft.content, fileIds: [...root.draft.fileIds],
        submittedAt: new Date().toISOString(), late: Date.now() > Date.parse(assignment.dueAt),
        requestId: input.requestId, grade: null, gradeRevision: 0 });
      root.revision++;
      root.draft = null;
      notifyFamily(state, root.studentId, `Assignment submitted: ${assignment.title}.`, [], { type: 'homework', classId: assignment.classId, sourceId: assignment.id, key: root.versions.at(-1).id + ':submitted' });
      return submissionView(root);
    });
  }
  const listMatch = path.match(/^\/api\/v1\/assignments\/([^/]+)\/submissions$/);
  if (listMatch && method === 'GET') {
    const assignment = assignmentById(listMatch[1]);
    if (!assignment || (!staffAccess(assignment) && !assignment.publishedAt)) fail(404, 'Assignment not found');
    const list = rows(state, 'submissions').filter(row => row.assignmentId === assignment.id &&
      (staffAccess(assignment) || ownsStudent(user, row.studentId)) && row.versions.length);
    return list.map(submissionView);
  }
  const gradeMatch = path.match(/^\/api\/v1\/submissions\/([^/]+)\/grade$/);
  if (gradeMatch && method === 'POST') {
    const root = rows(state, 'submissions').find(row => row.id === gradeMatch[1]);
    const assignment = root && assignmentById(root.assignmentId);
    if (!root || !studyGrader(user, assignment, state)) fail(404, 'Submission not found');
    const version = root.versions.find(row => row.id === input.versionId);
    if (!version) fail(404, 'Submission version not found');
    if (input.gradeRevision !== version.gradeRevision) fail(409, 'Grade changed. Reload before grading');
    if (!Number.isFinite(input.score) || input.score < 0 || input.score > assignment.maxScore || typeof input.publish !== 'boolean') fail(400, 'Invalid grade');
    const feedback = textValue(input.feedback, 'feedback', 4000, fail, true);
    return save(db, () => {
      version.gradeHistory ??= [];
      if (version.grade) version.gradeHistory.push(version.grade);
      version.grade = { score: input.score, feedback, gradedBy: user.id, gradedAt: new Date().toISOString(),
        publishedAt: input.publish ? new Date().toISOString() : null };
      if (input.publish) version.publishedGrade = version.grade;
      version.gradeRevision++;
      if (input.publish) notifyFamily(state, root.studentId, `Assignment result published: ${assignment.title}.`, [], { type: 'homework', classId: assignment.classId, sourceId: assignment.id, key: version.id + ':grade:' + version.gradeRevision });
      return submissionView(root);
    });
  }
  const fileMatch = path.match(/^\/api\/v1\/submission-files\/([^/]+)$/);
  if (fileMatch && method === 'GET') {
    const file = rows(state, 'submissionFiles').find(row => row.id === fileMatch[1]);
    const root = file && rows(state, 'submissions').find(row => row.id === file.submissionId);
    const assignment = root && assignmentById(root.assignmentId);
    const ownDraft = user.role === 'student' && root?.studentId === user.studentId && root?.draft?.fileIds.includes(file?.id);
    const submitted = root?.versions.some(version => version.fileIds.includes(file?.id));
    if (!root || !(ownDraft || (submitted && (staffAccess(assignment) || ownsStudent(user, root.studentId))))) fail(404, 'File not found');
    return { ...fileInfo(file), base64: file.base64 };
  }
  fail(405, 'Method not allowed');
}
