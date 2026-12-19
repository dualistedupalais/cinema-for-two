-- Host transfer on leave + original-host reclaim (owner decision 2026-12-19).
-- - Store original creator (creator_id) so they can reclaim host on rejoin.
-- - On leave, if the leaving member was host, transfer host immediately to the
--   remaining member with the earliest join time (stable, deterministic).
-- - On rejoin, if the joining member is the original creator, restore host to them.
-- - Reduce claim_host absence threshold so dropout recovery is faster.

alter table public.rooms add column if not exists creator_id uuid;
update public.rooms set creator_id = host_id where creator_id is null;
alter table public.rooms alter column creator_id set not null;

create or replace function public.create_room(nickname text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid;
  v_join_token text;
  v_nickname text;
  v_attempt int := 0;
  v_open_rooms integer;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);
  if v_nickname is null then
    return public.room_failure('invalid_input');
  end if;

  -- Serialize quota checks per user; xact-scoped so it releases at commit.
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  select count(*) into v_open_rooms
  from public.rooms
  where host_id = v_user_id
    and last_active_at > now() - interval '1 hour';

  if v_open_rooms >= 10 then
    return public.room_failure('too_many_rooms');
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_join_token := lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from public.rooms where join_token = v_join_token);
    if v_attempt >= 20 then
      raise exception 'could not generate unique room code';
    end if;
  end loop;

  insert into public.rooms (join_token, host_id, creator_id, max_participants)
  values (v_join_token, v_user_id, v_user_id, 10)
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
$function$;

create or replace function public.leave_room("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
  v_members_left integer := 0;
  v_state public.room_state%rowtype;
  v_room public.rooms%rowtype;
  v_now timestamptz := clock_timestamp();
  v_anchor double precision;
  v_new_host uuid;
  v_left_was_host boolean := false;
begin
  if v_user_id is null then
    return jsonb_build_object('ok', true);
  end if;
  if v_room_id is null then
    return jsonb_build_object('ok', true);
  end if;

  select r.* into v_room
  from public.rooms r
  where r.id = v_room_id
  for update;

  if not found then
    return jsonb_build_object('ok', true);
  end if;

  -- Serialize leave + host transfer + empty-room pause per room.
  select * into v_state
  from public.room_state
  where room_id = v_room_id
  for update;

  v_left_was_host := v_room.host_id = v_user_id;

  delete from public.room_members
  where room_id = v_room_id and user_id = v_user_id;

  select count(*) into v_members_left
  from public.room_members
  where room_id = v_room_id;

  if v_left_was_host and v_members_left > 0 then
    -- Deterministic successor: earliest join, then smallest user_id as tie-breaker.
    select m.user_id into v_new_host
    from public.room_members m
    where m.room_id = v_room_id
    order by m.joined_at asc, m.user_id::text asc
    limit 1;

    if v_new_host is not null then
      update public.rooms
      set host_id = v_new_host,
          last_active_at = now()
      where id = v_room_id;

      update public.room_state
      set version = version + 1,
          updated_at = now()
      where room_id = v_room_id;

      perform public.publish_room_state(v_room_id);
    end if;
  elsif v_members_left = 0 and v_state.status = 'playing' then
    v_anchor := v_state.anchor_position
      + greatest(0, extract(epoch from (v_now - v_state.anchor_at)) * 1000);
    v_anchor := greatest(0, v_anchor);

    update public.room_state
    set status = 'paused',
        anchor_position = v_anchor,
        anchor_at = v_now,
        updated_at = now(),
        version = version + 1
    where room_id = v_room_id;
  end if;

  update public.rooms
  set last_active_at = now()
  where id = v_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.join_room(token text, nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room public.rooms%rowtype;
  v_nickname text;
  v_member_exists boolean;
  v_active_others int;
  v_token text := btrim(token);
  v_reclaimed_host boolean := false;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);
  if v_token is null then
    return public.room_failure('invalid_input');
  end if;
  if v_token ~ '^\d{4}$' then
    v_token := v_token;
  elsif lower(v_token) ~ '^[0-9a-f]{32}$' then
    v_token := lower(v_token);
  else
    return public.room_failure('invalid_input');
  end if;
  if v_nickname is null then
    return public.room_failure('invalid_input');
  end if;

  select r.* into v_room
  from public.rooms r
  where r.join_token = v_token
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

  -- Original host reclaim: creator gets leadership back on return.
  if v_room.creator_id = v_user_id and v_room.host_id <> v_user_id then
    update public.rooms
    set host_id = v_user_id,
        last_active_at = now()
    where id = v_room.id;
    update public.room_state
    set version = version + 1,
        updated_at = now()
    where room_id = v_room.id;
    v_reclaimed_host := true;
  else
    update public.rooms
    set last_active_at = now()
    where id = v_room.id;
  end if;

  if v_reclaimed_host then
    perform public.publish_room_state(v_room.id);
  end if;

  return jsonb_build_object(
    'roomId', v_room.id::text,
    'state', public.room_state_json(v_room.id),
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

create or replace function public.claim_host("roomId" uuid) returns jsonb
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

  -- Host is considered present only while recently seen (20s) so dropouts can be recovered quickly.
  if found and v_host.last_seen_at >= now() - interval '20 seconds' then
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
