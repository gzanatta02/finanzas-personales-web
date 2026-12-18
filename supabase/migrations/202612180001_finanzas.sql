begin;

create schema if not exists finance_private;
revoke all on schema finance_private from public, anon, authenticated;

create table finance_private.spaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  shared boolean not null,
  revision integer not null default 0,
  snapshot jsonb not null default '{"accounts":[],"plans":[],"posted":{},"goals":[]}'
);
create unique index one_personal_space on finance_private.spaces (owner_id) where not shared;

create table finance_private.members (
  space_id uuid not null references finance_private.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (space_id, user_id)
);
create index member_spaces on finance_private.members (user_id, space_id);

create table finance_private.invites (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references finance_private.spaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  unique (space_id, email)
);
create index invite_recipients on finance_private.invites (email);

create table finance_private.administrators (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table finance_private.suspensions (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table finance_private.spaces enable row level security;
alter table finance_private.members enable row level security;
alter table finance_private.invites enable row level security;
alter table finance_private.administrators enable row level security;
alter table finance_private.suspensions enable row level security;
revoke all on all tables in schema finance_private from public, anon, authenticated;

create function finance_private.active_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null
  ) then
    raise exception using errcode = '42501', message = 'CONFIRM_EMAIL';
  end if;
  if exists (select 1 from finance_private.suspensions x where x.user_id = actor) then
    raise exception using errcode = '42501', message = 'ACCOUNT_SUSPENDED';
  end if;
  return actor;
end;
$$;

create function finance_private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := finance_private.active_user();
begin
  if not exists (select 1 from finance_private.administrators a where a.user_id = actor) then
    raise exception using errcode = '42501', message = 'ADMIN_REQUIRED';
  end if;
  return actor;
end;
$$;

create function public.finance_portal() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := finance_private.active_user();
begin
  insert into finance_private.spaces (owner_id, name, shared)
    values (actor, 'Personal', false) on conflict (owner_id) where not shared do nothing;
  return jsonb_build_object(
    'admin', exists (select 1 from finance_private.administrators a where a.user_id = actor),
    'spaces', coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'shared',s.shared,
        'owner',s.owner_id = actor,'revision',s.revision,'snapshot',s.snapshot) order by s.shared, s.name, s.id)
      from finance_private.spaces s
      where s.owner_id = actor or (s.shared and exists (
        select 1 from finance_private.members m where m.space_id = s.id and m.user_id = actor
      ))
    ), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id,'name',s.name,'from',u.email) order by s.name)
      from finance_private.invites i join finance_private.spaces s on s.id = i.space_id
      join auth.users u on u.id = s.owner_id
      where s.shared and i.email = (select lower(email) from auth.users where id = actor)
    ), '[]'::jsonb)
  );
end;
$$;

create function public.finance_save(space_id uuid, expected_revision integer, body jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := finance_private.active_user();
  target finance_private.spaces%rowtype;
begin
  if jsonb_typeof(body) is distinct from 'object' or
     jsonb_typeof(body->'accounts') is distinct from 'array' or
     jsonb_typeof(body->'plans') is distinct from 'array' or
     jsonb_typeof(body->'posted') is distinct from 'object' or
     jsonb_typeof(body->'goals') is distinct from 'array' or
     octet_length(body::text) > 3000000 then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT';
  end if;
  select * into target from finance_private.spaces s where s.id = finance_save.space_id for update;
  if not found or (target.owner_id <> actor and (not target.shared or not exists (
    select 1 from finance_private.members m where m.space_id = target.id and m.user_id = actor
  ))) then
    raise exception using errcode = '42501', message = 'SPACE_ACCESS_DENIED';
  end if;
  if target.revision is distinct from expected_revision then
    raise exception using errcode = '40001', message = 'STALE_SPACE';
  end if;
  update finance_private.spaces s set snapshot = body, revision = s.revision + 1
    where s.id = target.id returning revision into expected_revision;
  return expected_revision;
end;
$$;

create function public.finance_create_space(space_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := finance_private.active_user();
  result uuid;
begin
  insert into finance_private.spaces (owner_id,name,shared) values (actor,btrim(space_name),true)
    returning id into result;
  return result;
end;
$$;

create function public.finance_share_details(space_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := finance_private.active_user();
begin
  if not exists (select 1 from finance_private.spaces s
      where s.id = finance_share_details.space_id and s.owner_id = actor and s.shared) then
    raise exception using errcode = '42501', message = 'SPACE_ACCESS_DENIED';
  end if;
  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id',u.id,'email',u.email) order by u.email)
      from finance_private.members m join auth.users u on u.id = m.user_id
      where m.space_id = finance_share_details.space_id
    ), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id,'email',i.email) order by i.email)
      from finance_private.invites i where i.space_id = finance_share_details.space_id
    ), '[]'::jsonb)
  );
