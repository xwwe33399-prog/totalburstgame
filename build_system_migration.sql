-- Persistent shared wooden construction, health/repair and server clock.
create table if not exists public.player_builds (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('wall', 'floor', 'ramp')),
  x real not null check (x between -2000 and 2000),
  y real not null check (y between -500 and 1000),
  z real not null check (z between -2000 and 2000),
  yaw real not null default 0,
  health smallint not null default 150 check (health between 0 and 150),
  parent_id uuid references public.player_builds(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  repair_amount smallint,
  repair_complete_at timestamptz,
  check ((repair_amount is null) = (repair_complete_at is null))
);
create index if not exists player_builds_created_by_at_idx on public.player_builds(created_by, created_at desc);
create index if not exists player_builds_parent_idx on public.player_builds(parent_id) where parent_id is not null;
create table if not exists public.player_build_placements (
  id bigint generated always as identity primary key,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists player_build_placements_owner_time_idx on public.player_build_placements(created_by, created_at desc);
alter table public.player_build_placements enable row level security;
revoke all on public.player_build_placements from public, anon, authenticated;
alter table public.player_builds enable row level security;
drop policy if exists player_builds_read_all on public.player_builds;
create policy player_builds_read_all on public.player_builds for select to authenticated using (true);
revoke all on public.player_builds from anon, authenticated;
grant select on public.player_builds to authenticated;
alter table public.player_builds replica identity full;

create or replace function public.get_game_world_time()
returns timestamptz language sql stable set search_path = '' as $$
  select clock_timestamp();
$$;
revoke all on function public.get_game_world_time() from public;
grant execute on function public.get_game_world_time() to anon, authenticated;

create or replace function public.place_player_build(
  p_kind text, p_x real, p_y real, p_z real, p_yaw real, p_parent_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_row public.player_builds;
  v_used integer;
  v_reset timestamptz;
begin
  if v_user is null then raise exception 'Sign in required'; end if;
  if p_kind not in ('wall', 'floor', 'ramp') then raise exception 'Unknown build type'; end if;
  if p_x is null or p_y is null or p_z is null or p_yaw is null
    or p_x not between -2000 and 2000 or p_y not between -500 and 1000 or p_z not between -2000 and 2000
    or abs(p_yaw) > 1000 then raise exception 'Invalid build position'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 0));
  delete from public.player_build_placements where created_at <= now() - interval '1 hour';
  select count(*), coalesce(min(created_at) + interval '1 hour', now() + interval '1 hour')
    into v_used, v_reset from public.player_build_placements where created_by = v_user and created_at > now() - interval '1 hour';
  if v_used >= 50 then raise exception 'Build limit reached. Try again after %', v_reset; end if;
  if p_parent_id is not null and not exists (
    select 1 from public.player_builds where id = p_parent_id and health > 0
      and sqrt(power(x - p_x, 2) + power(y - p_y, 2) + power(z - p_z, 2)) < 12
  ) then raise exception 'That structure is no longer available to attach to'; end if;
  insert into public.player_builds(kind, x, y, z, yaw, parent_id, created_by)
    values(p_kind, p_x, p_y, p_z, p_yaw, p_parent_id, v_user) returning * into v_row;
  insert into public.player_build_placements(created_by) values(v_user);
  select count(*) into v_used from public.player_build_placements where created_by = v_user and created_at > now() - interval '1 hour';
  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'x', v_row.x, 'y', v_row.y, 'z', v_row.z,
    'yaw', v_row.yaw, 'health', v_row.health, 'parent_id', v_row.parent_id, 'created_at', v_row.created_at,
    'hourly_count', v_used, 'resets_at', v_reset);
end;
$$;
revoke all on function public.place_player_build(text, real, real, real, real, uuid) from public, anon;
grant execute on function public.place_player_build(text, real, real, real, real, uuid) to authenticated;

create or replace function public.get_player_build_quota()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_used integer; v_reset timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select count(*), coalesce(min(created_at) + interval '1 hour', now() + interval '1 hour')
    into v_used, v_reset from public.player_build_placements where created_by = auth.uid() and created_at > now() - interval '1 hour';
  return jsonb_build_object('used', v_used, 'max', 50, 'resets_at', v_reset);
