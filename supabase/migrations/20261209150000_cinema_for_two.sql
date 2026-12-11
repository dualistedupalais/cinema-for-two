-- Cinema for Two: server-authoritative rooms, membership, playback state.
-- All client mutations go through security-definer RPC; no direct DML grants.

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  join_token text not null unique check (join_token ~ '^[0-9a-f]{32}$'),
  title text not null default '' check (char_length(title) <= 80),
  host_id uuid not null,
  max_participants int not null default 8 check (max_participants between 2 and 20),
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);
create index rooms_last_active_idx on public.rooms (last_active_at);

create table public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 32),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user_idx on public.room_members (user_id);
create index room_members_room_last_seen_idx on public.room_members (room_id, last_seen_at);

create table public.room_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  version bigint not null default 0 check (version >= 0),
  source jsonb,
  status text not null default 'paused' check (status in ('playing', 'paused')),
  anchor_position double precision not null default 0 check (anchor_position >= 0),
  anchor_at timestamptz not null default now(),
  rate real not null default 1 check (rate > 0),
  updated_at timestamptz not null default now()
);

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_state enable row level security;

create function public.is_room_member(p_room_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.room_members m
    where m.room_id = p_room_id
      and m.user_id = (select auth.uid())
  );
$$;

create function public.realtime_topic_room_id(p_topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when p_topic ~ '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(state|live)$'
    then split_part(p_topic, ':', 2)::uuid
  end;
$$;

create policy rooms_select_members on public.rooms
  for select to authenticated using (public.is_room_member(id));
create policy members_select_members on public.room_members
  for select to authenticated using (public.is_room_member(room_id));
create policy state_select_members on public.room_state
  for select to authenticated using (public.is_room_member(room_id));

revoke all on public.rooms, public.room_members, public.room_state from anon, authenticated;
grant select on public.rooms, public.room_members, public.room_state to authenticated;

create policy "room members read" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.is_room_member(public.realtime_topic_room_id((select realtime.topic())))
  );

create policy "room members write live" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and (select realtime.topic()) like 'room:%:live'
    and public.is_room_member(public.realtime_topic_room_id((select realtime.topic())))
  );

create function public.server_time_ms() returns bigint
language sql stable security definer set search_path = '' as $$
  select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

create function public.room_state_json(p_room_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', s.version,
    'hostId', r.host_id::text,
    'source', s.source,
    'status', s.status,
    'anchorPosition', s.anchor_position,
    'anchorAtMs', floor(extract(epoch from s.anchor_at) * 1000)::bigint,
    'rate', s.rate,
    'updatedAtMs', floor(extract(epoch from s.updated_at) * 1000)::bigint
  )
  from public.rooms r
  join public.room_state s on s.room_id = r.id
  where r.id = p_room_id;
$$;

