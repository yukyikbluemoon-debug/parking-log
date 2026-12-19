-- parking-log R2.0 : ฐานข้อมูลซิงก์หลายเครื่อง (Supabase / Postgres)
-- หลักการ: ตารางทั้งหมดปิดสิทธิ์ (RLS, ไม่มี policy) แอปเรียกผ่านฟังก์ชัน (RPC) เท่านั้น
-- ทุกฟังก์ชันตรวจ token ของเครื่อง + บทบาท (in/out) + โหมดผู้ดูแลตู้ (PIN) ฝั่งเซิร์ฟเวอร์

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

-- ---------------------------------------------------------------- tables
create table if not exists public.lots (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin_hash text not null,
  recovery_hash text not null unique,
  pin_fails int not null default 0,
  pin_locked_until timestamptz,
  settings jsonb not null default '{"rate":20,"free":15,"ded":false,"proj":"","appr":"","slipT":"ใบเสร็จรับเงิน","slipF":"** ขอบคุณที่ใช้บริการ **"}'::jsonb,
  staff jsonb not null default '[]'::jsonb,
  dev_seq int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.lots(id) on delete cascade,
  name text not null,
  role text not null check (role in ('in','out','both')),
  code text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_seen timestamptz,
  admin_until timestamptz,
  paired_by uuid
);
create index if not exists devices_lot on public.devices(lot_id);

create table if not exists public.pairings (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.lots(id) on delete cascade,
  role text not null check (role in ('in','out')),
  name text not null,
  temp_hours int,
  code_hash text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_device uuid
);

create table if not exists public.records (
  id uuid primary key,
  lot_id uuid not null references public.lots(id) on delete cascade,
  plate text not null,
  tin text not null,
  tout text,
  sec int, hrs int, rate int, free int, ded boolean, fee int,
  slip_no text,
  flag text,
  in_dev uuid, in_staff text,
  out_dev uuid, out_staff text,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);
create index if not exists records_lot_upd on public.records(lot_id, updated_at);
create index if not exists records_lot_in on public.records(lot_id, tin);

create table if not exists public.audit (
  id bigserial primary key,
  lot_id uuid not null,
  at timestamptz not null default now(),
  dev_id uuid, dev_name text, staff text,
  action text not null,
  rec_id uuid, plate text,
  before jsonb, after jsonb
);
create index if not exists audit_lot on public.audit(lot_id, id desc);

alter table public.lots enable row level security;
alter table public.devices enable row level security;
alter table public.pairings enable row level security;
alter table public.records enable row level security;
alter table public.audit enable row level security;
revoke all on public.lots, public.devices, public.pairings, public.records, public.audit from public, anon, authenticated;
revoke all on sequence public.audit_id_seq from public, anon, authenticated;

create or replace function app_private.touch() returns trigger language plpgsql as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
create or replace trigger records_touch before insert or update on public.records
  for each row execute function app_private.touch();

-- ---------------------------------------------------------------- helpers (ไม่เปิดให้เรียกจากภายนอก)
create or replace function app_private._bkk() returns timestamp language sql stable
as $$ select date_trunc('second', now() at time zone 'Asia/Bangkok') $$;

create or replace function app_private._ts(t text) returns timestamp language sql stable
as $$ select to_timestamp(t, 'YYYY/MM/DD HH24:MI:SS')::timestamp $$;

create or replace function app_private._fmt(t timestamp) returns text language sql immutable
as $$ select to_char(t, 'YYYY/MM/DD HH24:MI:SS') $$;

-- แก้เวลาตามนาฬิกามือถือที่เพี้ยน: เวลาเซิร์ฟเวอร์ - เวลาเครื่อง ณ ตอนส่ง (manual = ผู้ดูแลพิมพ์เอง ไม่แก้)
create or replace function app_private._corr(p_t text, p_client_now text, p_manual boolean) returns text
language plpgsql stable as $$
begin
  if p_t is null or p_t = '' then return app_private._fmt(app_private._bkk()); end if;
  if coalesce(p_manual, false) or p_client_now is null or p_client_now = '' then
    return app_private._fmt(app_private._ts(p_t));
  end if;
  return app_private._fmt(app_private._ts(p_t) + (app_private._bkk() - app_private._ts(p_client_now)));
end $$;

