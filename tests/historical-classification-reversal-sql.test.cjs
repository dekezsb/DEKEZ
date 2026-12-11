// Actual PostgreSQL functions; disposable data only, never live financial tests. Covers the audited one-line tag reversal.
const {PGlite}=require('@electric-sql/pglite');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const migration=n=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',n),'utf8');
let db;
const rows=async sql=>(await db.query(sql)).rows;
test.before(async()=>{
 db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table companies(id uuid primary key);
 create table profiles(id uuid primary key,role text);
 create table company_users(company_id uuid,user_id uuid,profile_id uuid,status text,role text);
 create table user_module_permissions(profile_id uuid,module_key text,access_level text);
 create table bank_accounts(id uuid primary key,company_id uuid,is_active boolean);
 create table accounting_accounts(id uuid primary key,company_id uuid,system_key text,code text,account_type text,is_active boolean);
 create table accounting_periods(company_id uuid,period_start date,period_end date,status text);
 create table payments(id uuid primary key,company_id uuid,origin_bank_line_id uuid,status text,reversed_at timestamptz,category text,amount numeric,payment_date date,reference_number text);
 create table bank_account_transfers(id uuid primary key,company_id uuid,to_bank_account_id uuid,to_statement_line_id uuid,transfer_date date,amount numeric,reference_number text);
 create table tenants(id uuid primary key,name text);
 create table tenancies(id uuid primary key,start_date date);
 create table rent_bills(id uuid primary key,amount numeric,paid_amount numeric);
 create table receipts(id uuid primary key);
 create table bank_statement_imports(id uuid primary key,company_id uuid,bank_account_id uuid,status text,period_start date,period_end date,opening_balance numeric,closing_balance numeric,reconciled_at timestamptz,reconciled_by uuid,updated_at timestamptz);
 create table bank_statement_lines(id uuid primary key,statement_import_id uuid,bank_account_id uuid,amount numeric,transaction_date date,reference_number text,description text,status text,updated_at timestamptz,duplicate_of_line_id uuid,created_at timestamptz default now());
 create view bank_statement_transactions as select * from bank_statement_lines;
 create table bank_reconciliation_matches(id uuid primary key default gen_random_uuid(),statement_line_id uuid,source_type text,source_id uuid,matched_amount numeric,existing_payment_link boolean);
 create table bank_manual_transactions(id uuid primary key,company_id uuid,bank_account_id uuid,offset_account_id uuid,transaction_date date,amount numeric,description text,reference_number text);
 create table accounting_journal_entries(id uuid primary key,company_id uuid,source_type text,source_id uuid,status text);
 create table accounting_journal_lines(journal_entry_id uuid,account_id uuid,debit numeric,credit numeric);
 create table accounting_audit_logs(company_id uuid,entity_type text,entity_id uuid,action text,after_data jsonb,before_data jsonb,performed_by uuid,reason text);`);
 await db.exec(migration('20261021064148_historical_rental_credit_batch.sql'));
 await db.exec(migration('20261021074439_historical_credit_default_classification.sql'));
 await db.exec(migration('20261021075645_historical_credit_preserve_partial_categories.sql'));
 await db.exec(migration('20261021170836_september_leftover_credit_scope.sql'));
 const vouchers=migration('20261127090200_accounting_vouchers.sql');
 for(const fn of ['assert_voucher_actor','assert_voucher_period_open'])await db.exec(vouchers.match(new RegExp('create or replace function public\\.'+fn+'[\\s\\S]*?\\n\\$\\$;'))[0]);
 await db.exec(migration('20261212013000_reverse_historical_credit_classification.sql'));
});
test.after(async()=>db?.close());
test.beforeEach(async()=>{
 await db.exec(`truncate companies,profiles,company_users,user_module_permissions,bank_accounts,accounting_accounts,accounting_periods,payments,bank_account_transfers,tenants,tenancies,rent_bills,receipts,bank_statement_imports,bank_statement_lines,bank_reconciliation_matches,bank_manual_transactions,accounting_journal_entries,accounting_journal_lines,accounting_audit_logs,historical_credit_runs,historical_bank_credit_classifications cascade;
 insert into companies values('${id(1)}'); insert into profiles values('${id(2)}','admin'),('${id(3)}','staff');
 insert into bank_accounts values('${id(4)}','${id(1)}',true);
 insert into accounting_accounts values('${id(5)}','${id(1)}','rental_receivable','1100','asset',true),('${id(6)}','${id(1)}','tenant_security_deposits','2200','liability',true),('${id(7)}','${id(1)}','renovation_income','4050','income',true);
 insert into bank_statement_imports(id,company_id,bank_account_id,status,period_start,period_end,opening_balance,closing_balance) values('${id(10)}','${id(1)}','${id(4)}','in_progress','2026-07-01','2026-07-31',0,18360);
 insert into tenants values('${id(11)}','Untouched tenant'); insert into tenancies values('${id(12)}','2025-12-15'); insert into rent_bills values('${id(13)}',500,100);`);
});
async function bank(n=20,amount=18360,status='unmatched',date='2026-07-15',description='UNKNOWN DEPOSIT',reference=null){
 await db.query('insert into bank_statement_lines(id,statement_import_id,bank_account_id,amount,status,transaction_date,description,reference_number) values($1,$2,$3,$4,$5,$6,$7,$8)',[id(n),id(10),id(4),amount,status,date,description,reference]);
}
const preview=async(actor=2)=>(await db.query('select preview_historical_credit_classification($1,$2,$3) p',[id(1),id(4),id(actor)])).rows[0].p;
const apply=async(p,run=100)=>(await db.query('select clear_historical_credit_classification($1,$2,$3,$4,$5) r',[id(1),id(4),id(2),id(run),p.hash])).rows[0].r;
async function unchanged(){
 const result={};
 for(const t of ['tenants','tenancies','rent_bills','payments','receipts','bank_manual_transactions','accounting_journal_entries','accounting_journal_lines','bank_reconciliation_matches'])result[t]=await rows(`select * from ${t}`);
 result.debits=await rows('select * from bank_statement_lines where amount<0');return result;
}
async function tagged(lines=[[20,100],[21,100]]){
 for(const [n,amount] of lines)await bank(n,amount,'unmatched','2026-07-15');
 const p=await preview();await apply(p);
}
const reverse=(line=20,{actor=2,reason='Approved forfeited deposit; repost as RV Dr 1011 Cr 4910',reopen=true}={})=>db.query('select reverse_historical_bank_credit_classification($1,$2,$3,$4,$5) r',[id(1),id(actor),id(line),reason,reopen]);
const fails=async(promise,code)=>assert.rejects(promise,e=>e.message.includes(code));
const active=async()=>(await rows('select statement_line_id from active_historical_bank_credit_classifications order by 1')).map(r=>r.statement_line_id);
const snapshot=async()=>JSON.stringify(await rows('select * from historical_bank_credit_classifications order by statement_line_id'));

test('reverses exactly one tag: logged, history kept, bank line matchable, other tag still locked',async()=>{
 await tagged();const before=await snapshot();
 assert.deepEqual(await active(),[id(20),id(21)]);
 await fails(db.query("update bank_statement_lines set description='x' where id=$1",[id(20)]),'historical_bank_source_immutable');
 await fails(db.query("insert into bank_reconciliation_matches(statement_line_id,source_type,source_id,matched_amount) values($1,'accounting_voucher',$2,100)",[id(20),id(60)]),'historical_bank_already_classified');
 const r=(await reverse(20)).rows[0].r;
 assert.equal(r.statement_line_id,id(20));assert.equal(r.amount,100);assert.equal(r.line_status,'unmatched');assert.equal(r.statement_reopened,false);
 assert.equal(await snapshot(),before,'original tag rows are never changed or deleted');
 assert.deepEqual(await active(),[id(21)]);
 const rev=(await rows('select * from historical_bank_credit_classification_reversals'));
 assert.equal(rev.length,1);assert.equal(rev[0].reversed_by,id(2));assert.equal(rev[0].account_id,id(5));assert.equal(Number(rev[0].amount),100);assert.equal(rev[0].previous_line_status,'adjusted');assert.match(rev[0].reason,/forfeited deposit/);assert.equal(rev[0].source_snapshot.statement_line_id,id(20));assert.ok(rev[0].reversed_at);
 const audit=await rows("select * from accounting_audit_logs where action='tag_reversed'");
 assert.equal(audit.length,1);assert.equal(audit[0].performed_by,id(2));assert.equal(audit[0].before_data.account_id,id(5));assert.equal(Number(audit[0].before_data.amount),100);assert.match(audit[0].reason,/forfeited deposit/);
 assert.equal((await rows('select status from bank_statement_lines where id=$1'.replace('$1',`'${id(20)}'`)))[0].status,'unmatched');
 // the reversed line can now be matched and finished, the untouched one still cannot
 await db.query("insert into bank_reconciliation_matches(statement_line_id,source_type,source_id,matched_amount) values($1,'accounting_voucher',$2,100)",[id(20),id(60)]);
 await db.query("update bank_statement_lines set status='matched' where id=$1",[id(20)]);
 await fails(db.query("update bank_statement_lines set status='matched' where id=$1",[id(21)]),'historical_bank_source_immutable');
 await fails(db.query("insert into bank_reconciliation_matches(statement_line_id,source_type,source_id,matched_amount) values($1,'accounting_voucher',$2,100)",[id(21),id(61)]),'historical_bank_already_classified');
});
test('the original tag table and the reversal log stay append-only',async()=>{
 await tagged();await reverse(20);
 await fails(db.query('delete from historical_bank_credit_classifications where statement_line_id=$1',[id(20)]),'historical_classification_immutable');
 await fails(db.query('update historical_bank_credit_classifications set amount=1 where statement_line_id=$1',[id(20)]),'historical_classification_immutable');
 await fails(db.query("update historical_bank_credit_classification_reversals set reason='edited reason'"),'historical_reversal_immutable');
 await fails(db.query('delete from historical_bank_credit_classification_reversals'),'historical_reversal_immutable');
 await fails(db.query('delete from bank_statement_lines where id=$1',[id(21)]),'historical_bank_source_immutable');
});
test('manager check, reason, missing tag and double reversal are all refused with nothing changed',async()=>{
 await tagged();const before=await snapshot();
 await fails(reverse(20,{actor:3}),'voucher_not_allowed');
 await fails(reverse(20,{reason:'  x '}),'reversal_reason_required');
 await fails(reverse(20,{reason:''}),'reversal_reason_required');
 await fails(reverse(99),'reversal_tag_missing');
 assert.equal((await rows('select count(*)::int n from historical_bank_credit_classification_reversals'))[0].n,0);
 await reverse(20);await fails(reverse(20),'reversal_already_reversed');
 assert.equal((await rows('select count(*)::int n from historical_bank_credit_classification_reversals'))[0].n,1);assert.equal(await snapshot(),before);
 // company users with an active owner/admin row are allowed like the voucher functions
 await db.exec(`insert into company_users values('${id(1)}','${id(8)}','${id(8)}','active','owner')`);
 assert.equal((await reverse(21,{actor:8})).rows[0].r.statement_line_id,id(21));
});
test('a locked period refuses the reversal and a closed statement is re-opened only when asked',async()=>{
 await tagged();
 await db.exec(`insert into accounting_periods values('${id(1)}','2026-07-01','2026-07-31','locked')`);
 await fails(reverse(20),'voucher_period_locked');
 await db.exec('truncate accounting_periods');
 await db.exec(`update bank_statement_imports set status='reconciled',reconciled_by='${id(2)}',reconciled_at=now()`);
 await reverse(20,{reopen:false});
 assert.equal((await rows('select status from bank_statement_imports'))[0].status,'reconciled');
 const r=(await reverse(21)).rows[0].r;
 assert.equal(r.statement_reopened,true);
 const s=(await rows('select * from bank_statement_imports'))[0];assert.equal(s.status,'in_progress');assert.equal(s.reconciled_by,null);
 const log=await rows("select (after_data->>'statement_reopened')::boolean reopened,after_data->>'statement_status_before' before from accounting_audit_logs where action='tag_reversed' order by after_data->>'statement_line_id'");
 assert.deepEqual(log.map(l=>l.reopened),[false,true]);
});
test('a voided statement is refused; other lines, bills and payments are untouched',async()=>{
 await tagged();const before=await unchanged();
 await db.exec("update bank_statement_imports set status='void'");
 await fails(reverse(20),'reversal_statement');
 await db.exec("update bank_statement_imports set status='in_progress'");
 await reverse(20);
 const after=await unchanged();
 for(const k of ['tenants','tenancies','rent_bills','payments','receipts','bank_manual_transactions','accounting_journal_entries','accounting_journal_lines','bank_reconciliation_matches'])assert.deepEqual(after[k],before[k],k);
});
test('a reversed line is never re-tagged by the cleanup preview and the grants stay service-role only',async()=>{
 await tagged();await reverse(20);
 const p=await preview();assert.equal(p.rows.reduce((t,r)=>t+Number(r.ready||0),0),0);
 assert.equal((await rows('select count(*)::int n from historical_bank_credit_classifications'))[0].n,2);
 const priv=await rows(`select has_function_privilege('service_role','reverse_historical_bank_credit_classification(uuid,uuid,uuid,text,boolean)','execute') s,
  has_function_privilege('authenticated','reverse_historical_bank_credit_classification(uuid,uuid,uuid,text,boolean)','execute') a,
  has_function_privilege('anon','reverse_historical_bank_credit_classification(uuid,uuid,uuid,text,boolean)','execute') n,
  has_table_privilege('authenticated','active_historical_bank_credit_classifications','select') v,
  has_table_privilege('authenticated','historical_bank_credit_classification_reversals','select') t,
  has_table_privilege('service_role','active_historical_bank_credit_classifications','select') vs`);
 assert.deepEqual(priv[0],{s:true,a:false,n:false,v:false,t:false,vs:true});
});
