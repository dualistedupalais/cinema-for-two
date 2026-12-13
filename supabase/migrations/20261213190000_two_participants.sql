-- Cinema for Two is for exactly two people; rooms have no title
-- (owner decision 13.12.2026, design/roadmap.md §2).

-- Existing rooms are ephemeral (1 h TTL), so folding every limit to 2 loses nothing.
update public.rooms set max_participants = 2 where max_participants <> 2;

alter table public.rooms
  alter column max_participants set default 2,
  drop constraint rooms_max_participants_check,
  add constraint rooms_max_participants_check check (max_participants = 2);

drop function public.create_room(text, text, int);

create function public.create_room(nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid;
  v_join_token text;
  v_nickname text;
begin
  if v_user_id is null then
    return public.room_failure('not_member');
  end if;

  v_nickname := public.valid_nickname(nickname);
  if v_nickname is null then
    return public.room_failure('invalid_input');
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
$$;

revoke all on function public.create_room(text) from public, anon, authenticated;
grant execute on function public.create_room(text) to authenticated;
