-- Raise room capacity from exactly 2 to up to 10 participants
-- and raise host open-room quota from 2 to 10 (owner decision 2026-12-19).

alter table public.rooms drop constraint if exists rooms_max_participants_check;
alter table public.rooms alter column max_participants set default 10;
update public.rooms set max_participants = 10 where max_participants <> 10;
alter table public.rooms add constraint rooms_max_participants_check check (max_participants between 2 and 10);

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

  insert into public.rooms (join_token, host_id, max_participants)
  values (v_join_token, v_user_id, 10)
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
