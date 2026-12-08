-- ============================================================================
-- HMC Portal: Supabase schema (replacement for Cloud Firestore)
-- ----------------------------------------------------------------------------
-- How to run: Supabase Dashboard → SQL Editor → paste this whole file → Run.
-- It is safe to run more than once (idempotent).
--
-- Design
--   • Every Firestore collection becomes one table (subcollections become
--     "<parent>__<child>" tables). Each table has the same columns:
--         parent_path  text   ''                for top-level docs,
--                             'campus_events/X' for subcollection docs
--         id           text   the Firestore document id
--         data         jsonb  the document body, kept as-is
--         version      bigint bumped on every update (used for transactions)
--         created_at / updated_at
--   • Row Level Security policies mirror firestore.rules rule by rule.
--   • Timestamps in `data` are stored as
--         {"__type":"timestamp","value":"2026-12-07T09:38:08.123Z"}
--     so the app gets real Timestamp objects (.toDate()) back.
--   • fs_query / fs_commit are the RPCs the browser compat layer
--     (js/db/firestore-compat.js) calls. They run as the calling user, so
--     RLS applies to everything they do.
-- ============================================================================

-- ─── 1. Collection registry + table factory ─────────────────────────────────
create table if not exists public.fs_collections (
  table_name   text primary key,
  path_pattern text not null
);
alter table public.fs_collections enable row level security;
drop policy if exists fs_collections_read on public.fs_collections;
create policy fs_collections_read on public.fs_collections for select to anon, authenticated using (true);
grant select on public.fs_collections to anon, authenticated;

create or replace function public.fs_touch() returns trigger
language plpgsql as $$
begin
  new.version    := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

create or replace function public.fs_create_collection(p_table text, p_pattern text) returns void
language plpgsql as $$
begin
  execute format($f$
    create table if not exists public.%I (
      parent_path text        not null default '',
      id          text        not null,
      data        jsonb       not null default '{}'::jsonb,
      version     bigint      not null default 1,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      primary key (parent_path, id)
    )$f$, p_table);
  execute format('alter table public.%I enable row level security', p_table);
  execute format('alter table public.%I replica identity full', p_table);
  execute format('drop trigger if exists fs_touch on public.%I', p_table);
  execute format('create trigger fs_touch before update on public.%I for each row execute function public.fs_touch()', p_table);
  execute format('grant select, insert, update, delete on public.%I to anon, authenticated', p_table);
  insert into public.fs_collections(table_name, path_pattern) values (p_table, p_pattern)
    on conflict (table_name) do update set path_pattern = excluded.path_pattern;
end $$;

