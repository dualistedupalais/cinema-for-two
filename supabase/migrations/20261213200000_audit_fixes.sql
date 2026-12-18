-- Audit fixes: close the helper grants the final revoke missed and drop the
-- unused room title.

-- The realtime.messages policies run as authenticated, so only that role needs
-- execute on the two helpers they call. anon never reaches them.
revoke execute on function public.is_room_member(uuid) from public, anon, authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;

revoke execute on function public.realtime_topic_room_id(text) from public, anon, authenticated;
grant execute on function public.realtime_topic_room_id(text) to authenticated;

-- Rooms are for exactly two people and have no title
-- (owner decision 13.12.2026, design/roadmap.md §2).
alter table public.rooms drop column if exists title;
