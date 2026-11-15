import {readReportOptions} from './postgres-report-options.mjs';
import {readPrivateStudy} from './postgres-private-study-queries.mjs';
import {linkedStudents} from '../../modules/access/policy.mjs';
import {queryCenter} from './postgres-center-queries.mjs';

// Keep lifecycle, publication and response shaping in the existing business handlers.
export async function readScopedLearning(client, schema, user, selection) {
  if (selection.kind==='report-options') return readReportOptions(client,schema,user);
  if (['file','bank'].includes(selection.kind)) return readPrivateStudy(client, schema, user, selection);
  const center = {classes: [], enrollments: [], branches: [], assignments: [], submissions: [], submissionFiles: [], quizzes: [], quizAttempts: []};
  if (!user) return {students: [], center};
  const own = linkedStudents(user), family = ['parent','student'].includes(user.role);
  const staff = ['admin','manager','teacher','assistant'].includes(user.role);
  center.classes = (await queryCenter(client, schema, {resource: 'classes'}, user)).map(row => row.profile);
  const classIds = center.classes.map(row => row.id);
  center.enrollments = (await client.query(`SELECT profile FROM "${schema}".enrollments
    WHERE class_id=ANY($1::text[]) AND (NOT $2::boolean OR student_id=ANY($3::text[])) ORDER BY position,id`, [classIds, family, own])).rows.map(row => row.profile);
  const report = selection.kind === 'report';
  // Specific submission routes distinguish a missing assignment from an existing published one,
  // even when the caller has no class membership; final authorization stays in handleHomework.
  center.assignments = (await client.query(`SELECT profile FROM "${schema}".study_assignments
    WHERE ($1::text IS NOT NULL AND id=$1) OR ($1::text IS NULL AND class_id=ANY($2::text[]))
    ORDER BY position,id`, [selection.id ?? null, classIds])).rows.map(row => row.profile);
  const assignmentIds = center.assignments.map(row => row.id);
  const projection = report ? `jsonb_build_object('id',root.id,'assignmentId',root.assignment_id,'studentId',root.student_id,
    'versions',COALESCE((SELECT jsonb_agg(jsonb_build_object('submittedAt',version->'submittedAt','late',version->'late',
      'publishedGrade',COALESCE(NULLIF(version->'publishedGrade','null'::jsonb),CASE WHEN COALESCE(version#>>'{grade,publishedAt}','')<>'' THEN version->'grade' END)) ORDER BY ordinal)
      FROM jsonb_array_elements(COALESCE(root.profile->'versions','[]'::jsonb)) WITH ORDINALITY AS entries(version,ordinal)),'[]'::jsonb))`
    : selection.kind === 'assignments' ? `jsonb_build_object('assignmentId',root.assignment_id,'studentId',root.student_id)` : 'root.profile';
  center.submissions = (await client.query(`SELECT ${projection} AS profile FROM "${schema}".study_submissions AS root
    JOIN "${schema}".study_assignments AS task ON task.id=root.assignment_id
    WHERE root.assignment_id=ANY($1::text[]) AND (($2::boolean AND task.class_id=ANY($3::text[])) OR root.student_id=ANY($4::text[]))
    ORDER BY root.position,root.id`, [assignmentIds, staff, classIds, own])).rows.map(row => row.profile);
  if (!report && selection.kind !== 'assignments') {
    center.submissionFiles = (await client.query(`SELECT profile-'base64' AS profile FROM "${schema}".study_submission_files
      WHERE submission_id=ANY($1::text[]) ORDER BY position,id`, [center.submissions.map(row => row.id)])).rows.map(row => row.profile);
  }
  if (report) {
    center.quizzes = (await client.query(`SELECT profile-'questions' AS profile FROM "${schema}".study_quizzes WHERE class_id=ANY($1::text[]) ORDER BY position,id`, [classIds])).rows.map(row => row.profile);
    center.quizAttempts = (await client.query(`SELECT jsonb_build_object('id',attempt.id,'quizId',attempt.quiz_id,'studentId',attempt.student_id,
      'submittedAt',attempt.profile->'submittedAt','score',attempt.profile->'score','maxScore',COALESCE(NULLIF(attempt.profile->'maxScore','null'::jsonb),
        (SELECT to_jsonb(COALESCE(sum((question->>'points')::numeric),0)) FROM jsonb_array_elements(COALESCE(attempt.profile->'questions','[]'::jsonb)) AS question))) AS profile
      FROM "${schema}".study_quiz_attempts AS attempt WHERE quiz_id=ANY($1::text[]) AND (NOT $2::boolean OR student_id=ANY($3::text[])) ORDER BY position,id`, [center.quizzes.map(row => row.id), family, own])).rows.map(row => row.profile);
  } else if (selection.kind === 'assignments' && family) {
    center.quizAttempts = (await client.query(`SELECT jsonb_build_object('quizId',quiz_id,'studentId',student_id) AS profile
      FROM "${schema}".study_quiz_attempts WHERE quiz_id=ANY($1::text[]) AND student_id=ANY($2::text[])`, [assignmentIds, own])).rows.map(row => row.profile);
  }
  center.branches = (await client.query(`SELECT profile FROM "${schema}".branches WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.classes.map(row => row.branchId)])).rows.map(row => row.profile);
  const studentIds = [...new Set([...own, ...center.enrollments.map(row => row.studentId), ...center.submissions.map(row => row.studentId), ...center.quizAttempts.map(row => row.studentId)])];
  const students = (await client.query(`SELECT profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [studentIds])).rows.map(row => row.profile);
  return {students, center};
}