end;
$$;
revoke all on function public.get_player_build_quota() from public, anon;
grant execute on function public.get_player_build_quota() to authenticated;

create or replace function public.damage_player_build(p_build_id uuid, p_damage integer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_health integer;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_damage is null or p_damage < 1 or p_damage > 150 then raise exception 'Invalid damage'; end if;
  update public.player_builds set health = greatest(0, health - p_damage)
    where id = p_build_id returning health into v_health;
  if not found then return; end if;
  if v_health <= 0 then delete from public.player_builds where id = p_build_id; end if;
end;
$$;
revoke all on function public.damage_player_build(uuid, integer) from public, anon;
grant execute on function public.damage_player_build(uuid, integer) to authenticated;

create or replace function public.start_player_build_repair(p_build_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_row public.player_builds;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select * into v_row from public.player_builds where id = p_build_id for update;
  if not found then raise exception 'That build is gone'; end if;
  if v_row.repair_complete_at is not null and v_row.repair_complete_at > clock_timestamp() then raise exception 'Repair already in progress'; end if;
  if v_row.repair_complete_at is not null then
    update public.player_builds set health = least(150, health + repair_amount), repair_amount = null, repair_complete_at = null where id = p_build_id;
    select * into v_row from public.player_builds where id = p_build_id for update;
  end if;
  if v_row.health >= 150 then raise exception 'This build is already at full health'; end if;
  update public.player_builds set repair_amount = 150 - health, repair_complete_at = clock_timestamp() + interval '4 seconds'
    where id = p_build_id returning * into v_row;
  return v_row.repair_complete_at;
end;
$$;
revoke all on function public.start_player_build_repair(uuid) from public, anon;
grant execute on function public.start_player_build_repair(uuid) to authenticated;

create or replace function public.finish_player_build_repair(p_build_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  update public.player_builds set health = least(150, health + repair_amount), repair_amount = null, repair_complete_at = null
    where id = p_build_id and repair_complete_at <= clock_timestamp() and repair_amount is not null;
end;
$$;
revoke all on function public.finish_player_build_repair(uuid) from public, anon;
grant execute on function public.finish_player_build_repair(uuid) to authenticated;

create or replace function public.move_player_wall(
  p_build_id uuid, p_x real, p_y real, p_z real, p_yaw real, p_parent_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.player_builds;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_x is null or p_y is null or p_z is null or p_yaw is null
    or p_x not between -2000 and 2000 or p_y not between -500 and 1000 or p_z not between -2000 and 2000
    or abs(p_yaw) > 1000 then raise exception 'Invalid wall position'; end if;
  if p_parent_id is not null and (p_parent_id = p_build_id or exists (
    with recursive descendants(id) as (
      select id from public.player_builds where parent_id = p_build_id
      union all
      select build.id from public.player_builds build join descendants child on build.parent_id = child.id
    ) select 1 from descendants where id = p_parent_id
  )) then raise exception 'A wall cannot be attached to itself or one of its dependent builds'; end if;
  if p_parent_id is not null and not exists (
    select 1 from public.player_builds where id = p_parent_id and health > 0
      and sqrt(power(x - p_x, 2) + power(y - p_y, 2) + power(z - p_z, 2)) < 12
  ) then raise exception 'That structure is no longer available to attach to'; end if;
  update public.player_builds set x = p_x, y = p_y, z = p_z, yaw = p_yaw, parent_id = p_parent_id
    where id = p_build_id and kind = 'wall' returning * into v_row;
  if not found then raise exception 'That wall is no longer available'; end if;
  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'x', v_row.x, 'y', v_row.y, 'z', v_row.z,
    'yaw', v_row.yaw, 'health', v_row.health, 'parent_id', v_row.parent_id, 'created_at', v_row.created_at,
    'repair_amount', v_row.repair_amount, 'repair_complete_at', v_row.repair_complete_at);
end;
$$;
revoke all on function public.move_player_wall(uuid, real, real, real, real, uuid) from public, anon;
grant execute on function public.move_player_wall(uuid, real, real, real, real, uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_builds') then
      alter publication supabase_realtime add table public.player_builds;
    end if;
  end if;
end $$;