-- ─── 2. Collections (39) ────────────────────────────────────────────────────
select public.fs_create_collection('users',                                    'users/{userId}');
select public.fs_create_collection('pending_users',                            'pending_users/{userId}');
select public.fs_create_collection('uniqueids',                                'uniqueIds/{uniqueId}');
select public.fs_create_collection('counters',                                 'counters/{counterId}');
select public.fs_create_collection('tasks',                                    'tasks/{taskId}');
select public.fs_create_collection('categories',                               'categories/{catId}');
select public.fs_create_collection('events',                                   'events/{eventId}');
select public.fs_create_collection('event_permission_templates',               'event_permission_templates/{templateId}');
select public.fs_create_collection('campus_events',                            'campus_events/{eventId}');
select public.fs_create_collection('campus_events__registrations',             'campus_events/{eventId}/registrations/{regId}');
select public.fs_create_collection('campus_events__equipment_requests',        'campus_events/{eventId}/equipment_requests/{reqId}');
select public.fs_create_collection('campus_events__meal_passes',               'campus_events/{eventId}/meal_passes/{passId}');
select public.fs_create_collection('campus_events__gate_passes',               'campus_events/{eventId}/gate_passes/{passId}');
select public.fs_create_collection('campus_events__stall_bookings',            'campus_events/{eventId}/stall_bookings/{bookingId}');
select public.fs_create_collection('campus_events__accommodation',             'campus_events/{eventId}/accommodation/{reqId}');
select public.fs_create_collection('campus_events__external_requests',         'campus_events/{eventId}/external_requests/{reqId}');
select public.fs_create_collection('campus_events__external_requests__messages','campus_events/{eventId}/external_requests/{reqId}/messages/{msgId}');
select public.fs_create_collection('campus_events__expenditures',              'campus_events/{eventId}/expenditures/{expId}');
select public.fs_create_collection('chatrooms',                                'chatRooms/{roomId}');
select public.fs_create_collection('chatrooms__messages',                      'chatRooms/{roomId}/messages/{messageId}');
select public.fs_create_collection('committee',                                'committee/{memberId}');
select public.fs_create_collection('meta',                                     'meta/{docId}');
select public.fs_create_collection('menus',                                    'menus/{menuId}');
select public.fs_create_collection('mess_feedback',                            'mess_feedback/{feedbackId}');
select public.fs_create_collection('food_assignments',                         'food_assignments/{assignId}');
select public.fs_create_collection('tds_assignments',                          'tds_assignments/{docId}');
select public.fs_create_collection('hygiene_assignments',                      'hygiene_assignments/{docId}');
select public.fs_create_collection('hostel_tds_sessions',                      'hostel_tds_sessions/{docId}');
select public.fs_create_collection('hostel_tds',                               'hostel_tds/{docId}');
select public.fs_create_collection('hostel_hygiene_sessions',                  'hostel_hygiene_sessions/{docId}');
select public.fs_create_collection('hostel_hygiene',                           'hostel_hygiene/{docId}');
select public.fs_create_collection('hostel_electricity',                       'hostel_electricity/{docId}');
select public.fs_create_collection('hostels',                                  'hostels/{hostelId}');
select public.fs_create_collection('hostel_students',                          'hostel_students/{studentId}');
select public.fs_create_collection('laundry_groups',                           'laundry_groups/{groupId}');
select public.fs_create_collection('laundry_schedules',                        'laundry_schedules/{scheduleId}');
select public.fs_create_collection('complaints',                               'complaints/{complaintId}');
select public.fs_create_collection('audit_logs',                               'audit_logs/{logId}');
select public.fs_create_collection('notices',                                  'notices/{noticeId}');

-- ─── 3. Identity + role helpers (mirror the helpers in firestore.rules) ─────
-- Migrated users keep their old Firebase UID as their app-level id, so every
-- existing reference (createdBy, adminUid, assignedByUid…) keeps working.
-- New users simply use their Supabase auth id.
create table if not exists public.auth_map (
  auth_id uuid primary key references auth.users(id) on delete cascade,
  app_uid text not null unique,
  email   text
);
alter table public.auth_map enable row level security;
drop policy if exists auth_map_own on public.auth_map;
create policy auth_map_own on public.auth_map for select to authenticated using (auth_id = auth.uid());
grant select on public.auth_map to authenticated;

create or replace function public.app_uid() returns text
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null
              else coalesce((select m.app_uid from public.auth_map m where m.auth_id = auth.uid()), auth.uid()::text)
         end
$$;

create or replace function public.app_user() returns jsonb
language sql stable security definer set search_path = public as $$
  select u.data from public.users u where u.parent_path = '' and u.id = public.app_uid()
$$;

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select public.app_user() ->> 'role'
$$;

create or replace function public.is_logged_in()      returns boolean language sql stable as $$ select auth.uid() is not null $$;
create or replace function public.is_admin()          returns boolean language sql stable as $$ select public.is_logged_in() and coalesce(public.app_role() = 'admin', false) $$;
create or replace function public.is_admin_or_sub()   returns boolean language sql stable as $$ select public.is_logged_in() and coalesce(public.app_role() in ('admin','subadmin'), false) $$;
create or replace function public.is_hmc_member()     returns boolean language sql stable as $$ select public.is_logged_in() and coalesce(public.app_role() in ('admin','subadmin','member'), false) $$;
create or replace function public.is_hostel_authority() returns boolean language sql stable as $$ select public.is_logged_in() and coalesce(public.app_role() in ('chief_warden','hostel_warden','hostel_supervisor'), false) $$;

create or replace function public.setup_exists() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.meta where parent_path = '' and id = 'setup')
$$;

