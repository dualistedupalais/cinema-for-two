-- Abuse guard: one anonymous user can otherwise flood the table with one-hour rooms.
-- Capacity is tiny (2 per room), so two live rooms per user is the whole legitimate use case.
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
  v_open_rooms integer;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);
  if v_nickname is null then
    return public.room_failure('invalid_input');
  end if;

  select count(*) into v_open_rooms
  from public.room_members m
  join public.rooms r on r.id = m.room_id
  where m.user_id = v_user_id
    and r.last_active_at > now() - interval '1 hour';

  if v_open_rooms >= 2 then
    return public.room_failure('too_many_rooms');
  end if;

  v_join_token := replace(gen_random_uuid()::text, '-', '');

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

revoke all on function public.create_room(text) from public, anon;
grant execute on function public.create_room(text) to authenticated;
