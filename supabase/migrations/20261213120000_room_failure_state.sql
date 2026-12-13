-- `jsonb_strip_nulls` recursed into the room state and removed `"source": null`,
-- while the client schema requires an explicit nullable `source`. Build the failure
-- object explicitly so only the optional top-level `state` can be absent.
create or replace function public.room_failure(p_code text, p_room_id uuid default null)
returns jsonb
language sql stable set search_path = '' as $$
  select case
    when p_room_id is null or public.room_state_json(p_room_id) is null then
      jsonb_build_object(
        'ok', false,
        'code', p_code,
        'serverNowMs', public.server_time_ms()
      )
    else
      jsonb_build_object(
        'ok', false,
        'code', p_code,
        'state', public.room_state_json(p_room_id),
        'serverNowMs', public.server_time_ms()
      )
  end;
$$;