end;
$$;

create function public.finance_invite(space_id uuid, recipient text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := finance_private.active_user();
  address text := lower(btrim(recipient));
begin
  perform 1 from finance_private.spaces s
    where s.id = finance_invite.space_id and s.owner_id = actor and s.shared for update;
  if not found then
    raise exception using errcode = '42501', message = 'SPACE_ACCESS_DENIED';
  end if;
  if address is null or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(address) > 254 then
    raise exception using errcode = '22023', message = 'INVALID_EMAIL';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) = address and
    (u.id = actor or exists (select 1 from finance_private.members m
      where m.space_id = finance_invite.space_id and m.user_id = u.id))) then
    return;
  end if;
  insert into finance_private.invites (space_id,email) values (finance_invite.space_id,address)
    on conflict on constraint invites_space_id_email_key do nothing;
end;
$$;

create function public.finance_answer_invite(invite_id uuid, accept_invite boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := finance_private.active_user();
  target uuid;
begin
  select i.space_id into target from finance_private.invites i
    where i.id = invite_id and i.email = (select lower(email) from auth.users where id = actor);
  if not found then
    raise exception using errcode = '42501', message = 'INVITE_UNAVAILABLE';
  end if;
  perform 1 from finance_private.spaces s where s.id = target and s.shared for update;
  if not found then
    raise exception using errcode = '42501', message = 'INVITE_UNAVAILABLE';
  end if;
  delete from finance_private.invites i where i.id = invite_id and i.space_id = target
    and i.email = (select lower(email) from auth.users where id = actor);
  if not found then
    raise exception using errcode = '42501', message = 'INVITE_UNAVAILABLE';
  end if;
  if accept_invite then
    insert into finance_private.members (space_id,user_id) values (target,actor) on conflict do nothing;
    return target;
  end if;
  return null;
end;
$$;

create function public.finance_revoke(space_id uuid, entry_id uuid, is_invite boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := finance_private.active_user();
  owner_id uuid;
begin
  select s.owner_id into owner_id from finance_private.spaces s where s.id = finance_revoke.space_id
    and s.shared for update;
  if owner_id is null or (owner_id <> actor and (is_invite is not false or entry_id is distinct from actor)) then
    raise exception using errcode = '42501', message = 'SPACE_ACCESS_DENIED';
  end if;
  if is_invite then
    delete from finance_private.invites i where i.space_id = finance_revoke.space_id and i.id = entry_id;
  else
    delete from finance_private.members m where m.space_id = finance_revoke.space_id and m.user_id = entry_id;
  end if;
end;
$$;

create function public.finance_admin_users(offset_rows integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform finance_private.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(result)) from (
    select u.id, u.email, u.email_confirmed_at is not null as confirmed,
      a.user_id is not null as admin, x.user_id is not null as suspended
    from auth.users u
    left join finance_private.administrators a on a.user_id = u.id
    left join finance_private.suspensions x on x.user_id = u.id
    order by u.created_at desc, u.id
    limit 50 offset greatest(offset_rows,0)
  ) result),'[]'::jsonb);
end;
$$;

create function public.finance_admin_suspend(target_id uuid, should_suspend boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform finance_private.require_admin();
  if exists (select 1 from finance_private.administrators a where a.user_id = target_id) then
    raise exception using errcode = '42501', message = 'ADMIN_PROTECTED';
  end if;
  if should_suspend then
    insert into finance_private.suspensions (user_id) values (target_id) on conflict do nothing;
  else
    delete from finance_private.suspensions x where x.user_id = target_id;
  end if;
end;
$$;

revoke all on all functions in schema finance_private from public, anon, authenticated;
revoke all on function public.finance_portal(), public.finance_save(uuid,integer,jsonb),
  public.finance_create_space(text), public.finance_share_details(uuid), public.finance_invite(uuid,text),
  public.finance_answer_invite(uuid,boolean), public.finance_revoke(uuid,uuid,boolean),
  public.finance_admin_users(integer), public.finance_admin_suspend(uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.finance_portal(), public.finance_save(uuid,integer,jsonb),
  public.finance_create_space(text), public.finance_share_details(uuid), public.finance_invite(uuid,text),
  public.finance_answer_invite(uuid,boolean), public.finance_revoke(uuid,uuid,boolean),
  public.finance_admin_users(integer), public.finance_admin_suspend(uuid,boolean) to authenticated;

commit;
