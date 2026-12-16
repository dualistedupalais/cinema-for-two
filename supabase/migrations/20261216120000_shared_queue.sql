-- ADR-0007: shared host-managed queue in room_state.queue.
-- PROTOCOL_VERSION is bumped to 2 because RoomState is strict and gains `queue`.

alter table public.room_state
  add column queue jsonb not null default '[]'::jsonb;

alter table public.room_state
  add constraint room_state_queue_bounded check (
    jsonb_typeof(queue) = 'array' and jsonb_array_length(queue) <= 20
  );

create or replace function public.room_state_json(p_room_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', s.version,
    'hostId', r.host_id::text,
    'source', s.source,
    'status', s.status,
    'anchorPosition', s.anchor_position,
    'anchorAtMs', floor(extract(epoch from s.anchor_at) * 1000)::bigint,
    'rate', s.rate,
    'updatedAtMs', floor(extract(epoch from s.updated_at) * 1000)::bigint,
    'queue', s.queue
  )
  from public.rooms r
  join public.room_state s on s.room_id = r.id
  where r.id = p_room_id;
$$;

create or replace function public.publish_room_state(p_room_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(
    jsonb_build_object('v', 2, 'state', public.room_state_json(p_room_id)),
    'state',
    'room:' || p_room_id::text || ':state',
    true
  );
end;
$$;

create or replace function public.apply_room_command(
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
  v_index int := 0;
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
  elsif v_type = 'queue_add' then
    if (v_cmd - 'type' - 'source') <> '{}'::jsonb then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_source := public.sanitized_video_source(v_cmd->'source');
    if v_source is null or jsonb_array_length(v_state.queue) >= 20 then
      return public.room_failure('invalid_command', v_room_id);
    end if;
  elsif v_type = 'queue_remove' then
    if (v_cmd - 'type' - 'index') <> '{}'::jsonb
       or jsonb_typeof(v_cmd->'index') is distinct from 'number'
       or (v_cmd->>'index') !~ '^[0-9]{1,2}$' then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_index := (v_cmd->>'index')::int;
    if v_index < 0 or v_index >= jsonb_array_length(v_state.queue) then
      return public.room_failure('invalid_command', v_room_id);
    end if;
  elsif v_type = 'queue_play_next' then
    if (v_cmd - 'type' - 'index') <> '{}'::jsonb then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_index := 0;
    if v_cmd ? 'index' then
      if jsonb_typeof(v_cmd->'index') is distinct from 'number'
         or (v_cmd->>'index') !~ '^[0-9]{1,2}$' then
        return public.room_failure('invalid_command', v_room_id);
      end if;
      v_index := (v_cmd->>'index')::int;
    end if;
    if v_index < 0 or v_index >= jsonb_array_length(v_state.queue) then
      return public.room_failure('invalid_command', v_room_id);
    end if;
    v_source := public.sanitized_video_source(v_state.queue->v_index);
    if v_source is null then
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
  elsif v_type = 'queue_add' then
    update public.room_state
    set queue = queue || jsonb_build_array(v_source),
        version = version + 1,
        updated_at = now()
    where room_id = v_room_id;
  elsif v_type = 'queue_remove' then
    update public.room_state
    set queue = queue - v_index,
        version = version + 1,
        updated_at = now()
    where room_id = v_room_id;
  elsif v_type = 'queue_play_next' then
    update public.room_state
    set source = v_source,
        queue = queue - v_index,
        status = 'playing',
        anchor_position = 0,
        anchor_at = clock_timestamp(),
        version = version + 1,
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

-- PROTOCOL_VERSION is now 2, so the closed event must carry the same version
-- or v2 clients would drop it and fall back to snapshot polling.
create or replace function public.close_room("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
  v_room public.rooms%rowtype;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;
  if v_room_id is null then
    return public.room_failure('room_not_found');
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

  if v_room.host_id <> v_user_id then
    return public.room_failure('not_host', v_room_id);
  end if;

  perform realtime.send(
    jsonb_build_object('v', 2),
    'closed',
    'room:' || v_room_id::text || ':state',
    true
  );

  delete from public.rooms where id = v_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.close_room(uuid) from public, anon;
grant execute on function public.close_room(uuid) to authenticated;
