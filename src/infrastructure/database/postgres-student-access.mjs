// Student-policy helpers need only membership/class keys for managers and assistants.
export async function readStudentAccessContext(client, schema, user) {
  const center = {classes: [], enrollments: []};
  if (!user || !['manager','assistant'].includes(user.role)) return center;
  center.classes = (await client.query(`SELECT jsonb_build_object('id',id,'branchId',profile->'branchId') AS profile
    FROM "${schema}".classes WHERE ($1::text='manager' AND branch_id=ANY($2::text[])) OR ($1='assistant' AND id=ANY($3::text[]))
    ORDER BY position,id`,[user.role,user.branchIds??[],user.classIds??[]])).rows.map(row=>row.profile);
  center.enrollments = (await client.query(`SELECT jsonb_build_object('classId',class_id,'studentId',student_id,'active',profile->'active') AS profile
    FROM "${schema}".enrollments WHERE class_id=ANY($1::text[]) ORDER BY position,id`,[center.classes.map(row=>row.id)])).rows.map(row=>row.profile);
  // Keep active/history interpretation in existing studentAccess/studentListScope helpers.
  return center;
}
