-- List active rooms related to the current user for the home page.
-- Source of truth for "my rooms": at minimum host-owned rooms that still occupy the
-- create_room quota (host_id + last_active_at > now() - 1 hour). Also include rooms the
-- user is currently a member of. Membership alone is NOT enough because leave_room removes
-- room_members but the room can still block the host quota.
create function public.list_my_rooms() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_rooms jsonb;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'roomId', r.id::text,
      'joinToken', r.join_token,
      'hostId', r.host_id::text,
      'lastActiveAtMs', floor(extract(epoch from r.last_active_at) * 1000)::bigint,
      'source', s.source
    ) order by r.last_active_at desc, r.id
  ), '[]'::jsonb)
  into v_rooms
  from public.rooms r
  left join public.room_state s on s.room_id = r.id
  where r.last_active_at > now() - interval '1 hour'
    and (
      r.host_id = v_user_id
      or exists (
        select 1
        from public.room_members m
        where m.room_id = r.id and m.user_id = v_user_id
      )
    );

  return jsonb_build_object(
    'ok', true,
    'rooms', v_rooms,
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

revoke all on function public.list_my_rooms() from public, anon;
grant execute on function public.list_my_rooms() to authenticated;

-- Lightweight existence check for a join token (home page preflight).
-- Returns only roomId; never leaks room state or membership.
create function public.peek_room(token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_token text := lower(btrim(token));
  v_room_id uuid;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  if v_token is null or not (v_token ~ '^[0-9a-f]{32}$' or v_token ~ '^\d{4}$') then
    return public.room_failure('room_not_found');
  end if;

  select r.id into v_room_id
  from public.rooms r
  where r.join_token = v_token;

  if not found then
    return public.room_failure('room_not_found');
  end if;

  return jsonb_build_object(
    'ok', true,
    'roomId', v_room_id::text,
    'serverNowMs', public.server_time_ms()
  );
end;
$$;

revoke all on function public.peek_room(text) from public, anon;
grant execute on function public.peek_room(text) to authenticated;
