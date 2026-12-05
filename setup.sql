-- Run this once in the Supabase SQL Editor for TOTALBURST.
-- Then enable Anonymous Sign-Ins and disable public Realtime channel access in project settings.

create table if not exists public.player_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'Player' check (char_length(username) between 1 and 16),
  kills integer not null default 0 check (kills >= 0),
  deaths integer not null default 0 check (deaths >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.game_chat (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 1 and 16),
  message text not null check (char_length(message) between 1 and 120),
  created_at timestamptz not null default now()
);

create table if not exists public.map_bullet_holes (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  username text not null default 'Player' check (char_length(username) between 1 and 16),
  weapon text not null default 'pistol' check (weapon in ('pistol', 'shotgun', 'minigun')),
  x double precision not null check (x between -10000 and 10000),
  y double precision not null check (y between -10000 and 10000),
  z double precision not null check (z between -10000 and 10000),
  nx double precision not null check (nx between -1.001 and 1.001),
  ny double precision not null check (ny between -1.001 and 1.001),
  nz double precision not null check (nz between -1.001 and 1.001),
  created_at timestamptz not null default now()
);

create index if not exists game_chat_created_at_idx
  on public.game_chat (created_at desc);
create index if not exists map_bullet_holes_created_at_idx
  on public.map_bullet_holes (created_at desc, id desc);

alter table public.player_stats enable row level security;
revoke all on table public.player_stats from anon, authenticated;
grant select, insert, update on table public.player_stats to authenticated;
alter table public.game_chat enable row level security;
revoke all on table public.game_chat from anon, authenticated;
grant select, insert on table public.game_chat to authenticated;
alter table public.map_bullet_holes enable row level security;
revoke all on table public.map_bullet_holes from anon, authenticated;
grant select on table public.map_bullet_holes to anon, authenticated;
grant insert on table public.map_bullet_holes to authenticated;

drop policy if exists "Signed-in players can read leaderboard" on public.player_stats;
create policy "Signed-in players can read leaderboard"
  on public.player_stats for select to authenticated using (true);

drop policy if exists "Players can create their own stats" on public.player_stats;
create policy "Players can create their own stats"
  on public.player_stats for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Players can update their own stats" on public.player_stats;
create policy "Players can update their own stats"
  on public.player_stats for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Signed-in players can read lobby chat" on public.game_chat;
create policy "Signed-in players can read lobby chat"
  on public.game_chat for select to authenticated using (true);

drop policy if exists "Players can post as themselves" on public.game_chat;
create policy "Players can post as themselves"
  on public.game_chat for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Everyone can view saved map bullet holes" on public.map_bullet_holes;
create policy "Everyone can view saved map bullet holes"
  on public.map_bullet_holes for select to anon, authenticated using (true);

drop policy if exists "Players can save their own map bullet holes" on public.map_bullet_holes;
create policy "Players can save their own map bullet holes"
  on public.map_bullet_holes for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- Realtime's messages table already has RLS enabled. Keep the public lobby private
-- and permit authenticated anonymous players to exchange only its presence/broadcast events.
drop policy if exists "TOTALBURST lobby receive" on realtime.messages;
create policy "TOTALBURST lobby receive"
  on realtime.messages for select to authenticated
  using (
    (select realtime.topic()) = 'totalburst:lobby'
    and extension in ('broadcast', 'presence')
  );

drop policy if exists "TOTALBURST lobby send" on realtime.messages;
create policy "TOTALBURST lobby send"
  on realtime.messages for insert to authenticated
  with check (
    (select realtime.topic()) = 'totalburst:lobby'
    and extension in ('broadcast', 'presence')
  );

-- Enable leaderboard/chat tables in the supabase_realtime publication if needed.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_stats'
  ) then
    alter publication supabase_realtime add table public.player_stats;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_chat'
  ) then
    alter publication supabase_realtime add table public.game_chat;
  end if;
end $$;

create or replace function public.touch_player_stats_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists touch_player_stats_updated_at on public.player_stats;
create trigger touch_player_stats_updated_at
  before update on public.player_stats
  for each row execute function public.touch_player_stats_updated_at();

