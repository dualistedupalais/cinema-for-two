-- Fix broken regex in join_room/peek_room: '^d{4}$' -> '^\d{4}$'

create or replace function public.join_room(token text, nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room public.rooms%rowtype;
  v_nickname text;
  v_member_exists boolean;
  v_active_others int;
  v_token text := btrim(token);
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

create or replace function public.peek_room(token text) returns jsonb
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
