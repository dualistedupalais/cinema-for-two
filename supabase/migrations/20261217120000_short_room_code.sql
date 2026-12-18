-- Short visible room codes: new rooms use 4 uppercase letters; legacy 32-hex tokens remain valid.

alter table public.rooms drop constraint if exists rooms_join_token_check;
alter table public.rooms
  add constraint rooms_join_token_check
  check (join_token ~ '^(\d{4}|[0-9a-f]{32})$');

create or replace function public.create_room(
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
  v_attempt int := 0;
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

  perform pg_advisory_xact_lock(hashtext('create_room:' || v_user_id::text));

  if (
    select count(*)
    from public.rooms r
    where r.host_id = v_user_id
  ) >= 2 then
    return jsonb_build_object(
      'ok', false,
      'code', 'too_many_rooms',
      'serverNowMs', public.server_time_ms()
    );
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_join_token := lpad(floor(random() * 10000)::int::text, 4, '0');
    exit when not exists (select 1 from public.rooms where join_token = v_join_token);
    if v_attempt >= 20 then
      raise exception 'could not generate unique room code';
    end if;
  end loop;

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

revoke all on function public.create_room(text, text, int) from public, anon, authenticated;
grant execute on function public.create_room(text, text, int) to authenticated;
revoke all on function public.join_room(text, text) from public, anon, authenticated;
grant execute on function public.join_room(text, text) to authenticated;
