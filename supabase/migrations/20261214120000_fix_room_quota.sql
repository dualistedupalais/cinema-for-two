-- The quota counted rooms through room_members, so leave_room freed a slot;
-- and the check-then-insert could race two parallel calls into a third room.
-- Count rooms by host under a per-user advisory lock instead.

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

  -- Serialize quota checks per user; xact-scoped so it releases at commit.
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  select count(*) into v_open_rooms
  from public.rooms
  where host_id = v_user_id
    and last_active_at > now() - interval '1 hour';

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
