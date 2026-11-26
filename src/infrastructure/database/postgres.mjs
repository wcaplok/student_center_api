import {readStudentAccessContext} from './postgres-student-access.mjs';
import {readScopedWorkflow} from './postgres-workflow-queries.mjs';
import {readScopedOperations} from './postgres-operations-queries.mjs';
import {createOperationsTables,readOperations,writeOperations,packOperations,operationsResources,operationsTables} from './postgres-operations.mjs';
import {readScopedLearning} from './postgres-learning-queries.mjs';
import {createQuizTables,readQuiz,writeQuiz,packQuiz,quizResources} from './postgres-quizzes.mjs';
import {createHomeworkTables,readHomework,writeHomework,packHomework,homeworkResources} from './postgres-homework.mjs';
import {readScopedFinance} from './postgres-finance-queries.mjs';
import {createBillingTables,readBilling,writeBilling,packBilling,billingResources,validateBillingReferences} from './postgres-billing.mjs';
import { createFinanceTables,readFinance,writeFinance,packFinance,financeResources } from './postgres-finance.mjs';
import { queryCenter } from './postgres-center-queries.mjs';
import { createWorkflowTables, readWorkflows, writeWorkflows, packWorkflows, workflowResources } from './postgres-workflows.mjs';
import { createCenterTables, readCenter, writeCenter, packCenter, centerResources, legacyCenterResources, validateCourseReference } from './postgres-center.mjs';
import { createIdentityTables, readIdentity, readIdentityForSession, writeIdentity } from './postgres-identity.mjs';
import { prepareStudentSearch, queryStudentList, queryStudentById } from './postgres-student-queries.mjs';
import { createStudentTable, readStudents, writeStudents } from './postgres-students.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { initialState } from './initial-state.mjs';
import pg from 'pg';

export function validateSnapshot(state) {
  if (!state || !Array.isArray(state.users) || !Array.isArray(state.students) ||
      !Array.isArray(state.sessions) || (state.center !== undefined &&
      (!state.center || typeof state.center !== 'object' || Array.isArray(state.center)))) {
    throw new Error('Invalid application database snapshot');
  }
  return state;
}

export function parsePostgresUrl(connectionString) {
  if (!connectionString) throw new Error('Set DATABASE_URL to the PostgreSQL connection string');
  try {
    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error();
    return url;
  } catch { throw new Error('Invalid DATABASE_URL. Expected a PostgreSQL connection string'); }
}

