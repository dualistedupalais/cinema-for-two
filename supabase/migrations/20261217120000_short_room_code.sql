-- Short visible room codes: new rooms use 4 digits; legacy 32-hex tokens remain valid.

alter table public.rooms drop constraint if exists rooms_join_token_check;
alter table public.rooms
  add constraint rooms_join_token_check
  check (join_token ~ '^(\d{4}|[0-9a-f]{32})$');

-- Remove accidental overload if a previous draft of this migration was applied locally.
drop function if exists public.create_room(text, text, int);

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

  if v_open_rooms >= 2 then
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

  insert into public.rooms (join_token, host_id, max_participants)
  values (v_join_token, v_user_id, 2)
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

revoke all on function public.create_room(text) from public, anon;
grant execute on function public.create_room(text) to authenticated;
revoke all on function public.join_room(text, text) from public, anon, authenticated;
grant execute on function public.join_room(text, text) to authenticated;
