begin;
select no_plan();

create temp table ctx (
  room_id uuid,
  join_token text,
  host_id uuid not null,
  guest_id uuid not null
);
insert into ctx (host_id, guest_id) values (gen_random_uuid(), gen_random_uuid());
grant all on table ctx to authenticated;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;

create temp table created as select public.create_room('Host') as value;
update ctx
set
  room_id = (select (value->>'roomId')::uuid from created),
  join_token = (select value->>'joinToken' from created);

select is(
  (select value->'state'->'queue' from created),
  '[]'::jsonb,
  'new room state carries an empty queue'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
) from ctx;
select public.join_room((select join_token from ctx), 'Guest');

create temp table guest_add as
select public.apply_room_command(
  (select room_id from ctx),
  0,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ')
  )
) as value;

select is((select value->>'code' from guest_add), 'not_host', 'guest cannot add to queue');
select is(
  (select value->'state'->'queue' from guest_add),
  '[]'::jsonb,
  'rejected guest add leaves the queue empty'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;

create temp table add_one as
select public.apply_room_command(
  (select room_id from ctx),
  0,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ', 'extra', 'drop')
  )
) as value;

select ok((select value->>'ok' from add_one)::boolean, 'host can add to queue');
select ok((select value->'state'->>'version' from add_one)::int = 1, 'queue_add increments version');
select is(
  (select value->'state'->'queue' from add_one),
  jsonb_build_array(jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ')),
  'queue_add validates and sanitizes the source'
);

create temp table add_two as
select public.apply_room_command(
  (select room_id from ctx),
  1,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'aaaaaaaaaaa')
  )
) as value;

select is(
  jsonb_array_length((select value->'state'->'queue' from add_two)),
  2,
  'queue keeps insertion order'
);

create temp table invalid_add as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'bad')
  )
) as value;

select is((select value->>'code' from invalid_add), 'invalid_command', 'invalid source rejected');
select ok((select value->'state'->>'version' from invalid_add)::int = 2, 'invalid queue_add keeps version');

create temp table invalid_extra as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'aaaaaaaaaaa'),
    'extra', true
  )
) as value;

select is((select value->>'code' from invalid_extra), 'invalid_command', 'extra key rejected');

create temp table invalid_index as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object('type', 'queue_remove', 'index', 2)
) as value;

select is((select value->>'code' from invalid_index), 'invalid_command', 'out-of-range remove rejected');

create temp table invalid_play_empty_index as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object('type', 'queue_play_next', 'index', 5)
) as value;

select is((select value->>'code' from invalid_play_empty_index), 'invalid_command', 'out-of-range play_next rejected');

create temp table remove_one as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object('type', 'queue_remove', 'index', 1)
) as value;

select ok((select value->'state'->>'version' from remove_one)::int = 3, 'queue_remove increments version');
select is(
  (select value->'state'->'queue' from remove_one),
  jsonb_build_array(jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ')),
  'queue_remove drops only the chosen element'
);

create temp table play_next as
select public.apply_room_command(
  (select room_id from ctx),
  3,
  jsonb_build_object('type', 'queue_play_next')
) as value;

select ok((select value->'state'->>'version' from play_next)::int = 4, 'queue_play_next increments version');
select is(
  (select value->'state'->'source' from play_next),
  jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ'),
  'queue_play_next promotes the first item to source'
);
select is((select value->'state'->>'status' from play_next), 'playing', 'queue_play_next starts playing');
select is((select value->'state'->>'anchorPosition' from play_next), '0', 'queue_play_next resets anchor');
select is((select value->'state'->'queue' from play_next), '[]'::jsonb, 'queue_play_next pops the played item');

create temp table play_empty as
select public.apply_room_command(
  (select room_id from ctx),
  4,
  jsonb_build_object('type', 'queue_play_next')
) as value;

select is((select value->>'code' from play_empty), 'invalid_command', 'queue_play_next on an empty queue rejected');

-- Snapshot returns the shared queue for both members.
create temp table add_snapshot as
select public.apply_room_command(
  (select room_id from ctx),
  4,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'bbbbbbbbbbb')
  )
) as value;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
) from ctx;

select is(
  public.get_room_snapshot((select room_id from ctx))->'state'->'queue',
  jsonb_build_array(jsonb_build_object('type', 'youtube', 'videoId', 'bbbbbbbbbbb')),
  'snapshot exposes the shared queue to the guest'
);

-- Cap: 20 queued items; the 21st is rejected without advancing the version.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;

-- Current row already has one item (version 5). Add 19 more to reach the cap.
do $$
declare
  i int;
begin
  for i in 0..18 loop
    perform public.apply_room_command(
      (select room_id from ctx),
      5 + i,
      jsonb_build_object(
        'type', 'queue_add',
        'source', jsonb_build_object('type', 'youtube', 'videoId', 'ccccccccccc')
      )
    );
  end loop;
end $$;

select is(
  jsonb_array_length(public.get_room_snapshot((select room_id from ctx))->'state'->'queue'),
  20,
  'queue accepts exactly 20 items'
);

create temp table over_limit as
select public.apply_room_command(
  (select room_id from ctx),
  24,
  jsonb_build_object(
    'type', 'queue_add',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'ddddddddddd')
  )
) as value;

select is((select value->>'code' from over_limit), 'invalid_command', '21st queued item rejected');
select is(
  jsonb_array_length(public.get_room_snapshot((select room_id from ctx))->'state'->'queue'),
  20,
  'queue stays at 20 after rejection'
);

-- queue_move reorders without changing the current source.
create temp table move_item as
select public.apply_room_command(
  (select room_id from ctx),
  24,
  jsonb_build_object('type', 'queue_move', 'fromIndex', 0, 'toIndex', 19)
) as value;

select ok((select value->'state'->>'version' from move_item)::int = 25, 'queue_move increments version');
select is(
  (select value->'state'->'queue'->0->>'videoId' from move_item),
  'ccccccccccc',
  'queue_move moved the previous head away from index 0'
);
select is(
  (select value->'state'->'queue'->19->>'videoId' from move_item),
  'bbbbbbbbbbb',
  'queue_move placed the item at the requested index'
);

create temp table move_back as
select public.apply_room_command(
  (select room_id from ctx),
  25,
  jsonb_build_object('type', 'queue_move', 'fromIndex', 19, 'toIndex', 0)
) as value;

select ok((select value->'state'->>'version' from move_back)::int = 26, 'queue_move works in reverse direction');
select is(
  (select value->'state'->'queue'->0->>'videoId' from move_back),
  'bbbbbbbbbbb',
  'queue_move restored original head'
);

create temp table invalid_move_same as
select public.apply_room_command(
  (select room_id from ctx),
  26,
  jsonb_build_object('type', 'queue_move', 'fromIndex', 1, 'toIndex', 1)
) as value;

select is((select value->>'code' from invalid_move_same), 'invalid_command', 'queue_move rejects no-op same index');

create temp table invalid_move_oob as
select public.apply_room_command(
  (select room_id from ctx),
  26,
  jsonb_build_object('type', 'queue_move', 'fromIndex', 0, 'toIndex', 20)
) as value;

select is((select value->>'code' from invalid_move_oob), 'invalid_command', 'queue_move rejects out-of-range index');

reset role;
select * from finish();
rollback;