-- ─── 4. Row Level Security (translated from firestore.rules) ────────────────
-- fs_policies(table, read, create, update, delete): NULL = not allowed.
create or replace function public.fs_policies(p_table text, p_read text, p_create text, p_update text, p_delete text) returns void
language plpgsql as $$
begin
  execute format('drop policy if exists fs_read   on public.%I', p_table);
  execute format('drop policy if exists fs_create on public.%I', p_table);
  execute format('drop policy if exists fs_update on public.%I', p_table);
  execute format('drop policy if exists fs_delete on public.%I', p_table);
  if p_read   is not null then execute format('create policy fs_read   on public.%I for select to anon, authenticated using (%s)', p_table, p_read); end if;
  if p_create is not null then execute format('create policy fs_create on public.%I for insert to anon, authenticated with check (%s)', p_table, p_create); end if;
  if p_update is not null then execute format('create policy fs_update on public.%I for update to anon, authenticated using (%s) with check (%s)', p_table, p_update, p_update); end if;
  if p_delete is not null then execute format('create policy fs_delete on public.%I for delete to anon, authenticated using (%s)', p_table, p_delete); end if;
end $$;

-- users
select public.fs_policies('users',
  'is_logged_in()',
  $p$ is_admin_or_sub()
      or (data->>'role' = 'student' and app_uid() = id)
      or (not setup_exists() and app_uid() = id and data->>'role' = 'admin') $p$,
  'is_hmc_member() or is_hostel_authority() or app_uid() = id',
  'is_admin_or_sub()');

-- pending_users
select public.fs_policies('pending_users',
  'is_logged_in() and (app_uid() = id or is_admin())',
  'is_logged_in() and app_uid() = id',
  'is_logged_in() and app_uid() = id',
  'is_logged_in() and (app_uid() = id or is_admin_or_sub())');

-- uniqueIds / counters
select public.fs_policies('uniqueids', 'is_logged_in()',
  'is_admin_or_sub() or not setup_exists()', 'is_admin_or_sub() or not setup_exists()', 'is_admin_or_sub() or not setup_exists()');
select public.fs_policies('counters', 'is_hmc_member() or is_hostel_authority() or is_admin_or_sub()',
  'is_hmc_member() or is_hostel_authority() or is_admin_or_sub() or not setup_exists()',
  'is_hmc_member() or is_hostel_authority() or is_admin_or_sub() or not setup_exists()',
  'is_hmc_member() or is_hostel_authority() or is_admin_or_sub() or not setup_exists()');

-- tasks
select public.fs_policies('tasks', 'is_logged_in()', 'is_logged_in()', 'is_logged_in()',
  $p$ is_admin_or_sub() or app_uid() = data->>'assignedByUid' $p$);

-- categories / events (calendar) / committee: read logged-in, write admin
select public.fs_policies('categories', 'is_logged_in()', 'is_admin()', 'is_admin()', 'is_admin()');
select public.fs_policies('events',     'is_logged_in()', 'is_admin()', 'is_admin()', 'is_admin()');
select public.fs_policies('committee',  'is_logged_in()', 'is_admin()', 'is_admin()', 'is_admin()');

