import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir,cpus} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {createApplication} from '../src/app.mjs';
import {openPostgresDatabase} from '../src/infrastructure/database/postgres.mjs';
import {initialState} from '../src/infrastructure/database/initial-state.mjs';

// Owns a new disposable loopback cluster; never loads .env or accepts a URL/HTTP target.
const number=(key,fallback,min,max)=>{const value=Number(process.env[key]??fallback);assert.ok(Number.isInteger(value)&&value>=min&&value<=max,`Invalid ${key}: use ${min}..${max}`);return value;};
const students=number('PG_READ_STUDENTS',1000,200,5000), deliveries=number('PG_READ_DELIVERIES',5000,100,20000);
const requests=number('PG_READ_REQUESTS',280,28,2800), concurrency=number('PG_READ_CONCURRENCY',10,2,40);
const bin=process.env.PG_QA_BIN||'C:/Program Files/PostgreSQL/18/bin';
const executable=name=>join(bin,name+(process.platform==='win32'?'.exe':''));
for(const name of ['initdb','pg_ctl'])assert.ok(existsSync(executable(name)),`Missing ${name}; set PG_QA_BIN`);
const root=resolve(tmpdir()),directory=mkdtempSync(join(root,'center-scoped-read-')),cluster=join(directory,'cluster');
assert.ok(resolve(directory).startsWith(root+sep)&&resolve(cluster).startsWith(resolve(directory)+sep));
const servers=[],databases=[];let running=false,measurement=null;
const stats=values=>{const sorted=[...values].sort((a,b)=>a-b);const p=f=>sorted.length?+sorted[Math.ceil(f*sorted.length)-1].toFixed(2):0;return{count:sorted.length,p50Ms:p(.5),p95Ms:p(.95),p99Ms:p(.99)};};
const originalQuery=pg.Client.prototype.query;
pg.Client.prototype.query=function(...args){const active=measurement,start=performance.now(),result=originalQuery.apply(this,args);if(!active||!result?.then)return result;const sql=typeof args[0]==='string'?args[0]:args[0]?.text??'';const kind=sql.includes('FOR UPDATE')?'rootLock':sql.includes('WITH matched AS MATERIALIZED')?'deliveryPage':'other';return result.then(value=>{(active.sql[kind]??=[]).push(performance.now()-start);return value;});};
function command(name,args){const result=spawnSync(executable(name),args,{encoding:'utf8',timeout:60000,windowsHide:true});if(result.status!==0)throw Error(`${name} failed; disposable cluster retained if it cannot be stopped`);}
try{
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
 command('initdb',['-D',cluster,'-U','read_qa','--auth=trust','--no-locale','-E','UTF8']);running=true;
 command('pg_ctl',['-D',cluster,'-l',join(directory,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);
 const connectionString=`postgresql://read_qa@127.0.0.1:${port}/postgres`;
 const seed=initialState(undefined,{}),template=seed.students[0],teacher=seed.users.find(row=>row.role==='teacher'),admin=seed.users.find(row=>row.role==='admin'),student=seed.users.find(row=>row.role==='student');
 seed.students=Array.from({length:students},(_,i)=>({...template,id:'student-'+(i+1),fullName:'QA student '+(i+1),studentCode:'QA'+(i+1),email:`qa${i+1}@example.invalid`,status:'active'}));
 seed.users.push({...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['class-0']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 const perClass=Math.ceil(students/10),center={branches:[{id:'a',name:'A',active:true},{id:'b',name:'B',active:true}],subjects:[{id:'subject',active:true}],courses:[{id:'course',subjectId:'subject',active:true},{id:'other-course',subjectId:'subject',active:true}],rooms:[],classes:[],sessions:[],enrollments:[],attendance:[],assignments:[],submissions:[],quizzes:[],quizAttempts:[],charges:[],payments:[],notificationEvents:[],notificationDeliveries:[],notifications:[],enrollmentRequests:[]};
 for(let i=0;i<10;i++){
  const branchId=i<5?'a':'b',classId='class-'+i,roomId='room-'+i;
  center.rooms.push({id:roomId,branchId,active:true,capacity:perClass+10});center.classes.push({id:classId,branchId,courseId:i<2?'course':'other-course',teacherId:teacher.id,name:'Class '+i,active:true,capacity:perClass+10});
  for(const [kind,day,topic]of [['history','01','Algebra'],['future',i===0?'06':'05','Algebra'],['draft','20','Other topic']])center.sessions.push({id:kind+'-'+i,classId,roomId,active:true,topic,startsAt:`2030-01-${day}T10:00:00Z`,endsAt:`2030-01-${day}T11:00:00Z`});
  center.attendance.push({sessionId:'history-'+i,finalizedAt:'2030-01-01T12:00:00Z',version:1,taughtContent:'QA content',entries:[],audit:[]});
  center.assignments.push({id:'assignment-'+i,classId,title:'QA homework',publishedAt:'2020-01-01T00:00:00Z',dueAt:'2035-01-01T00:00:00Z',maxScore:10});
  center.quizzes.push({id:'quiz-'+i,classId,title:'QA quiz',publishedAt:'2020-01-01T00:00:00Z',resultRelease:'after_close',closesAt:'2099-01-01T00:00:00Z',questions:[]});
  if(i*perClass<students)center.enrollmentRequests.push({id:'request-'+i,enrollmentId:'enrollment-'+(i*perClass),classId,studentId:'student-'+(i*perClass+1),status:'pending',requestedBy:'parent'});
 }
 for(let i=0;i<students;i++){
  const index=Math.floor(i/perClass),studentId='student-'+(i+1),classId='class-'+index;
  center.enrollments.push({id:'enrollment-'+i,classId,studentId,active:true,joinedAt:'2020-01-01T00:00:00Z'});
  center.attendance[index].entries.push({studentId,name:'QA student '+(i+1),status:i===0?'excused':'present',note:'',lateMinutes:null,makeupBookingId:null});
  center.submissions.push({id:'submission-'+i,assignmentId:'assignment-'+index,studentId,revision:1,draft:null,versions:[{id:'version-'+i,requestId:'submit-'+i,content:'QA answer',fileIds:[],submittedAt:'2030-01-02T00:00:00Z',late:false,grade:null,publishedGrade:{score:7,publishedAt:'2030-01-03T00:00:00Z'}}]});
  center.quizAttempts.push({id:'attempt-'+i,quizId:'quiz-'+index,studentId,submittedAt:'2030-01-02T00:00:00Z',revision:1,score:7,maxScore:10,questions:[{points:10,correctOptionIds:['QA-PRIVATE-KEY']}],answers:[]});
  center.charges.push({id:'charge-'+i,classId,studentId,amount:1000,description:'QA tuition',dueDate:'2030-01-10'});center.payments.push({id:'payment-'+i,chargeId:'charge-'+i,amount:200,method:'cash',requestId:'payment-'+i,recordedBy:admin.id});
 }
 for(let i=0;i<deliveries;i++){
  const recipientId=[admin.id,'parent',student.id,teacher.id][i%4],studentIndex=i%4===1||i%4===2?0:i%students,classIndex=Math.floor(studentIndex/perClass),eventId='event-'+i;
  center.notificationEvents.push({id:eventId,type:'general',key:eventId,studentId:'student-'+(studentIndex+1),classId:'class-'+classIndex,branchId:classIndex<5?'a':'b',message:'QA notification'});
  const delivery={id:'delivery-'+i,eventId,recipientId,channel:['in_app','zalo','push'][i%3],status:i%3===0?'delivered':'blocked',revision:1,attempts:[{id:'delivery-attempt-'+i}]};
  if(i%3===0){delivery.notificationId='inbox-'+i;center.notifications.push({id:delivery.notificationId,eventId,recipientId,message:'QA notification',readAt:null});}center.notificationDeliveries.push(delivery);
 }
 seed.center=center;
 console.error('QA synthetic dataset prepared');
 for(let i=0;i<2;i++){
  const db=await openPostgresDatabase({connectionString,initialStateFactory:()=>structuredClone(seed),requireEmpty:i===0});databases.push(db);
  const run=db.run.bind(db);db.run=(work,flags)=>{const active=measurement,start=performance.now();return run(async()=>{if(active){active.beforeHandler.push(performance.now()-start);if(flags?.operationsRead?.kind==='deliveries'){const count=db.state.center.notificationDeliveries.length;assert.ok(count<=20);active.maxDeliveryHydrated=Math.max(active.maxDeliveryHydrated,count);}if(flags?.studentReadsOnly){active.maxStudentReadDeliveries=Math.max(active.maxStudentReadDeliveries,db.state.center?.notificationDeliveries?.length??0);}if(flags?.learningRead?.kind==='report-options'){active.maxOptionsDeliveries=Math.max(active.maxOptionsDeliveries,db.state.center?.notificationDeliveries?.length??0);}if(!flags?.identityReadsOnly&&!flags?.studentReadsOnly){active.maxFullDeliveries=Math.max(active.maxFullDeliveries,db.state.center?.notificationDeliveries?.length??0);}}return work();},flags);};
  const server=createApplication({database:db});servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');
 }
 const bases=servers.map(server=>`http://127.0.0.1:${server.address().port}`);
 const request=async(index,path,token,input)=>{const response=await fetch(bases[index%2]+path,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{}),signal:AbortSignal.timeout(30000)});return{status:response.status,body:await response.json()};};
 const tokens={};for(const role of ['admin','manager','teacher','assistant','parent','student']){const response=await request(0,'/api/auth/login',null,{username:role,password:'123456'});assert.equal(response.status,200);tokens[role]=response.body.data.token;}
 const managerCharges=center.charges.filter(row=>center.classes.find(group=>group.id===row.classId).branchId==='a').length;
 const work=[
  ['student-own','student','/api/students/me',d=>assert.equal(d.id,'student-1')],
  ['classes','admin','/api/v1/classes',d=>assert.equal(d.length,10)],
  ['finance','manager','/api/v1/charges',d=>{assert.equal(d.length,managerCharges);assert.ok(d.every(row=>row.balance===800));}],
  ['homework','student','/api/v1/assignments',d=>assert.equal(d.length,1)],
  ['attendance','teacher','/api/v1/sessions/history-0/attendance',d=>assert.equal(d.entries.length,perClass)],
  ['attendance-report','parent','/api/v1/reports/attendance',d=>{assert.equal(d.entries.length,1);assert.equal(d.entries[0].studentId,'student-1');}],
  ['learning-report','parent','/api/v1/reports/learning',d=>{assert.equal(d.homework.length,1);assert.equal(d.quizzes.length,1);assert.equal(d.quizzes[0].score,null);}],
  ['makeup-options','parent','/api/v1/makeup-options?studentId=student-1&sourceSessionId=history-0',d=>assert.deepEqual(d.map(row=>row.id),['future-1'])],
  ['delivery-first','admin','/api/v1/notifications/deliveries?pageSize=20',d=>{assert.equal(d.total,deliveries);assert.equal(d.list.length,20);}],
  ['delivery-deep','admin','/api/v1/notifications/deliveries?current='+Math.ceil(deliveries/20)+'&pageSize=20',d=>{assert.equal(d.total,deliveries);assert.equal(d.list.length,deliveries%20||20);}],
  ['delivery-filter','admin','/api/v1/notifications/deliveries?status=blocked&channel=zalo',d=>assert.equal(d.total,center.notificationDeliveries.filter(row=>row.channel==='zalo').length)],
  ['enrollment-requests','parent','/api/v1/enrollment-requests',d=>assert.equal(d.length,1)],
  ['full-options-baseline','admin','/api/v1/reports/options',d=>assert.equal(d.students.length,students)],
  ['denied-bank','parent','/api/v1/question-bank',()=>{},403]
 ];
 for(const [name,role,path,check,status=200]of work){const response=await request(0,path,tokens[role]);assert.equal(response.status,status,name);if(status===200)check(response.body.data);}
 const fingerprint=async db=>createHash('sha256').update(JSON.stringify(await db.run(()=>db.state))).digest('hex');const before=await fingerprint(databases[0]);
 console.error('QA warmup and response checks passed');
 const runs=[];
 for(const workers of [1,concurrency]){
  console.error('Measuring read concurrency '+workers);
  const active={sql:{},beforeHandler:[],maxDeliveryHydrated:0,maxFullDeliveries:0,maxStudentReadDeliveries:0,maxOptionsDeliveries:0};measurement=active;let next=0,failures=0,peakHeap=process.memoryUsage().heapUsed;const durations=[],perEndpoint={};const timer=setInterval(()=>{peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed);},20);const start=performance.now();
  try{await Promise.all(Array.from({length:workers},async()=>{while(next<requests){const index=next++,[name,role,path,check,status=200]=work[index%work.length],began=performance.now();try{const response=await request(index,path,tokens[role]);assert.equal(response.status,status);if(status===200)check(response.body.data);}catch{failures++;}const duration=performance.now()-began;durations.push(duration);(perEndpoint[name]??=[]).push(duration);}}));}finally{measurement=null;clearInterval(timer);}
  const seconds=(performance.now()-start)/1000;assert.equal(failures,0,'Scoped read workload validation failed');assert.equal(active.maxDeliveryHydrated,20);assert.equal(active.maxOptionsDeliveries,0);assert.equal(active.maxStudentReadDeliveries,0);
  runs.push({concurrency:workers,requests,failures,elapsedSeconds:+seconds.toFixed(3),requestsPerSecond:+(requests/seconds).toFixed(2),latency:stats(durations),beforeHandler:stats(active.beforeHandler),sql:Object.fromEntries(Object.entries(active.sql).map(([key,values])=>[key,stats(values)])),perEndpoint:Object.fromEntries(Object.entries(perEndpoint).map(([key,values])=>[key,stats(values)])),maxDeliveryHydrated:active.maxDeliveryHydrated,maxFullBaselineDeliveries:active.maxOptionsDeliveries,maxBackgroundFullDeliveries:active.maxFullDeliveries,maxStudentReadDeliveries:active.maxStudentReadDeliveries,peakProcessHeapMiB:+(peakHeap/1024/1024).toFixed(1)});
 }
 assert.equal(await fingerprint(databases[0]),before,'Read workloads changed persistent state');
 // Deterministic lock probe after load: observe the second reader waiting on the root row.
 const monitor=new pg.Client({connectionString});await monitor.connect();let release;const gate=new Promise(resolve=>{release=resolve;});let entered;const firstEntered=new Promise(resolve=>{entered=resolve;});const flags={identityReadsOnly:true,operationsRead:{kind:'preferences'},sessionKey:createHash('sha256').update(tokens.admin).digest('hex')};
 const first=databases[0].run(async()=>{entered();await gate;},flags);let second;let observed=false;const began=performance.now();
 try{await firstEntered;second=databases[1].run(()=>{},flags);for(let i=0;i<50;i++){const waiting=await monitor.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%app_state%' LIMIT 1");if(waiting.rowCount){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(observed,'Expected root-row lock waiter');}finally{release();await first;if(second)await second;await monitor.end();}
 const lockProbe={rootRowWaitObserved:observed,elapsedMs:+(performance.now()-began).toFixed(2)};
 for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}
 const reopened=await openPostgresDatabase({connectionString});try{assert.equal(await fingerprint(reopened),before);}finally{await reopened.close();}
 console.log(JSON.stringify({workload:'two API instances in one Node process, synthetic read-only mix; includes historical options reference route',runtime:process.version,cpuCount:cpus().length,students,classes:10,deliveries,requestsPerRun:requests,runs,lockProbe,persistentStateUnchanged:true,restartVerification:'passed',productionAcceptance:false}));
}finally{
 measurement=null;pg.Client.prototype.query=originalQuery;
 for(const server of servers)if(server.listening){server.closeAllConnections();server.close();await server.databaseClosed;}
 for(const db of databases)await db.close();
 if(running){command('pg_ctl',['-D',cluster,'-m','fast','-w','stop']);running=false;}
 assert.ok(resolve(directory).startsWith(root+sep)&&resolve(cluster).startsWith(resolve(directory)+sep));
 assert.ok(!existsSync(join(cluster,'postmaster.pid')),'Cluster may still be running; directory retained');
 rmSync(directory,{recursive:true,force:true});
 console.error('QA cluster stopped and temporary data removed');
}