create function public.sanitized_video_source(p_source jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_type text;
begin
  if p_source is null or jsonb_typeof(p_source) <> 'object' or octet_length(p_source::text) > 1024 then
    return null;
  end if;

  v_type := p_source->>'type';

  if v_type = 'youtube' then
    if jsonb_typeof(p_source->'videoId') is distinct from 'string'
       or p_source->>'videoId' !~ '^[A-Za-z0-9_-]{11}$' then
      return null;
    end if;
    return jsonb_build_object('type', 'youtube', 'videoId', p_source->>'videoId');
  end if;

  if v_type = 'vk' then
    if jsonb_typeof(p_source->'ownerId') is distinct from 'string'
       or p_source->>'ownerId' !~ '^-?[0-9]{1,20}$'
       or jsonb_typeof(p_source->'videoId') is distinct from 'string'
       or p_source->>'videoId' !~ '^[0-9]{1,20}$' then
      return null;
    end if;
    if p_source ? 'hash'
       and (
         jsonb_typeof(p_source->'hash') is distinct from 'string'
         or p_source->>'hash' !~ '^[A-Za-z0-9]{6,64}$'
       ) then
      return null;
    end if;
    return jsonb_build_object('type', 'vk', 'ownerId', p_source->>'ownerId', 'videoId', p_source->>'videoId')
      || case when p_source ? 'hash' then jsonb_build_object('hash', p_source->>'hash') else '{}'::jsonb end;
  end if;

  if v_type = 'local_mp4' then
    if jsonb_typeof(p_source->'fingerprint') is distinct from 'string'
       or p_source->>'fingerprint' !~ '^[0-9a-f]{64}$'
       or jsonb_typeof(p_source->'name') is distinct from 'string'
       or char_length(p_source->>'name') > 255
       or jsonb_typeof(p_source->'size') is distinct from 'number'
       or jsonb_typeof(p_source->'durationSec') is distinct from 'number' then
      return null;
    end if;
    if (p_source->>'size')::numeric <= 0
       or (p_source->>'size')::numeric > 1099511627776
       or trunc((p_source->>'size')::numeric) <> (p_source->>'size')::numeric
       or (p_source->>'durationSec')::numeric <= 0
       or (p_source->>'durationSec')::numeric > 43200 then
      return null;
    end if;
    return jsonb_build_object(
      'type', 'local_mp4',
      'fingerprint', p_source->>'fingerprint',
      'name', p_source->>'name',
      'size', (p_source->>'size')::numeric::bigint,
      'durationSec', (p_source->>'durationSec')::numeric::double precision
    );
  end if;

  return null;
end;
$$;

create function public.valid_nickname(p_nickname text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_nickname is not null
      and char_length(btrim(p_nickname)) between 1 and 32
      and p_nickname !~ '[[:cntrl:]]'
      and btrim(p_nickname) !~ '[[:cntrl:]]'
    then btrim(p_nickname)
  end;
$$;

create function public.valid_position(p_value jsonb) returns double precision
language plpgsql immutable set search_path = '' as $$
declare
  v_number numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    return null;
  end if;
  v_number := (p_value::text)::numeric;
  if v_number < 0 or v_number > 43200 or v_number <> v_number then
    return null;
  end if;
  return v_number::double precision;
exception when others then
  return null;
end;
$$;

create function public.room_failure(p_code text, p_room_id uuid default null) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'ok', false,
    'code', p_code,
    'state', case when p_room_id is null then null else public.room_state_json(p_room_id) end,
    'serverNowMs', public.server_time_ms()
  ));
$$;

create function public.publish_room_state(p_room_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('v', 1, 'state', public.room_state_json(p_room_id)),
    'state',
    'room:' || p_room_id::text || ':state',
    true
  );
end;
$$;

