-- Pause playback when a room has no members left, so an empty room does not keep advancing.
create or replace function public.leave_room("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
  v_members_left integer := 0;
  v_state public.room_state%rowtype;
  v_now bigint := public.server_time_ms();
  v_anchor bigint;
begin
  if v_user_id is null then
    return jsonb_build_object('ok', true);
  end if;
  if v_room_id is null then
    return jsonb_build_object('ok', true);
  end if;

  -- Serialize leave + empty-room pause per room.
  select * into v_state
  from public.room_state
  where room_id = v_room_id
  for update;

  delete from public.room_members
  where room_id = v_room_id and user_id = v_user_id;

  select count(*) into v_members_left
  from public.room_members
  where room_id = v_room_id;

  if found and v_members_left = 0 and v_state.status = 'playing' then
    v_anchor := v_state.anchor_media_time_ms + greatest(0, v_now - v_state.anchor_server_time_ms);
    if v_state.duration_ms is not null then
      v_anchor := least(v_anchor, v_state.duration_ms);
    end if;
    v_anchor := greatest(0, v_anchor);

    update public.room_state
    set status = 'paused',
        anchor_media_time_ms = v_anchor,
        anchor_server_time_ms = v_now,
        updated_at = now(),
        updated_by = v_user_id,
        version = version + 1
    where room_id = v_room_id;
  end if;

  update public.rooms
  set last_active_at = now()
  where id = v_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.leave_room(uuid) from public, anon, authenticated;
grant execute on function public.leave_room(uuid) to authenticated;

create or replace function public.prune_stale() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_now bigint := public.server_time_ms();
begin
  delete from public.rooms where last_active_at < now() - interval '1 hour';
  delete from public.room_members where last_seen_at < now() - interval '15 minutes';

  update public.room_state rs
  set status = 'paused',
      anchor_media_time_ms = greatest(
        0,
        case
          when rs.duration_ms is null then rs.anchor_media_time_ms + greatest(0, v_now - rs.anchor_server_time_ms)
          else least(rs.duration_ms, rs.anchor_media_time_ms + greatest(0, v_now - rs.anchor_server_time_ms))
        end
      ),
      anchor_server_time_ms = v_now,
      updated_at = now(),
      updated_by = null,
      version = rs.version + 1
  where rs.status = 'playing'
    and not exists (
      select 1 from public.room_members m where m.room_id = rs.room_id
    );
end;
$$;
