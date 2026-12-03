-- Indexes for the queries the API runs on every poll. Run once in the
-- Supabase SQL Editor (safe to re-run). Without them each poll scans the
-- whole table, which gets slower — and heavier on the free plan's shared
-- CPU — as notes and replies pile up.

-- GET /api/notes: one day's range, newest first, plus its count; and the
-- per-minute write limit on POST.
create index if not exists notes_created_at_idx on public.notes (created_at desc);

-- GET /api/topics/:id/replies: one topic's replies by time, plus its count;
-- GET /api/topics: reply count per topic.
create index if not exists replies_topic_id_created_at_idx on public.replies (topic_id, created_at);

-- POST /api/topics/:id/replies: the per-minute write limit across topics.
create index if not exists replies_created_at_idx on public.replies (created_at);
