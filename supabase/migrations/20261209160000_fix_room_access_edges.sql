-- Keep internal serialization off the client API.
revoke all on function public.room_state_json(uuid) from public, anon, authenticated;

-- A non-member must not refresh room lifetime or affect any other room data.
create or replace function public.leave_room("roomId" uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_room_id uuid := "roomId";
begin
  if v_user_id is null then
    return jsonb_build_object('ok', true);
  end if;
  if v_room_id is null then
    return jsonb_build_object('ok', true);
  end if;

  delete from public.room_members
  where room_id = v_room_id and user_id = v_user_id;

  if found then
    update public.rooms
    set last_active_at = now()
    where id = v_room_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.leave_room(uuid) from public, anon, authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
