-- Τεστ απομόνωσης: ο χρήστης B δεν βλέπει ούτε αλλάζει τα business του A.
-- Τρέχει μέσα σε transaction και κάνει rollback, δεν αφήνει δεδομένα.
-- Αναμενόμενο: insert=1, A docs=1, B businesses=0, B docs=0, B updates=0, A untouched=1.
begin;
insert into auth.users (id, aud, role, email, instance_id) values
 ('11111111-1111-1111-1111-111111111111','authenticated','authenticated','a@test.local','00000000-0000-0000-0000-000000000000'),
 ('22222222-2222-2222-2222-222222222222','authenticated','authenticated','b@test.local','00000000-0000-0000-0000-000000000000');
create temp table r(t text, n text) on commit drop;
grant all on r to authenticated;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',true);
with ins as (insert into public.businesses(name) values ('A biz') returning id) insert into r select 'insert returning id', count(*)::text from ins;
insert into public.docs(business_id,key,data) select id,'cfg','{"x":1}' from public.businesses;
insert into r select 'A docs', count(*)::text from public.docs;
select set_config('request.jwt.claims','{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}',true);
insert into r select 'B businesses', count(*)::text from public.businesses;
insert into r select 'B docs', count(*)::text from public.docs;
with u as (update public.docs set data='{"hacked":1}' returning 1) insert into r select 'B updates', count(*)::text from u;
select set_config('request.jwt.claims','{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',true);
insert into r select 'A untouched', count(*)::text from public.docs where data = '{"x":1}';
select * from r;
rollback;