create or replace function app_private._pk(p text) returns text language sql immutable
as $$ select regexp_replace(upper(coalesce(p, '')), '\s', '', 'g') $$;

-- สูตรเดียวกับแอป: <= ฟรี → 0 ; ไม่งั้น ceil((วินาที - (หักฟรี? ฟรี*60 : 0))/3600) * ราคา
create or replace function app_private._calc(p_sec int, p_rate int, p_free int, p_ded boolean,
                                             out hrs int, out fee int) language plpgsql immutable as $$
begin
  if p_sec <= p_free * 60 then hrs := 0; fee := 0; return; end if;
  hrs := ceil((p_sec - case when p_ded then p_free * 60 else 0 end) / 3600.0)::int;
  fee := hrs * p_rate;
end $$;

create or replace function app_private._rj(r public.records) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', r.id, 'plate', r.plate, 'in', r.tin, 'out', r.tout,
    'sec', r.sec, 'hrs', r.hrs, 'rate', r.rate, 'free', r.free,
    'ded', case when r.ded is null then null when r.ded then 1 else 0 end,
    'fee', r.fee, 'slip', r.slip_no, 'flag', r.flag,
    'inDev', r.in_dev, 'inStaff', r.in_staff, 'outDev', r.out_dev, 'outStaff', r.out_staff,
    'del', case when r.deleted then true else null end,
    'upd', to_char(r.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )) $$;

create or replace function app_private._tok(p_token text) returns public.devices
language plpgsql security definer set search_path = public, extensions as $$
declare d public.devices;
begin
  select * into d from public.devices
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then raise exception 'unauthorized' using errcode = '28000'; end if;
  update public.devices set last_seen = now() where id = d.id;
  return d;
end $$;

create or replace function app_private._adm(d public.devices) returns boolean language sql stable
as $$ select d.admin_until is not null and d.admin_until > now() $$;

create or replace function app_private._need_admin(d public.devices) returns void language plpgsql stable as $$
begin if not app_private._adm(d) then raise exception 'need_admin' using errcode = '42501'; end if; end $$;