-- event_permission_templates
select public.fs_policies('event_permission_templates', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');

-- campus_events (public read) + subcollections
select public.fs_policies('campus_events', 'true', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__registrations',              'is_hmc_member()', 'true',            'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__equipment_requests',         'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__meal_passes',                'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__gate_passes',                'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__stall_bookings',             'is_hmc_member()', 'true',            'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__accommodation',              'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__external_requests',          'is_hmc_member()', 'true',            'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__external_requests__messages','is_hmc_member()', 'true',            'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('campus_events__expenditures',               'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');

-- chatRooms + messages
select public.fs_policies('chatrooms',           'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('chatrooms__messages', 'is_hmc_member()', 'is_hmc_member()', null,              'is_admin()');

-- meta (public read; write rules per document)
select public.fs_policies('meta', 'true',
  $p$ is_admin_or_sub()
      or (id = 'menu'   and app_user()->>'category' = 'mess'   and app_user()->>'post' = 'Head')
      or (id = 'hostel' and app_user()->>'category' = 'hostel' and app_user()->>'post' = 'Head')
      or (id in ('event_settings','equipment_catalog')
          and app_user()->>'category' in ('events','event')
          and app_user()->>'post' in ('Head','POC','head','poc','Coordinator','coordinator'))
      or not setup_exists() $p$,
  $p$ is_admin_or_sub()
      or (id = 'menu'   and app_user()->>'category' = 'mess'   and app_user()->>'post' = 'Head')
      or (id = 'hostel' and app_user()->>'category' = 'hostel' and app_user()->>'post' = 'Head')
      or (id in ('event_settings','equipment_catalog')
          and app_user()->>'category' in ('events','event')
          and app_user()->>'post' in ('Head','POC','head','poc','Coordinator','coordinator'))
      or not setup_exists() $p$,
  $p$ is_admin_or_sub()
      or (id = 'menu'   and app_user()->>'category' = 'mess'   and app_user()->>'post' = 'Head')
      or (id = 'hostel' and app_user()->>'category' = 'hostel' and app_user()->>'post' = 'Head')
      or (id in ('event_settings','equipment_catalog')
          and app_user()->>'category' in ('events','event')
          and app_user()->>'post' in ('Head','POC','head','poc','Coordinator','coordinator'))
      or not setup_exists() $p$);

-- mess
select public.fs_policies('menus',            'is_logged_in()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('mess_feedback',    'is_logged_in()', 'is_logged_in()',  'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('food_assignments', 'is_logged_in()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');

-- assignments
select public.fs_policies('tds_assignments',     'is_logged_in()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');
select public.fs_policies('hygiene_assignments', 'is_logged_in()', 'is_hmc_member()', 'is_hmc_member()', 'is_hmc_member()');

-- hostel data (HMC member or hostel authority can write)
select public.fs_policies('hostel_tds_sessions',     'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostel_tds',              'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostel_hygiene_sessions', 'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostel_hygiene',          'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostels',                 'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostel_students',         'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()', 'is_hmc_member() or is_hostel_authority()');
select public.fs_policies('hostel_electricity', 'is_logged_in()',
  $p$ is_logged_in() and (coalesce(app_role() = 'admin', false) or is_hostel_authority() or coalesce(app_user()->>'category' = 'hostel', false)) $p$,
  $p$ is_logged_in() and (coalesce(app_role() = 'admin', false) or is_hostel_authority() or coalesce(app_user()->>'category' = 'hostel', false)) $p$,
  $p$ is_logged_in() and (coalesce(app_role() = 'admin', false) or is_hostel_authority() or coalesce(app_user()->>'category' = 'hostel', false)) $p$);

-- laundry
select public.fs_policies('laundry_groups',    'is_logged_in()', 'is_logged_in()', 'is_logged_in()', 'is_logged_in()');
select public.fs_policies('laundry_schedules', 'is_logged_in()', 'is_logged_in()', 'is_logged_in()', 'is_logged_in()');

-- complaints
select public.fs_policies('complaints', 'is_logged_in()', 'is_logged_in()', 'is_hmc_member() or is_hostel_authority()', 'is_admin()');

-- audit logs (no update)
select public.fs_policies('audit_logs', 'is_admin()', 'is_hmc_member()', null, 'is_admin()');

-- notices
select public.fs_policies('notices', 'is_logged_in()', 'is_admin_or_sub()', 'is_admin_or_sub()', 'is_admin_or_sub()');

-- ─── 5. Firestore-style value helpers ───────────────────────────────────────
-- Sentinels sent by the browser:
--   {"__op":"serverTimestamp"} {"__op":"increment","n":1}
--   {"__op":"arrayUnion","v":[..]} {"__op":"arrayRemove","v":[..]} {"__op":"delete"}
create or replace function public.fs_now_ts() returns jsonb
language sql stable as $$
  select jsonb_build_object('__type', 'timestamp',
         'value', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
$$;

create or replace function public.fs_is_op(v jsonb, op text) returns boolean
language sql immutable as $$
  select coalesce(jsonb_typeof(v) = 'object' and v ->> '__op' = op, false)
$$;

create or replace function public.fs_is_plain_map(v jsonb) returns boolean
language sql immutable as $$
  select coalesce(jsonb_typeof(v) = 'object' and not (v ? '__op') and not (v ? '__type'), false)
$$;

create or replace function public.fs_resolve(cur jsonb, val jsonb) returns jsonb
language plpgsql stable as $$
declare
  k text; v jsonb; out jsonb; e jsonb;
begin
  if val is null then return null; end if;
  if jsonb_typeof(val) = 'object' and val ? '__op' then
    case val ->> '__op'
      when 'serverTimestamp' then return public.fs_now_ts();
      when 'increment' then
        return to_jsonb(case when jsonb_typeof(cur) = 'number' then (cur #>> '{}')::numeric else 0 end
                        + (val ->> 'n')::numeric);
      when 'arrayUnion' then
        out := case when jsonb_typeof(cur) = 'array' then cur else '[]'::jsonb end;
        for e in select * from jsonb_array_elements(val -> 'v') loop
          if not exists (select 1 from jsonb_array_elements(out) x where x = e) then
            out := out || jsonb_build_array(e);
          end if;
        end loop;
        return out;
      when 'arrayRemove' then
        if jsonb_typeof(cur) <> 'array' or cur is null then return '[]'::jsonb; end if;
        select coalesce(jsonb_agg(x), '[]'::jsonb) into out
          from jsonb_array_elements(cur) x
         where not exists (select 1 from jsonb_array_elements(val -> 'v') r where r = x);
        return out;
      else
        raise exception 'fs:invalid-argument unknown op %', val ->> '__op';
    end case;
  end if;
  if public.fs_is_plain_map(val) then
    out := '{}'::jsonb;
    for k, v in select * from jsonb_each(val) loop
      if not public.fs_is_op(v, 'delete') then
        out := out || jsonb_build_object(k, public.fs_resolve(cur -> k, v));
      end if;
    end loop;
    return out;
  end if;
  return val;
end $$;

-- set(..., {merge:true}): deep-merge maps
create or replace function public.fs_merge(cur jsonb, val jsonb) returns jsonb
language plpgsql stable as $$
declare
  k text; v jsonb; c jsonb; out jsonb;
begin
  out := case when jsonb_typeof(cur) = 'object' then cur else '{}'::jsonb end;
  for k, v in select * from jsonb_each(val) loop
    c := out -> k;
    if public.fs_is_op(v, 'delete') then
      out := out - k;
    elsif public.fs_is_plain_map(v) and public.fs_is_plain_map(c) then
      out := out || jsonb_build_object(k, public.fs_merge(c, v));
    else
      out := out || jsonb_build_object(k, public.fs_resolve(c, v));
    end if;
  end loop;
  return out;
end $$;

-- set a value at a dotted path, creating intermediate maps
create or replace function public.fs_set_path(doc jsonb, path text[], val jsonb) returns jsonb
language plpgsql immutable as $$
begin
  if coalesce(array_length(path, 1), 0) = 0 then return val; end if;
  if doc is null or jsonb_typeof(doc) <> 'object' then doc := '{}'::jsonb; end if;
  return doc || jsonb_build_object(path[1], public.fs_set_path(doc -> path[1], path[2:], val));
end $$;

create or replace function public.fs_table(p_table text) returns text
language plpgsql stable as $$
declare t text;
begin
  select table_name into t from public.fs_collections where table_name = lower(p_table);
  if t is null then raise exception 'fs:unknown-collection %', p_table; end if;
  return t;
end $$;

-- ─── 6. Query RPC ───────────────────────────────────────────────────────────
-- p_parent NULL = collectionGroup query across all parents.
-- p_filters: [{"f":"role","op":"in","v":["admin","member"]}, ...]
-- p_orders:  [{"f":"createdAt","dir":"desc"}, ...]
create or replace function public.fs_query(
  p_table text, p_parent text, p_filters jsonb default '[]', p_orders jsonb default '[]', p_limit int default null)
returns table(parent_path text, id text, data jsonb, version bigint)
language plpgsql stable set search_path = public as $$
declare
  tbl text := public.fs_table(p_table);
  sql text;
  f jsonb; o jsonb; fld text; val text; ord text := '';
begin
  sql := format('select t.parent_path, t.id, t.data, t.version from public.%I t where true', tbl);
  if p_parent is not null then
    sql := sql || format(' and t.parent_path = %L', p_parent);
  end if;

  for f in select * from jsonb_array_elements(coalesce(p_filters, '[]')) loop
    fld := case when f->>'f' = '__name__' then 'to_jsonb(t.id)'
                else format('(t.data #> %L::text[])', string_to_array(f->>'f', '.')) end;
    val := format('%L::jsonb', (f->'v')::text);
    sql := sql || ' and ' || case f->>'op'
      when '=='  then format('%s = %s', fld, val)
      when '!='  then format('(%s is not null and %s <> %s)', fld, fld, val)
      when '<'   then format('(%s < %s and jsonb_typeof(%s) = jsonb_typeof(%s))', fld, val, fld, val)
      when '<='  then format('(%s <= %s and jsonb_typeof(%s) = jsonb_typeof(%s))', fld, val, fld, val)
      when '>'   then format('(%s > %s and jsonb_typeof(%s) = jsonb_typeof(%s))', fld, val, fld, val)
      when '>='  then format('(%s >= %s and jsonb_typeof(%s) = jsonb_typeof(%s))', fld, val, fld, val)
      when 'array-contains'     then format('(jsonb_typeof(%s) = ''array'' and exists (select 1 from jsonb_array_elements(%s) x where x = %s))', fld, fld, val)
      when 'array-contains-any' then format('(jsonb_typeof(%s) = ''array'' and exists (select 1 from jsonb_array_elements(%s) x, jsonb_array_elements(%s) y where x = y))', fld, fld, val)
      when 'in'     then format('exists (select 1 from jsonb_array_elements(%s) y where y = %s)', val, fld)
      when 'not-in' then format('(%s is not null and not exists (select 1 from jsonb_array_elements(%s) y where y = %s))', fld, val, fld)
      else null end;
    if sql is null then raise exception 'fs:invalid-argument unsupported operator %', f->>'op'; end if;
  end loop;

  for o in select * from jsonb_array_elements(coalesce(p_orders, '[]')) loop
    fld := case when o->>'f' = '__name__' then 'to_jsonb(t.id)'
                else format('(t.data #> %L::text[])', string_to_array(o->>'f', '.')) end;
    sql := sql || format(' and %s is not null', fld);  -- Firestore skips docs missing an orderBy field
    ord := ord || format('%s %s, ', fld, case when lower(coalesce(o->>'dir', 'asc')) = 'desc' then 'desc' else 'asc' end);
  end loop;
  sql := sql || ' order by ' || ord || 't.id asc';
  if p_limit is not null then sql := sql || format(' limit %s', p_limit::int); end if;

  return query execute sql;
end $$;

-- ─── 7. Commit RPC (writes, batches, transactions) ──────────────────────────
-- p_reads  (transactions only): [{"table","parent","id","version"}]; version null = must not exist
-- p_writes: [{"op":"create|set|merge|update|delete","table","parent","id","data"}]
create or replace function public.fs_commit(p_writes jsonb, p_reads jsonb default '[]')
returns jsonb
language plpgsql volatile set search_path = public as $$
declare
  r jsonb; w jsonb; tbl text; par text; did text;
  cur jsonb; cur_ver bigint; exists_ boolean; newdata jsonb;
  k text; v jsonb; path text[]; n int;
begin
  -- optimistic-concurrency check for transactions
  for r in select * from jsonb_array_elements(coalesce(p_reads, '[]')) loop
    tbl := public.fs_table(r->>'table');
    cur_ver := null;
    execute format('select version from public.%I where parent_path = $1 and id = $2', tbl)
      into cur_ver using coalesce(r->>'parent', ''), r->>'id';
    if cur_ver is distinct from (r->>'version')::bigint then
      raise exception 'fs:aborted' using errcode = '40001';
    end if;
  end loop;

  for w in select * from jsonb_array_elements(p_writes) loop
    tbl := public.fs_table(w->>'table');
    par := coalesce(w->>'parent', '');
    did := w->>'id';
    cur := null;
    execute format('select data from public.%I where parent_path = $1 and id = $2', tbl)
      into cur using par, did;
    exists_ := cur is not null;

    case w->>'op'
      when 'create' then
        if exists_ then raise exception 'fs:already-exists %/%', tbl, did; end if;
        execute format('insert into public.%I(parent_path, id, data) values ($1, $2, $3)', tbl)
          using par, did, coalesce(public.fs_resolve(null, w->'data'), '{}'::jsonb);
      when 'set', 'merge' then
        newdata := case when w->>'op' = 'merge' then public.fs_merge(cur, w->'data')
                        else coalesce(public.fs_resolve(null, w->'data'), '{}'::jsonb) end;
        if exists_ then
          execute format('update public.%I set data = $3 where parent_path = $1 and id = $2', tbl)
            using par, did, newdata;
          get diagnostics n = row_count;
          if n = 0 then raise exception 'fs:permission-denied' using errcode = '42501'; end if;
        else
          execute format('insert into public.%I(parent_path, id, data) values ($1, $2, $3)', tbl)
            using par, did, newdata;
        end if;
      when 'update' then
        if not exists_ then raise exception 'fs:not-found %/%', tbl, did; end if;
        newdata := cur;
        for k, v in select * from jsonb_each(w->'data') loop
          path := string_to_array(k, '.');
          if public.fs_is_op(v, 'delete') then
            newdata := newdata #- path;
          else
            newdata := public.fs_set_path(newdata, path, public.fs_resolve(newdata #> path, v));
          end if;
        end loop;
        execute format('update public.%I set data = $3 where parent_path = $1 and id = $2', tbl)
          using par, did, newdata;
        get diagnostics n = row_count;
        if n = 0 then raise exception 'fs:permission-denied' using errcode = '42501'; end if;
      when 'delete' then
        execute format('delete from public.%I where parent_path = $1 and id = $2', tbl) using par, did;
        get diagnostics n = row_count;
        if exists_ and n = 0 then raise exception 'fs:permission-denied' using errcode = '42501'; end if;
      else
        raise exception 'fs:invalid-argument unknown write op %', w->>'op';
    end case;
  end loop;

  return jsonb_build_object('ok', true, 'at', public.fs_now_ts());
end $$;

grant execute on function public.fs_query(text, text, jsonb, jsonb, int) to anon, authenticated;
grant execute on function public.fs_commit(jsonb, jsonb) to anon, authenticated;
grant execute on function public.app_uid() to anon, authenticated;

-- ─── 8. Keep-alive (called every 3 days by GitHub Actions) ──────────────────
create or replace function public.keepalive() returns text
language sql stable as $$ select 'ok ' || now()::text $$;
grant execute on function public.keepalive() to anon, authenticated;

-- ─── 9. Realtime (replaces onSnapshot for live profile + chat) ──────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.users;               exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.chatrooms__messages; exception when duplicate_object then null; end;
  end if;
end $$;

-- ─── 10. File storage (replaces Firebase Storage) ───────────────────────────
-- One public-read bucket, like Firebase download URLs. Paths used by the app:
-- notices/…, complaint-images/…, profile-pics/{uid}/…, committee/…
insert into storage.buckets (id, name, public) values ('files', 'files', true)
  on conflict (id) do nothing;

drop policy if exists "files: read"    on storage.objects;
create policy "files: read" on storage.objects for select to anon, authenticated using (bucket_id = 'files');
drop policy if exists "files: upload"  on storage.objects;
drop policy if exists "files: replace" on storage.objects;
drop policy if exists "files: delete"  on storage.objects;
create policy "files: upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'files'
  and ((storage.foldername(name))[1] <> 'profile-pics' or (storage.foldername(name))[2] = public.app_uid()));
create policy "files: replace" on storage.objects for update to authenticated using (
  bucket_id = 'files'
  and ((storage.foldername(name))[1] <> 'profile-pics' or (storage.foldername(name))[2] = public.app_uid()));
create policy "files: delete" on storage.objects for delete to authenticated using (
  bucket_id = 'files'
  and ((storage.foldername(name))[1] <> 'profile-pics' or (storage.foldername(name))[2] = public.app_uid() or public.is_admin_or_sub()));

-- ─── 11. Account self-deletion (Firebase deleteUser on the signed-in user) ──
create or replace function public.delete_own_account() returns void
language sql security definer set search_path = public, auth as $$
  delete from auth.users where id = auth.uid()
$$;
revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
