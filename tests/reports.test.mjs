import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleReports } from '../src/modules/reports/reports.mjs';
const fail = (status,message) => { throw Object.assign(new Error(message), { status }); };
function fixture() {
 const db = { state: { students: [{id:'s',fullName:'One'},{id:'other',fullName:'Other'}], center: {
  branches:[{id:'b',name:'One'},{id:'x',name:'Other'}],
  classes:[{id:'a',branchId:'b',teacherId:'t',name:'A'},{id:'hidden',branchId:'x',teacherId:'other',name:'Hidden'}],
  enrollments:[{classId:'a',studentId:'s'},{classId:'hidden',studentId:'other'}],
  sessions:[{id:'session',classId:'a',topic:'Topic',startsAt:'2030-01-01T18:00:00Z'}],
  attendance:[{sessionId:'session',finalizedAt:'yes',entries:[{studentId:'s',status:'late'}]},
    {sessionId:'session',finalizedAt:null,entries:[{studentId:'s',status:'absent'}]}],
  assignments:[{id:'hw',classId:'a',title:'Homework',publishedAt:'yes',maxScore:10}],
  submissions:[{id:'sub',assignmentId:'hw',studentId:'s',draft:{content:'SECRET'},versions:[{id:'v',submittedAt:'2030-01-02T10:00:00Z',late:false,
    grade:{score:9,publishedAt:null},publishedGrade:{score:7,publishedAt:'yes'},gradeHistory:['SECRET']}]}],
  quizzes:[{id:'quiz',classId:'a',title:'Quiz',publishedAt:'yes',resultRelease:'after_close',closesAt:'2030-02-01T00:00:00Z'}],
  quizAttempts:[{id:'attempt',quizId:'quiz',studentId:'s',submittedAt:'2030-01-02T10:00:00Z',score:8,maxScore:10,questions:[{correctOptionIds:['SECRET']}],answers:['SECRET']}],
  charges:[{id:'charge',classId:'a',studentId:'s',amount:100,description:'Fee',dueDate:'2030-01-02',voidedAt:null},
    {id:'void',classId:'a',studentId:'s',amount:999,dueDate:'2030-01-02',voidedAt:'yes'}],
  payments:[{id:'pay',chargeId:'charge',amount:60}],refunds:[{paymentId:'pay',amount:10}],chargeAdjustments:[{chargeId:'charge',delta:-20}],
 } } };
 const call=(kind,role='teacher',query='')=>handleReports({db,user: role==='teacher'?{role,id:'t'}:role==='parent'?{role,studentIds:['s']}:
  role==='student'?{role,studentId:'s'}:role==='manager'?{role,branchIds:['b']}:{role},path:'/api/v1/reports/'+kind,method:'GET',query:new URLSearchParams(query),fail,now:Date.parse('2030-01-10T00:00:00Z')});
 return {db,call};
}
test('attendance uses finalized records, center session dates and branch/class/child scope',()=>{
 const f=fixture();
 assert.equal(f.call('attendance','teacher','from=2030-01-02&to=2030-01-02').summary.attendanceRate,100);
 assert.equal(f.call('attendance','teacher','to=2030-01-01').entries.length,0);
 assert.throws(()=>f.call('attendance','teacher','classId=hidden'),e=>e.status===404);
 assert.throws(()=>f.call('attendance','parent','studentId=other'),e=>e.status===404);
 assert.throws(()=>f.call('attendance','teacher','from=2030-02-30'),e=>e.status===400);
 assert.throws(()=>f.call('attendance','teacher','from=2030-02-01&to=2030-01-01'),e=>e.status===400);
 assert.equal(f.call('options','teacher').classes.length,1);
});
test('learning never exposes draft corrections, private drafts, answers or unreleased quiz scores even to staff',()=>{
 const f=fixture(), result=f.call('learning');
 assert.equal(result.homework[0].score,7);assert.equal(result.quizzes[0].score,null);
 assert.equal(JSON.stringify(result).includes('SECRET'),false);
 f.db.state.center.quizzes[0].resultRelease='immediate';
 assert.equal(f.call('learning','parent').quizzes[0].score,8);
 f.db.state.center.submissions[0].versions.push({submittedAt:'2030-01-03T10:00:00Z',late:true,grade:null});
 assert.equal(f.call('learning','parent').homework[0].score,null);
 assert.equal(f.call('learning','parent').summary.lateSubmissions,1);
});
test('finance reconciles charges, adjustments, payments/refunds and voids and denies teaching roles',()=>{
 const f=fixture(),result=f.call('finance','parent');
 assert.equal(result.summary.total,80);assert.equal(result.summary.paid,50);assert.equal(result.summary.balance,30);
 assert.equal(result.summary.received,60);assert.equal(result.summary.refunded,10);assert.equal(result.summary.voided,1);
 assert.equal(f.call('finance','manager','from=2030-02-01').summary.balance,0);
 assert.throws(()=>f.call('finance','teacher'),e=>e.status===403);
 assert.throws(()=>f.call('finance','assistant'),e=>e.status===403);
 assert.equal(f.call('options','student').canFinance,true);
});