create or replace function app_private._aud(d public.devices, p_staff text, p_action text, p_rec uuid, p_plate text,
                                            p_before jsonb, p_after jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit(lot_id, dev_id, dev_name, staff, action, rec_id, plate, before, after)
  values (d.lot_id, d.id, d.name, left(p_staff, 40), p_action, p_rec, p_plate, p_before, p_after) $$;

create or replace function app_private._plate(p text) returns text language plpgsql immutable as $$
declare v text := btrim(coalesce(p, ''));
begin
  if length(v) < 1 or length(v) > 20 then raise exception 'bad_plate' using errcode = '22023'; end if;
  return v;
end $$;

-- ---------------------------------------------------------------- ตั้งค่าลาน / PIN
create or replace function public.create_lot(p_name text, p_pin text, p_device_name text default 'ตู้เก็บเงิน')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_lot uuid; v_rec text; v_tok text; v_dev uuid;
begin
  if p_name is null or btrim(p_name) = '' or length(p_name) > 60 then raise exception 'bad_name' using errcode = '22023'; end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'bad_pin_format' using errcode = '22023'; end if;
  v_rec := upper(encode(gen_random_bytes(8), 'hex'));
  v_tok := encode(gen_random_bytes(24), 'hex');
  insert into lots(name, pin_hash, recovery_hash, dev_seq)
  values (btrim(p_name), crypt(p_pin, gen_salt('bf')), encode(digest(v_rec, 'sha256'), 'hex'), 1)
  returning id into v_lot;
  insert into devices(lot_id, name, role, code, token_hash)
  values (v_lot, left(coalesce(nullif(btrim(p_device_name), ''), 'ตู้เก็บเงิน'), 40), 'both', 'D1', encode(digest(v_tok, 'sha256'), 'hex'))
  returning id into v_dev;
  return jsonb_build_object('ok', true, 'lot_id', v_lot, 'lot_name', btrim(p_name), 'recovery', v_rec,
                            'token', v_tok, 'device_id', v_dev, 'code', 'D1', 'role', 'both');
end $$;

create or replace function public.admin_unlock(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare d devices; l lots; v_until timestamptz;
begin
  d := app_private._tok(p_token);
  select * into l from lots where id = d.lot_id for update;
  if l.pin_locked_until is not null and l.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'err', 'locked', 'until', l.pin_locked_until);
  end if;
  if crypt(coalesce(p_pin, ''), l.pin_hash) = l.pin_hash then
    v_until := now() + interval '6 minutes';
    update lots set pin_fails = 0, pin_locked_until = null where id = l.id;
    update devices set admin_until = v_until where id = d.id;
    return jsonb_build_object('ok', true, 'until', v_until);
  end if;
  if l.pin_fails + 1 >= 5 then
    update lots set pin_fails = 0, pin_locked_until = now() + interval '10 minutes' where id = l.id;
    return jsonb_build_object('ok', false, 'err', 'locked', 'until', now() + interval '10 minutes');
  end if;
  update lots set pin_fails = pin_fails + 1 where id = l.id;
  return jsonb_build_object('ok', false, 'err', 'bad_pin', 'left', 5 - (l.pin_fails + 1));
end $$;

create or replace function public.admin_touch(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices;
begin
  d := app_private._tok(p_token);
  if not app_private._adm(d) then return jsonb_build_object('ok', false, 'err', 'not_admin'); end if;
  update devices set admin_until = now() + interval '6 minutes' where id = d.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_lock(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices;
begin
  d := app_private._tok(p_token);
  update devices set admin_until = null where id = d.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.change_pin(p_token text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare d devices;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  if p_new_pin !~ '^[0-9]{4,8}$' then raise exception 'bad_pin_format' using errcode = '22023'; end if;
  update lots set pin_hash = crypt(p_new_pin, gen_salt('bf')) where id = d.lot_id;
  perform app_private._aud(d, null, 'change_pin', null, null, null, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.reset_pin(p_recovery text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  if p_new_pin !~ '^[0-9]{4,8}$' then raise exception 'bad_pin_format' using errcode = '22023'; end if;
  select id into v_id from lots
   where recovery_hash = encode(digest(upper(regexp_replace(coalesce(p_recovery, ''), '[^0-9A-Za-z]', '', 'g')), 'sha256'), 'hex');
  if v_id is null then return jsonb_build_object('ok', false, 'err', 'bad_recovery'); end if;
  update lots set pin_hash = crypt(p_new_pin, gen_salt('bf')), pin_fails = 0, pin_locked_until = null where id = v_id;
  update devices set admin_until = null where lot_id = v_id;
  insert into audit(lot_id, action, staff) values (v_id, 'reset_pin', 'รหัสกู้คืน');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- เครื่อง / QR
create or replace function public.me(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; l lots;
begin
  d := app_private._tok(p_token);
  select * into l from lots where id = d.lot_id;
  return jsonb_build_object('ok', true,
    'device', jsonb_build_object('id', d.id, 'name', d.name, 'role', d.role, 'code', d.code, 'expires_at', d.expires_at),
    'lot', jsonb_build_object('id', l.id, 'name', l.name),
    'admin', app_private._adm(d), 'admin_until', d.admin_until,
    'now', app_private._fmt(app_private._bkk()),
    'settings', l.settings, 'staff', l.staff);
end $$;

create or replace function public.create_pairing(p_token text, p_role text, p_name text, p_temp_hours int default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d devices; v_code text; v_exp timestamptz := now() + interval '5 minutes';
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  if p_role not in ('in', 'out') then raise exception 'bad_role' using errcode = '22023'; end if;
  if p_temp_hours is not null and (p_temp_hours < 1 or p_temp_hours > 48) then raise exception 'bad_hours' using errcode = '22023'; end if;
  v_code := encode(gen_random_bytes(16), 'hex');
  insert into pairings(lot_id, role, name, temp_hours, code_hash, created_by, expires_at)
  values (d.lot_id, p_role, left(coalesce(nullif(btrim(p_name), ''), case p_role when 'in' then 'ขาเข้า' else 'ขาออก' end), 40),
          p_temp_hours, encode(digest(v_code, 'sha256'), 'hex'), d.id, v_exp);
  perform app_private._aud(d, null, 'create_pairing', null, null, null,
          jsonb_build_object('role', p_role, 'name', p_name, 'temp_hours', p_temp_hours));
  return jsonb_build_object('ok', true, 'code', v_code, 'expires_at', v_exp);
end $$;

create or replace function public.redeem_pairing(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare pr pairings; v_tok text; v_dev uuid; v_seq int; v_exp timestamptz; l lots;
begin
  update pairings set used_at = now()
   where code_hash = encode(digest(coalesce(p_code, ''), 'sha256'), 'hex') and used_at is null and expires_at > now()
   returning * into pr;
  if not found then return jsonb_build_object('ok', false, 'err', 'invalid_or_used'); end if;
  update lots set dev_seq = dev_seq + 1 where id = pr.lot_id returning dev_seq into v_seq;
  v_tok := encode(gen_random_bytes(24), 'hex');
  v_exp := case when pr.temp_hours is null then null else now() + make_interval(hours => pr.temp_hours) end;
  insert into devices(lot_id, name, role, code, token_hash, expires_at, paired_by)
  values (pr.lot_id, pr.name, pr.role, 'D' || v_seq, encode(digest(v_tok, 'sha256'), 'hex'), v_exp, pr.created_by)
  returning id into v_dev;
  update pairings set used_device = v_dev where id = pr.id;
  select * into l from lots where id = pr.lot_id;
  return jsonb_build_object('ok', true, 'token', v_tok, 'device_id', v_dev, 'code', 'D' || v_seq, 'role', pr.role,
                            'name', pr.name, 'expires_at', v_exp, 'lot_id', l.id, 'lot_name', l.name);
end $$;

create or replace function public.list_devices(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role, 'code', x.code,
            'created_at', x.created_at, 'expires_at', x.expires_at, 'revoked_at', x.revoked_at,
            'last_seen', x.last_seen, 'me', x.id = d.id) order by x.created_at desc)
     from devices x where x.lot_id = d.lot_id and x.created_at > now() - interval '60 days'), '[]'::jsonb);
end $$;

create or replace function public.revoke_device(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; x devices;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  if p_id = d.id then return jsonb_build_object('ok', false, 'err', 'self'); end if;
  update devices set revoked_at = now(), admin_until = null where id = p_id and lot_id = d.lot_id and revoked_at is null returning * into x;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  perform app_private._aud(d, null, 'revoke_device', null, null, jsonb_build_object('name', x.name, 'role', x.role, 'code', x.code), null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.extend_device(p_token text, p_id uuid, p_hours int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; x devices;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  if p_hours < 1 or p_hours > 48 then raise exception 'bad_hours' using errcode = '22023'; end if;
  update devices set expires_at = now() + make_interval(hours => p_hours)
   where id = p_id and lot_id = d.lot_id and revoked_at is null and expires_at is not null returning * into x;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  perform app_private._aud(d, null, 'extend_device', null, null, null, jsonb_build_object('name', x.name, 'hours', p_hours));
  return jsonb_build_object('ok', true, 'expires_at', x.expires_at);
end $$;

create or replace function public.set_settings(p_token text, p_settings jsonb, p_staff jsonb default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; l lots; v_new jsonb; k text; v_staff jsonb;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  select * into l from lots where id = d.lot_id for update;
  v_new := l.settings;
  for k in select jsonb_object_keys(coalesce(p_settings, '{}'::jsonb)) loop
    if k not in ('rate', 'free', 'ded', 'proj', 'appr', 'slipT', 'slipF') then continue; end if;
    v_new := jsonb_set(v_new, array[k], p_settings->k);
  end loop;
  if (v_new->>'rate')::int < 0 or (v_new->>'rate')::int > 100000 or (v_new->>'free')::int < 0 or (v_new->>'free')::int > 1440 then
    raise exception 'bad_settings' using errcode = '22023';
  end if;
  v_staff := l.staff;
  if p_staff is not null then
    if jsonb_typeof(p_staff) <> 'array' or jsonb_array_length(p_staff) > 50 then raise exception 'bad_staff' using errcode = '22023'; end if;
    select coalesce(jsonb_agg(to_jsonb(left(btrim(x), 40))), '[]'::jsonb) into v_staff
      from jsonb_array_elements_text(p_staff) x where btrim(x) <> '';
  end if;
  update lots set settings = v_new, staff = v_staff, name = coalesce(nullif(btrim(p_name), ''), name) where id = l.id;
  perform app_private._aud(d, null, 'set_settings', null, null,
          jsonb_build_object('settings', l.settings, 'staff', l.staff, 'name', l.name),
          jsonb_build_object('settings', v_new, 'staff', v_staff, 'name', coalesce(nullif(btrim(p_name), ''), l.name)));
  return jsonb_build_object('ok', true, 'settings', v_new, 'staff', v_staff);
end $$;

-- ---------------------------------------------------------------- ซิงก์
create or replace function public.sync(p_token text, p_since timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; l lots; v_adm boolean; v_recs jsonb; v_n int; v_cut_in text; v_cut_out text;
begin
  d := app_private._tok(p_token);
  v_adm := app_private._adm(d);
  select * into l from lots where id = d.lot_id;
  v_cut_in := app_private._fmt(app_private._bkk() - interval '24 hours');
  v_cut_out := app_private._fmt(app_private._bkk() - interval '3 days');
  with q as (
    select * from records r
     where r.lot_id = d.lot_id
       and ((p_since is null and not r.deleted) or (p_since is not null and r.updated_at > p_since))
       and (v_adm
            or (d.role = 'in' and r.in_dev = d.id and r.tin >= v_cut_in)
            or (d.role in ('out','both') and (r.tout is null or r.tout >= v_cut_out)))
     order by r.updated_at limit 2000)
  select coalesce(jsonb_agg(app_private._rj(q) order by q.updated_at), '[]'::jsonb), count(*) into v_recs, v_n from q;
  return jsonb_build_object('ok', true, 'now', app_private._fmt(app_private._bkk()), 'srv', now(),
    'more', v_n >= 2000, 'records', v_recs, 'settings', l.settings, 'staff', l.staff, 'lot_name', l.name,
    'device', jsonb_build_object('id', d.id, 'name', d.name, 'role', d.role, 'code', d.code, 'expires_at', d.expires_at),
    'admin', v_adm, 'admin_until', d.admin_until);
end $$;

-- ---------------------------------------------------------------- รายการรถ
create or replace function public.rec_add_in(p_token text, p_id uuid, p_plate text, p_tin text default null,
    p_client_now text default null, p_manual boolean default false, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; v_plate text; v_tin text; v_manual boolean;
begin
  d := app_private._tok(p_token);
  if d.role not in ('in','both') and not app_private._adm(d) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from records where id = p_id and lot_id = d.lot_id;
  if found then return jsonb_build_object('ok', true, 'rec', app_private._rj(r), 'dup_id', true); end if;
  v_plate := app_private._plate(p_plate);
  v_manual := coalesce(p_manual, false) and app_private._adm(d);
  v_tin := app_private._corr(p_tin, p_client_now, v_manual);
  select * into r from records
   where lot_id = d.lot_id and not deleted and tout is null and app_private._pk(plate) = app_private._pk(v_plate) limit 1;
  if found then return jsonb_build_object('ok', false, 'err', 'dup', 'rec', app_private._rj(r)); end if;
  insert into records(id, lot_id, plate, tin, in_dev, in_staff)
  values (p_id, d.lot_id, v_plate, v_tin, d.id, left(p_staff, 40)) returning * into r;
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

create or replace function public.rec_fix_plate(p_token text, p_id uuid, p_plate text, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; v_plate text; v_old text;
begin
  d := app_private._tok(p_token);
  v_plate := app_private._plate(p_plate);
  select * into r from records where id = p_id and lot_id = d.lot_id and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  if not app_private._adm(d) then
    if d.role = 'in' and not (r.in_dev = d.id and r.tout is null) then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  v_old := r.plate;
  if v_old = v_plate then return jsonb_build_object('ok', true, 'rec', app_private._rj(r)); end if;
  update records set plate = v_plate where id = r.id returning * into r;
  perform app_private._aud(d, p_staff, 'fix_plate', r.id, v_plate, jsonb_build_object('plate', v_old), jsonb_build_object('plate', v_plate));
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

-- ออก: ถ้าไม่มีรายการ (id ใหม่) ต้องส่ง plate + tin เอง -> สร้างรายการติดป้าย "manual"
create or replace function public.rec_exit(p_token text, p_id uuid, p_client_now text default null, p_tout text default null,
    p_manual boolean default false, p_staff text default null, p_slip_no text default null,
    p_plate text default null, p_tin text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; l lots; v_tout text; v_sec int; c record; v_adm boolean; v_new boolean := false;
begin
  d := app_private._tok(p_token);
  v_adm := app_private._adm(d);
  if d.role not in ('out','both') and not v_adm then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from lots where id = d.lot_id;
  select * into r from records where id = p_id and lot_id = d.lot_id for update;
  if not found then
    if p_plate is null or p_tin is null then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
    insert into records(id, lot_id, plate, tin, flag, in_dev, in_staff)
    values (p_id, d.lot_id, app_private._plate(p_plate), app_private._fmt(app_private._ts(p_tin)), 'manual', null, left(p_staff, 40))
    returning * into r;
    v_new := true;
  elsif r.deleted then
    return jsonb_build_object('ok', false, 'err', 'deleted');
  elsif r.tout is not null then
    return jsonb_build_object('ok', false, 'err', 'already_exited', 'rec', app_private._rj(r));
  end if;
  v_tout := app_private._corr(p_tout, p_client_now, coalesce(p_manual, false) and v_adm);
  v_sec := extract(epoch from (app_private._ts(v_tout) - app_private._ts(r.tin)))::int;
  if v_sec < 0 then raise exception 'bad_time' using errcode = '22023'; end if;
  select * into c from app_private._calc(v_sec, (l.settings->>'rate')::int, (l.settings->>'free')::int, coalesce((l.settings->>'ded')::boolean, false));
  update records set tout = v_tout, sec = v_sec, hrs = c.hrs, fee = c.fee,
         rate = (l.settings->>'rate')::int, free = (l.settings->>'free')::int,
         ded = coalesce((l.settings->>'ded')::boolean, false),
         slip_no = left(p_slip_no, 40), out_dev = d.id, out_staff = left(p_staff, 40)
   where id = r.id returning * into r;
  if v_new then
    perform app_private._aud(d, p_staff, 'manual_exit', r.id, r.plate, null, app_private._rj(r));
  end if;
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

create or replace function public.rec_admin_update(p_token text, p_id uuid, p_patch jsonb, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; b jsonb; v_in text; v_out text; v_sec int; c record;
        v_rate int; v_free int; v_ded boolean; v_fee int; v_plate text;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  select * into r from records where id = p_id and lot_id = d.lot_id for update;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  b := app_private._rj(r);
  v_plate := case when p_patch ? 'plate' then app_private._plate(p_patch->>'plate') else r.plate end;
  v_in := case when p_patch ? 'in' then app_private._fmt(app_private._ts(p_patch->>'in')) else r.tin end;
  v_out := case when p_patch ? 'out' then nullif(app_private._fmt(app_private._ts(nullif(p_patch->>'out', ''))), '') else r.tout end;
  v_rate := coalesce((p_patch->>'rate')::int, r.rate, 0);
  v_free := coalesce((p_patch->>'free')::int, r.free, 0);
  v_ded := coalesce((p_patch->>'ded')::int = 1, r.ded, false);
  if v_out is not null then
    v_sec := extract(epoch from (app_private._ts(v_out) - app_private._ts(v_in)))::int;
    if v_sec < 0 then raise exception 'bad_time' using errcode = '22023'; end if;
    select * into c from app_private._calc(v_sec, v_rate, v_free, v_ded);
    v_fee := coalesce((p_patch->>'fee')::int, c.fee);
    update records set plate = v_plate, tin = v_in, tout = v_out, sec = v_sec, hrs = c.hrs, fee = v_fee,
           rate = v_rate, free = v_free, ded = v_ded where id = r.id returning * into r;
  else
    update records set plate = v_plate, tin = v_in, tout = null, sec = null, hrs = null, fee = null,
           rate = null, free = null, ded = null, slip_no = null, out_dev = null, out_staff = null
     where id = r.id returning * into r;
  end if;
  perform app_private._aud(d, p_staff, 'edit', r.id, r.plate, b, app_private._rj(r));
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

create or replace function public.rec_undo_exit(p_token text, p_id uuid, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; b jsonb;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  select * into r from records where id = p_id and lot_id = d.lot_id and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  if r.tout is null then return jsonb_build_object('ok', true, 'rec', app_private._rj(r)); end if;
  b := app_private._rj(r);
  update records set tout = null, sec = null, hrs = null, fee = null, rate = null, free = null, ded = null,
         slip_no = null, out_dev = null, out_staff = null where id = r.id returning * into r;
  perform app_private._aud(d, p_staff, 'undo_exit', r.id, r.plate, b, app_private._rj(r));
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

create or replace function public.rec_delete(p_token text, p_id uuid, p_staff text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices; r records; b jsonb;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  select * into r from records where id = p_id and lot_id = d.lot_id and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'err', 'not_found'); end if;
  b := app_private._rj(r);
  update records set deleted = true where id = r.id returning * into r;
  perform app_private._aud(d, p_staff, 'delete', r.id, r.plate, b, null);
  return jsonb_build_object('ok', true, 'rec', app_private._rj(r));
end $$;

create or replace function public.rec_import(p_token text, p_recs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; e jsonb; v_n int := 0; v_skip int := 0; v_plate text; v_in text; v_out text;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  if jsonb_typeof(p_recs) <> 'array' or jsonb_array_length(p_recs) > 5000 then raise exception 'bad_import' using errcode = '22023'; end if;
  for e in select * from jsonb_array_elements(p_recs) loop
    begin
      v_plate := app_private._plate(e->>'plate');
      v_in := app_private._fmt(app_private._ts(e->>'in'));
      v_out := nullif(app_private._fmt(app_private._ts(nullif(e->>'out', ''))), '');
    exception when others then v_skip := v_skip + 1; continue;
    end;
    if exists (select 1 from records where lot_id = d.lot_id and not deleted and tin = v_in and app_private._pk(plate) = app_private._pk(v_plate)) then
      v_skip := v_skip + 1; continue;
    end if;
    insert into records(id, lot_id, plate, tin, tout, sec, hrs, rate, free, ded, fee, slip_no, flag, in_staff)
    values (gen_random_uuid(), d.lot_id, v_plate, v_in, v_out,
            nullif(e->>'sec', '')::int, nullif(e->>'hrs', '')::int, nullif(e->>'rate', '')::int, nullif(e->>'free', '')::int,
            case when v_out is null then null else coalesce((e->>'ded')::int = 1, false) end,
            nullif(e->>'fee', '')::int, nullif(e->>'slip', ''), 'import', 'นำเข้า');
    v_n := v_n + 1;
  end loop;
  perform app_private._aud(d, null, 'import', null, null, null, jsonb_build_object('added', v_n, 'skipped', v_skip));
  return jsonb_build_object('ok', true, 'added', v_n, 'skipped', v_skip);
end $$;

create or replace function public.audit_list(p_token text, p_limit int default 100, p_before bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d devices;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from (
      select id, at, dev_name, staff, action, rec_id, plate, before, after from audit
       where lot_id = d.lot_id and (p_before is null or id < p_before)
       order by id desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) a), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- สิทธิ์เรียกฟังก์ชัน
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (
              'create_lot','admin_unlock','admin_touch','admin_lock','change_pin','reset_pin','me','create_pairing',
              'redeem_pairing','list_devices','revoke_device','extend_device','set_settings','sync','rec_add_in',
              'rec_fix_plate','rec_exit','rec_admin_update','rec_undo_exit','rec_delete','rec_import','audit_list')
  loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

-- R2.1: ล้างรายการทั้งหมดของลาน (ผู้ดูแลตู้เท่านั้น) — ลบแบบ soft-delete เพื่อให้ทุกเครื่องซิงก์แล้วหายตาม; เครื่อง/ตั้งค่า/ประวัติยังอยู่
create or replace function public.lot_reset(p_token text, p_staff text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d devices; n int;
begin
  d := app_private._tok(p_token);
  perform app_private._need_admin(d);
  update records set deleted = true where lot_id = d.lot_id and not deleted;
  get diagnostics n = row_count;
  perform app_private._aud(d, p_staff, 'reset', null, null, jsonb_build_object('records', n), null);
  return jsonb_build_object('ok', true, 'deleted', n);
end $$;
revoke execute on function public.lot_reset(text, text) from public;
grant execute on function public.lot_reset(text, text) to anon, authenticated;

-- R2.7: บทบาท 'both' (เข้า+ออก) สำหรับเครื่องหลัก
alter table public.devices drop constraint if exists devices_role_check;
alter table public.devices add constraint devices_role_check check (role in ('in','out','both'));