create function public.create_room(
  title text,
  nickname text,
  max_participants int default 8
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid;
  v_join_token text;
  v_title text := coalesce(btrim(title), '');
  v_nickname text;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);

  if title is null
     or char_length(v_title) > 80
     or v_nickname is null
     or max_participants is null
     or max_participants < 2
     or max_participants > 20 then
    return public.room_failure('invalid_input');
  end if;

  v_join_token := replace(gen_random_uuid()::text, '-', '');

  insert into public.rooms (join_token, title, host_id, max_participants)
  values (v_join_token, v_title, v_user_id, max_participants)
  returning id into v_room_id;

  insert into public.room_members (room_id, user_id, nickname)
  values (v_room_id, v_user_id, v_nickname);

  insert into public.room_state (room_id)
  values (v_room_id);

  return jsonb_build_object(
    'roomId', v_room_id::text,
    'joinToken', v_join_token,
    'state', public.room_state_json(v_room_id),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create function public.join_room(token text, nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room public.rooms%rowtype;
  v_nickname text;
  v_member_exists boolean;
  v_active_others int;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);
  if token is null or token !~ '^[0-9a-f]{32}$' or v_nickname is null then
    return public.room_failure('invalid_input');
  end if;

  select r.* into v_room
  from public.rooms r
  where r.join_token = token
  for update;

  if not found then
    return public.room_failure('room_not_found');
  end if;

  select exists (
    select 1 from public.room_members m
    where m.room_id = v_room.id and m.user_id = v_user_id
  ) into v_member_exists;

  if not v_member_exists then
    select count(*)::int into v_active_others
    from public.room_members m
    where m.room_id = v_room.id
      and m.user_id <> v_user_id
      and m.last_seen_at > now() - interval '5 minutes';

    if v_active_others + 1 > v_room.max_participants then
      return public.room_failure('room_full', v_room.id);
    end if;
  end if;

  insert into public.room_members (room_id, user_id, nickname, last_seen_at)
  values (v_room.id, v_user_id, v_nickname, now())
  on conflict (room_id, user_id) do update
    set nickname = excluded.nickname,
        last_seen_at = excluded.last_seen_at;

  update public.rooms
  set last_active_at = now()
  where id = v_room.id;

  return jsonb_build_object(
    'roomId', v_room.id::text,
    'state', public.room_state_json(v_room.id),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create function public.get_room_snapshot("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;
  if v_room_id is null then
    return public.room_failure('room_not_found');
  end if;
  if not exists (select 1 from public.rooms r where r.id = v_room_id) then
    return public.room_failure('room_not_found');
  end if;
  if not public.is_room_member(v_room_id) then
    return public.room_failure('not_member');
  end if;

  update public.room_members
  set last_seen_at = now()
  where room_id = v_room_id and user_id = v_user_id;

  update public.rooms
  set last_active_at = now()
  where id = v_room_id;

  return jsonb_build_object(
    'state', public.room_state_json(v_room_id),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', m.user_id::text,
        'nickname', m.nickname,
        'joinedAtMs', floor(extract(epoch from m.joined_at) * 1000)::bigint,
        'lastSeenAtMs', floor(extract(epoch from m.last_seen_at) * 1000)::bigint,
        'isHost', r.host_id = m.user_id
      ) order by m.joined_at, m.user_id)
      from public.room_members m
      join public.rooms r on r.id = m.room_id
      where m.room_id = v_room_id
    ), '[]'::jsonb),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create function public.apply_room_command(
  "roomId" uuid,
  "expectedVersion" bigint,
  "command" jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
  v_expected_version bigint := "expectedVersion";
  v_cmd jsonb := "command";
  v_room public.rooms%rowtype;
  v_state public.room_state%rowtype;
  v_type text;
  v_position double precision;
  v_source jsonb;
  v_target_user uuid;
  v_status text;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  select r.* into v_room
  from public.rooms r
  where r.id = v_room_id
  for update;

  if not found then
    return public.room_failure('room_not_found');
  end if;
  if not exists (
    select 1 from public.room_members m
    where m.room_id = v_room_id and m.user_id = v_user_id
  ) then
    return public.room_failure('not_member');
  end if;
  if v_room.host_id <> v_user_id then
    return public.room_failure('not_host', v_room_id);
  end if;

  select s.* into v_state
  from public.room_state s
  where s.room_id = v_room_id;

  if v_expected_version is null or v_expected_version <> v_state.version then
    return public.room_failure('version_conflict', v_room_id);
  end if;

  if v_cmd is null or jsonb_typeof(v_cmd) <> 'object' then
    return public.room_failure('invalid_command', v_room_id);
  end if;

  v_type := v_cmd->>'type';

  if v_type in ('play', 'pause', 'seek') then
    if (v_cmd - 'type' - 'position') <> '{}'::jsonb then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_position := public.valid_position(v_cmd->'position');
    if v_position is null then
      return public.room_failure('invalid_command', v_room_id);
    end if;
  elsif v_type = 'set_source' then
    if (v_cmd - 'type' - 'source') <> '{}'::jsonb then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_source := public.sanitized_video_source(v_cmd->'source');
    if v_source is null then
      return public.room_failure('invalid_command', v_room_id);
    end if;
  elsif v_type = 'transfer_host' then
    if (v_cmd - 'type' - 'userId') <> '{}'::jsonb
       or jsonb_typeof(v_cmd->'userId') is distinct from 'string' then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    begin
      v_target_user := (v_cmd->>'userId')::uuid;
    exception when invalid_text_representation then
      return public.room_failure('invalid_command', v_room_id);
    end;
    if not exists (
      select 1 from public.room_members m
      where m.room_id = v_room_id and m.user_id = v_target_user
    ) then
      return public.room_failure('invalid_command', v_room_id);
    end if;
  else
    return public.room_failure('invalid_command', v_room_id);
  end if;

  v_status := v_state.status;

  if v_type in ('play', 'pause', 'seek') then
    update public.room_state
    set anchor_position = v_position,
        anchor_at = clock_timestamp(),
        status = case v_type
          when 'play' then 'playing'
          when 'pause' then 'paused'
          else v_status
        end,
        version = version + 1,
        updated_at = now()
    where room_id = v_room_id;
  elsif v_type = 'set_source' then
    update public.room_state
    set source = v_source,
        status = 'paused',
        anchor_position = 0,
        anchor_at = clock_timestamp(),
        version = version + 1,
        updated_at = now()
    where room_id = v_room_id;
  elsif v_type = 'transfer_host' then
    update public.rooms
    set host_id = v_target_user
    where id = v_room_id;

    update public.room_state
    set version = version + 1,
        updated_at = now()
    where room_id = v_room_id;
  end if;

  update public.rooms
  set last_active_at = now()
  where id = v_room_id;

  update public.room_members
  set last_seen_at = now()
  where room_id = v_room_id and user_id = v_user_id;

  perform public.publish_room_state(v_room_id);

  return jsonb_build_object(
    'ok', true,
    'state', public.room_state_json(v_room_id),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create function public.claim_host("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
  v_room public.rooms%rowtype;
  v_host public.room_members%rowtype;
  v_caller public.room_members%rowtype;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  select r.* into v_room
  from public.rooms r
  where r.id = v_room_id
  for update;

  if not found then
    return public.room_failure('room_not_found');
  end if;
  if not public.is_room_member(v_room_id) then
    return public.room_failure('not_member');
  end if;

  select m.* into v_caller
  from public.room_members m
  where m.room_id = v_room_id and m.user_id = v_user_id;

  select m.* into v_host
  from public.room_members m
  where m.room_id = v_room_id and m.user_id = v_room.host_id;

  if found and v_host.last_seen_at >= now() - interval '3 minutes' then
    return public.room_failure('not_eligible', v_room_id);
  end if;
  if not found and exists (
    select 1 from public.rooms r where r.id = v_room_id and r.host_id = v_user_id
  ) then
    return public.room_failure('not_eligible', v_room_id);
  end if;

  if v_caller.last_seen_at is null or v_caller.last_seen_at <= now() - interval '90 seconds' then
    return public.room_failure('not_eligible', v_room_id);
  end if;

  if exists (
    select 1
    from public.room_members m
    where m.room_id = v_room_id
      and m.last_seen_at > now() - interval '90 seconds'
      and (m.joined_at < v_caller.joined_at
           or (m.joined_at = v_caller.joined_at and m.user_id::text < v_caller.user_id::text))
      and m.user_id <> v_user_id
  ) then
    return public.room_failure('not_eligible', v_room_id);
  end if;

  update public.rooms
  set host_id = v_user_id,
      last_active_at = now()
  where id = v_room_id;

  update public.room_state
  set version = version + 1,
      updated_at = now()
  where room_id = v_room_id;

  update public.room_members
  set last_seen_at = now()
  where room_id = v_room_id and user_id = v_user_id;

  perform public.publish_room_state(v_room_id);

  return jsonb_build_object(
    'ok', true,
    'state', public.room_state_json(v_room_id),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create function public.leave_room("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
begin
  if v_user_id is null then
    return jsonb_build_object('ok', true);
  end if;
  if v_room_id is not null then
    delete from public.room_members
    where room_id = v_room_id and user_id = v_user_id;
    update public.rooms
    set last_active_at = now()
    where id = v_room_id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.prune_stale() returns void
language sql security definer set search_path = '' as $$
  delete from public.rooms where last_active_at < now() - interval '1 hour';
  delete from public.room_members where last_seen_at < now() - interval '15 minutes';
$$;

revoke all on function public.server_time_ms() from public, anon, authenticated;
grant execute on function public.server_time_ms() to anon, authenticated;

revoke all on function public.create_room(text, text, int) from public, anon, authenticated;
grant execute on function public.create_room(text, text, int) to authenticated;

revoke all on function public.join_room(text, text) from public, anon, authenticated;
grant execute on function public.join_room(text, text) to authenticated;

revoke all on function public.get_room_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.get_room_snapshot(uuid) to authenticated;

revoke all on function public.apply_room_command(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.apply_room_command(uuid, bigint, jsonb) to authenticated;

revoke all on function public.claim_host(uuid) from public, anon, authenticated;
grant execute on function public.claim_host(uuid) to authenticated;

revoke all on function public.leave_room(uuid) from public, anon, authenticated;
grant execute on function public.leave_room(uuid) to authenticated;

revoke all on function public.prune_stale() from public, anon, authenticated;
revoke all on function public.publish_room_state(uuid) from public, anon, authenticated;
revoke all on function public.room_state_json(uuid) from public, anon, authenticated;
grant execute on function public.room_state_json(uuid) to authenticated;
revoke all on function public.sanitized_video_source(jsonb) from public, anon, authenticated;
revoke all on function public.valid_nickname(text) from public, anon, authenticated;
revoke all on function public.valid_position(jsonb) from public, anon, authenticated;
revoke all on function public.room_failure(text, uuid) from public, anon, authenticated;

-- pg_cron is available in Supabase, but local/CI environments may not have it.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;

    if not exists (select 1 from cron.job where jobname = 'prune_stale') then
      perform cron.schedule('prune_stale', '*/5 * * * *', 'select public.prune_stale();');
    end if;
  end if;
end;
$$;
