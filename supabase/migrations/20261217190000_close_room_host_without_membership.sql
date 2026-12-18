-- Host can close their own room even after leave_room removed membership.
-- leave_room keeps the room row (and quota slot) but deletes room_members;
-- list_my_rooms still surfaces such rooms to the host, so close_room must not
-- require membership when the caller is the host.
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

  if v_room.host_id <> v_user_id then
    if not public.is_room_member(v_room_id) then
      return public.room_failure('not_member');
    end if;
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
