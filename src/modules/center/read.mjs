import { enrollmentActiveOn,enrollmentStatus } from '../enrollments/policy.mjs';

export async function handleCenterRead({reader,user,selection,fail}){
 const {resource,id}=selection;
 if(!['admin','manager'].includes(user.role)&&!['classes','sessions','enrollments'].includes(resource))fail(403,'Access denied');
 const rows=await reader.read(user);
 const family=['parent','student'].includes(user.role);
 const visible=rows.filter(row=>resource!=='sessions'||!family||row.historical_access||row.memberships.some(enrollment=>enrollmentActiveOn(enrollment,row.profile.startsAt)));
 const project=row=>resource==='enrollments'?{...row.profile,status:enrollmentStatus(row.profile)}:row.profile;
 if(id){if(!visible.length)fail(404,'Record not found');return project(visible[0]);}
 return visible.map(project);
}
