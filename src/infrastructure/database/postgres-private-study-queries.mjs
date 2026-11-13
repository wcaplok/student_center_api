import {queryCenter} from './postgres-center-queries.mjs';
import {canReadSubmissionFile} from '../../modules/study/policy.mjs';
import {bankSubjects} from '../../modules/study/question-bank.mjs';

export async function readPrivateStudy(client, schema, user, selection) {
  const state = {students: [], center: {classes: [], courses: [], subjects: [], questionBank: [], assignments: [], submissions: [], submissionFiles: []}};
  if (!user) return state;
  const center = state.center;
  if (selection.kind === 'bank') {
    if (!['admin','teacher'].includes(user.role)) return state;
    center.classes = (await queryCenter(client, schema, {resource: 'classes'}, user)).map(row => row.profile);
    center.courses = (await client.query(`SELECT profile FROM "${schema}".courses WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.classes.map(row => row.courseId)])).rows.map(row => row.profile);
    center.subjects = (await client.query(`SELECT profile FROM "${schema}".subjects WHERE $1::boolean OR id=ANY($2::text[]) ORDER BY position,id`, [user.role === 'admin', center.courses.map(row => row.subjectId)])).rows.map(row => row.profile);
    if (selection.id !== 'options') {
      center.questionBank = (await client.query(`SELECT profile-'history' AS profile FROM "${schema}".study_question_bank
        WHERE ($1::boolean OR subject_id=ANY($2::text[])) AND ($3::text IS NULL OR id=$3) ORDER BY position,id`, [user.role === 'admin', bankSubjects(state,user).map(row => row.id), selection.id ?? null])).rows.map(row => row.profile);
    }
    return state;
  }
  const metadata = await client.query(`SELECT file.profile-'base64' AS file,
    jsonb_build_object('id',root.id,'assignmentId',root.assignment_id,'studentId',root.student_id,
      'draft',CASE WHEN root.profile->'draft' IS NOT NULL AND root.profile->'draft'<>'null'::jsonb THEN jsonb_build_object('fileIds',root.profile#>'{draft,fileIds}') END,
      'versions',COALESCE((SELECT jsonb_agg(jsonb_build_object('fileIds',version->'fileIds')) FROM jsonb_array_elements(COALESCE(root.profile->'versions','[]'::jsonb)) AS version),'[]'::jsonb)) AS submission,
    jsonb_build_object('id',assignment.id,'classId',assignment.class_id) AS assignment
    FROM "${schema}".study_submission_files AS file JOIN "${schema}".study_submissions AS root ON root.id=file.submission_id
    LEFT JOIN "${schema}".study_assignments AS assignment ON assignment.id=root.assignment_id WHERE file.id=$1`, [selection.id]);
  const row = metadata.rows[0];
  if (!row) return state;
  center.submissionFiles = [row.file];
  center.submissions = [row.submission];
  center.assignments = row.assignment?.id ? [row.assignment] : [];
  if (row.assignment?.classId && ['admin','manager','teacher','assistant'].includes(user.role)) {
    center.classes = (await queryCenter(client, schema, {resource: 'classes', id: row.assignment.classId}, user)).map(record => record.profile);
  }
  // Fetch only the requested bytes, after the same ownership policy used by the HTTP handler.
  if (canReadSubmissionFile(state, user, row.file)) {
    center.submissionFiles = (await client.query(`SELECT profile FROM "${schema}".study_submission_files WHERE id=$1`, [selection.id])).rows.map(record => record.profile);
  }
  return state;
}