export async function openPostgresDatabase({
  connectionString, schema = 'public', production = false, adminPassword, legacyFile,
  initialStateFactory = () => initialState(legacyFile, { production, adminPassword }), requireEmpty = false,
} = {}) {
  parsePostgresUrl(connectionString);
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema) || schema.startsWith('pg_')) throw new Error('Invalid PostgreSQL schema name');
  const table = `"${schema}"."app_state"`;
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 30000 });
  pool.on('error', error => console.error('PostgreSQL idle connection error:', error.code ?? 'unknown'));
  const storage = new AsyncLocalStorage();
  let closing;
  const close = () => closing ??= pool.end();
  const context = () => {
    const current = storage.getStore();
    if (!current) throw new Error('Database access requires a request transaction');
    return current;
  };
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['student-center-init-' + schema]);
    if (schema !== 'public') await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await client.query(`CREATE TABLE IF NOT EXISTS ${table} (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL CHECK (
        jsonb_typeof(payload) = 'object' AND
        payload ?& ARRAY['users', 'students', 'sessions'] AND
        jsonb_typeof(payload -> 'users') = 'array' AND
        jsonb_typeof(payload -> 'students') = 'array' AND
        jsonb_typeof(payload -> 'sessions') = 'array'
      )
    )`);
    const existing = await client.query(`SELECT id FROM ${table} WHERE id = 1`);
    if (existing.rowCount && requireEmpty) throw new Error('Target database already contains application data. Import was cancelled');
    if (!existing.rowCount) {
      const state = validateSnapshot(await initialStateFactory());
      await client.query(`INSERT INTO ${table} (id, payload) VALUES (1, $1::jsonb)`, [JSON.stringify(state)]);
    }
    await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS storage_version SMALLINT NOT NULL DEFAULT 1`);
    const migration = await client.query(`SELECT payload, storage_version FROM ${table} WHERE id = 1 FOR UPDATE`);
    const row = migration.rows[0];
    if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(row.storage_version)) throw new Error('Unsupported PostgreSQL storage version');
    await createStudentTable(client, schema);
    await prepareStudentSearch(client, schema);
    if (row.storage_version === 1) {
      const existingStudents = await client.query(`SELECT id FROM "${schema}".students LIMIT 1`);
      if (existingStudents.rowCount) throw new Error('Student migration target is not empty');
      const state = validateSnapshot(row.payload);
      await writeStudents(client, schema, [], state.students);
      await client.query(`UPDATE ${table} SET payload = jsonb_set(payload, '{students}', '[]'::jsonb), storage_version = 2 WHERE id = 1`);
    }
    if (row.storage_version < 4) {
      await createIdentityTables(client, schema);
      const occupied = await client.query(`SELECT 1 FROM "${schema}".accounts UNION ALL SELECT 1 FROM "${schema}".auth_sessions LIMIT 1`);
      if (occupied.rowCount) throw new Error('Identity migration target is not empty');
      await writeIdentity(client, schema, { users: [], sessions: [] }, validateSnapshot(row.payload));
    } else await readIdentity(client, schema);
    let originalCenter = row.payload.center;
    if (row.storage_version < 6) {
      const legacy = row.storage_version === 5 ? await readCenter(client, schema, originalCenter, legacyCenterResources) : undefined;
      if (legacy) originalCenter = legacy.center;
      await createCenterTables(client, schema);
      const targets = row.storage_version === 5 ? centerResources.filter(key => !legacyCenterResources.includes(key)) : centerResources;
      const occupied = await client.query(targets.map(key => `SELECT 1 FROM "${schema}"."${key === 'sessions' ? 'class_sessions' : key}"`).join(' UNION ALL ') + ' LIMIT 1');
      if (occupied.rowCount) throw new Error('Center migration target is not empty');
      await writeCenter(client, schema, legacy?.center, originalCenter, legacy?.rows);
      await validateCourseReference(client, schema);
    } else await readCenter(client, schema, originalCenter);
    if (row.storage_version < 7) {
      await createWorkflowTables(client,schema);
      const occupied=await client.query(`SELECT 1 FROM "${schema}".attendance_records UNION ALL SELECT 1 FROM "${schema}".leave_requests UNION ALL SELECT 1 FROM "${schema}".makeup_bookings LIMIT 1`);
      if(occupied.rowCount)throw new Error('Workflow migration target is not empty');
      await writeWorkflows(client,schema,undefined,row.payload.center);
    } else await readWorkflows(client,schema,row.payload.center);
    if(row.storage_version<8){
      await createFinanceTables(client,schema);
      const occupied=await client.query(`SELECT 1 FROM "${schema}".tuition_charges UNION ALL SELECT 1 FROM "${schema}".tuition_payments UNION ALL SELECT 1 FROM "${schema}".tuition_refunds UNION ALL SELECT 1 FROM "${schema}".tuition_adjustments UNION ALL SELECT 1 FROM "${schema}".tuition_audit LIMIT 1`);
      if(occupied.rowCount)throw new Error('Finance migration target is not empty');
      await writeFinance(client,schema,undefined,row.payload.center);
    }else await readFinance(client,schema,row.payload.center);
    if(row.storage_version<9){
      await createBillingTables(client,schema);
      const occupied=await client.query(`SELECT 1 FROM "${schema}".tuition_billing_plans UNION ALL SELECT 1 FROM "${schema}".tuition_billing_runs LIMIT 1`);
      if(occupied.rowCount)throw new Error('Billing migration target is not empty');
      await writeBilling(client,schema,undefined,row.payload.center);
      await validateBillingReferences(client,schema);
    }else await readBilling(client,schema,row.payload.center);
    if(row.storage_version<10){
      await createHomeworkTables(client,schema);
      const occupied=await client.query( homeworkResources.map(key=> 'SELECT 1 FROM "'+schema+'".'+({assignments:'study_assignments',submissions:'study_submissions',submissionFiles:'study_submission_files'}[key])).join(' UNION ALL ')+' LIMIT 1');
      if(occupied.rowCount)throw Error('Homework migration target is not empty');
      await writeHomework(client,schema,undefined,row.payload.center);
    }else await readHomework(client,schema,row.payload.center);
    if(row.storage_version<11){
      await createQuizTables(client,schema);
      const occupied=await client.query(`SELECT 1 FROM "${schema}".study_question_bank UNION ALL SELECT 1 FROM "${schema}".study_quizzes UNION ALL SELECT 1 FROM "${schema}".study_quiz_attempts LIMIT 1`);
      if(occupied.rowCount)throw Error('Quiz migration target is not empty');
      await writeQuiz(client,schema,undefined,row.payload.center);
    }else await readQuiz(client,schema,row.payload.center);
    if(row.storage_version<12){
      await createOperationsTables(client,schema);
      const occupied=await client.query(operationsResources.map(key=>'SELECT 1 FROM "'+schema+'".'+operationsTables[key]).join(' UNION ALL ')+' LIMIT 1');
      if(occupied.rowCount)throw Error('Operations migration target is not empty');
      await writeOperations(client,schema,undefined,row.payload.center);
    }else await readOperations(client,schema,row.payload.center);
    const constraint = await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2', [table, 'students_extracted']);
    if (row.storage_version !== 12) {
      if (constraint.rowCount) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT students_extracted`);
      await client.query(`UPDATE ${table} SET storage_version=12, payload=jsonb_set(jsonb_set(payload,'{users}','[]'::jsonb),'{sessions}','[]'::jsonb) WHERE id=1`);
    }
    if (row.storage_version !== 12 || !constraint.rowCount) await client.query(`ALTER TABLE ${table} ADD CONSTRAINT students_extracted CHECK(storage_version=12 AND payload->'students'='[]'::jsonb AND payload->'users'='[]'::jsonb AND payload->'sessions'='[]'::jsonb)`);
    if (row.storage_version < 6 && Object.hasOwn(row.payload, 'center')) await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`, [JSON.stringify(packCenter(originalCenter))]);
    if (row.storage_version < 7 && Object.hasOwn(row.payload,'center')) {
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packWorkflows(packed))]);
    }
    const workflowGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'workflows_extracted']);
    if(!workflowGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT workflows_extracted CHECK(${workflowResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    if(row.storage_version<8&&Object.hasOwn(row.payload,'center')){
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packFinance(packed))]);
    }
    const financeGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'finance_extracted']);
    if(!financeGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT finance_extracted CHECK(${financeResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    if(row.storage_version<9&&Object.hasOwn(row.payload,'center')){
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packBilling(packed))]);
    }
    const billingGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'billing_extracted']);
    if(!billingGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT billing_extracted CHECK(${billingResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    if(row.storage_version<10&&Object.hasOwn(row.payload,'center')){
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packHomework(packed))]);
    }
    const homeworkGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'homework_extracted']);
    if(!homeworkGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT homework_extracted CHECK(${homeworkResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    if(row.storage_version<11&&Object.hasOwn(row.payload,'center')){
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packQuiz(packed))]);
    }
    const quizGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'quizzes_extracted']);
    if(!quizGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT quizzes_extracted CHECK(${quizResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    if(row.storage_version<12&&Object.hasOwn(row.payload,'center')){
      const packed=(await client.query(`SELECT payload->'center' AS center FROM ${table} WHERE id=1`)).rows[0].center;
      await client.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{center}',$1::jsonb) WHERE id=1`,[JSON.stringify(packOperations(packed))]);
    }
    const operationsGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'operations_extracted']);
    if(!operationsGuard.rowCount)await client.query(`ALTER TABLE ${table} ADD CONSTRAINT operations_extracted CHECK(${operationsResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    const centerGuard=await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',[table,'center_extracted']);
    if (row.storage_version < 6 && centerGuard.rowCount) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT center_extracted`);
    if (row.storage_version < 6 || !centerGuard.rowCount) await client.query(`ALTER TABLE ${table} ADD CONSTRAINT center_extracted CHECK(${centerResources.map(key=>`(NOT ((payload->'center') ? '${key}') OR payload#>'{center,${key}}'='[]'::jsonb)`).join(' AND ')})`);
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    client?.release(); client = undefined;
    await close();
    throw error;
  } finally { client?.release(); }
  return {
    get state() { return context().state; },
    get deliveryPage(){return context().deliveryPage;},
    get centerReader(){const current=context();return current.centerRead?{read:user=>queryCenter(current.connection,schema,current.centerRead,user)}:undefined;},
    get studentReader() {
      const current = context();
      return current.studentReadsOnly ? {
        list: options => queryStudentList(current.connection, schema, options),
        find: id => queryStudentById(current.connection, schema, id),
      } : undefined;
    },
    save() { if (context().studentReadsOnly || context().identityReadsOnly || context().centerRead || context().financeRead || context().learningRead || context().operationsRead || context().workflowRead) throw new Error('Read query transaction cannot write'); context().dirty = true; },
    async run(work, { studentReadsOnly = false, identityReadsOnly = false, sessionKey = null, centerRead = null, financeRead = null, learningRead = null, operationsRead = null, workflowRead = null } = {}) {
      if (storage.getStore()) throw new Error('Nested database transactions are not supported');
      const scopedRead = !!(studentReadsOnly || identityReadsOnly || centerRead || financeRead || learningRead || operationsRead || workflowRead);
      const identityStudentRead = (studentReadsOnly || identityReadsOnly) && !centerRead && !financeRead && !learningRead && !operationsRead && !workflowRead;
      const connection = await pool.connect();
      try {
        await connection.query(scopedRead ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
        const result = await connection.query(`SELECT CASE WHEN $1::boolean THEN jsonb_build_object('users','[]'::jsonb,'sessions','[]'::jsonb,'students','[]'::jsonb) ELSE payload END AS payload,storage_version FROM ${table} WHERE id=1${scopedRead ? '' : ' FOR UPDATE'}`,[scopedRead]);
        if (!result.rowCount) throw new Error('Application data is missing');
        if (result.rows[0].storage_version !== 12) throw new Error('Unsupported PostgreSQL storage version');
        const studentRows = scopedRead ? [] : await readStudents(connection, schema, true);
        const students = studentRows.map(row => row.profile);
        const identity = scopedRead ? await readIdentityForSession(connection, schema, sessionKey) : await readIdentity(connection, schema);
        const beforeIdentity = structuredClone(identity);
        const centerData = scopedRead?{center:undefined,rows:{}}:await readCenter(connection, schema, result.rows[0].payload.center);
        const workflowData = scopedRead?{center:undefined,rows:{}}:await readWorkflows(connection,schema,centerData.center);
        const financeData=scopedRead?{center:undefined,rows:{}}:await readFinance(connection,schema,workflowData.center);
        const billingData=scopedRead?{center:undefined,rows:{}}:await readBilling(connection,schema,financeData.center);
        const homeworkData=scopedRead?{center:undefined,rows:{}}:await readHomework(connection,schema,billingData.center);
        const quizData=scopedRead?{center:undefined,rows:{}}:await readQuiz(connection,schema,homeworkData.center);
        const operationsData=scopedRead?{center:undefined,rows:{}}:await readOperations(connection,schema,quizData.center);
        const current = { state: validateSnapshot({ ...result.rows[0].payload, students, ...identity }), dirty: false, connection, studentReadsOnly, identityReadsOnly, centerRead, financeRead, learningRead, operationsRead, workflowRead };
        if (Object.hasOwn(current.state, 'center')) current.state.center = operationsData.center;
        const beforeCenter = structuredClone(operationsData.center);
        if (identityStudentRead) current.state.center = studentReadsOnly ? await readStudentAccessContext(connection,schema,identity.users[0]?.status === 'active' && identity.sessions[0]?.expiresAt > Date.now() ? identity.users[0] : undefined) : {classes:[],enrollments:[]};
        if (financeRead) Object.assign(current.state, await readScopedFinance(connection, schema, identity.users[0], financeRead));
        if (learningRead) Object.assign(current.state, await readScopedLearning(connection, schema, identity.users[0]?.status === 'active' && identity.sessions[0]?.expiresAt > Date.now() ? identity.users[0] : undefined, learningRead));
        if (operationsRead) {
          const scoped = await readScopedOperations(connection, schema, identity.users[0]?.status === 'active' && identity.sessions[0]?.expiresAt > Date.now() ? identity.users[0] : undefined, operationsRead);
          current.deliveryPage = scoped.deliveryPage;
          Object.assign(current.state, {students: scoped.students, center: scoped.center});
          current.state.users.push(...scoped.recipientNames.filter(row => !current.state.users.some(account => account.id === row.id)));
        }
        if (workflowRead) Object.assign(current.state, await readScopedWorkflow(connection, schema, identity.users[0]?.status === 'active' && identity.sessions[0]?.expiresAt > Date.now() ? identity.users[0] : undefined, workflowRead));
        if(centerRead)Object.defineProperty(current.state,'center',{get(){throw new Error('Full center hydration is disabled for this query');}});
        if (!financeRead && !learningRead && !operationsRead && !workflowRead && (studentReadsOnly || identityReadsOnly || centerRead)) Object.defineProperty(current.state, 'students', { get() { throw new Error('Full student hydration is disabled for this query'); } });
        const beforeStudents = structuredClone(students);
        const value = await storage.run(current, work);
        if (current.dirty) {
          validateSnapshot(current.state);
          await writeStudents(connection, schema, beforeStudents, current.state.students, studentRows);
          await writeIdentity(connection, schema, beforeIdentity, current.state);
          await writeCenter(connection, schema, beforeCenter, current.state.center, centerData.rows);
          await writeWorkflows(connection,schema,beforeCenter,current.state.center,workflowData.rows);
          await writeFinance(connection,schema,beforeCenter,current.state.center,financeData.rows);
          await writeBilling(connection,schema,beforeCenter,current.state.center,billingData.rows);
          await writeHomework(connection,schema,beforeCenter,current.state.center,homeworkData.rows);
          await writeQuiz(connection,schema,beforeCenter,current.state.center,quizData.rows);
          await writeOperations(connection,schema,beforeCenter,current.state.center,operationsData.rows);
          await connection.query(`UPDATE ${table} SET payload = $1::jsonb, revision = revision + 1 WHERE id = 1`, [JSON.stringify({ ...current.state, ...(Object.hasOwn(current.state, 'center') ? { center: packOperations(packQuiz(packHomework(packBilling(packFinance(packWorkflows(packCenter(current.state.center))))))) } : {}), students: [], users: [], sessions: [] })]);
        }
        await connection.query('COMMIT');
        return value;
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { connection.release(); }
    },
    close,
  };
}
