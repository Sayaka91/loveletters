import { createClient } from '@supabase/supabase-js'
import {
  MAX_NOTES_PER_MINUTE,
  TOO_MANY_WRITES_MESSAGE,
  WRITE_WINDOW_MS,
  clientIp,
  takeIpWriteSlot
} from './_lib/writeLimits.js'

const MAX_CONTENT_LENGTH = 1000
const MAX_AUTHOR_LENGTH = 50
// Longest [from, to) a GET may ask for — a local calendar day is 23–25h, so
// 48h always fits one, while nobody can pull the whole table in one request.
const MAX_RANGE_MS = 48 * 60 * 60 * 1000
// Most notes one GET with `limit` may return. The app shows at most 99, so
// it asks for a few more than that (spares for notes hidden after reading)
// instead of the whole day: a busy day is thousands of notes, and every
// visitor downloading all of them is what eats the egress quotas.
const MAX_LIMIT = 200

// service_role key bypasses RLS — only ever used here, server-side, never
// sent to the browser. Keep RLS enabled with no public policies on `notes`.
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

function toApiNote(row) {
  return {
    id: row.id,
    author: row.author,
    content: row.content,
    createdAt: new Date(row.created_at).getTime()
  }
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    // The client only ever shows one calendar day, so it passes that day's
    // [from, to) range instead of downloading every note ever written. Its
    // polls also pass `since` (the newest note it already has), so most
    // polls return nothing instead of the whole day again. Without a range
    // (a tab still running an older bundle, which only needs today) it gets
    // the last MAX_RANGE_MS.
    const { from, to, since, limit } = req.query
    // With `limit`, the answer is { notes, total }: the newest `limit` notes
    // and how many the range has in all (null for `since` polls, which the
    // client counts itself — no count query needed). Without it, the old
    // plain array of every note, for tabs still running an older bundle.
    let limitN = null
    if (limit !== undefined) {
      limitN = parseInt(limit, 10)
      if (!(limitN >= 1 && limitN <= MAX_LIMIT)) {
        return res.status(400).json({ error: `limit must be between 1 and ${MAX_LIMIT}` })
      }
    }
    const withTotal = limitN !== null && since === undefined
    let query = supabase
      .from('notes')
      .select('id, author, content, created_at', withTotal ? { count: 'exact' } : undefined)
      .order('created_at', { ascending: false })
    if (from || to) {
      const fromMs = Date.parse(from)
      const toMs = Date.parse(to)
      if (Number.isNaN(fromMs) || Number.isNaN(toMs) || toMs <= fromMs || toMs - fromMs > MAX_RANGE_MS) {
        return res.status(400).json({ error: 'from and to must be valid dates at most 48h apart' })
      }
      query = query.gte('created_at', from).lt('created_at', to)
    } else {
      query = query.gte('created_at', new Date(Date.now() - MAX_RANGE_MS).toISOString())
    }
    if (since !== undefined) {
      if (Number.isNaN(Date.parse(since))) {
        return res.status(400).json({ error: 'since must be a valid date' })
      }
      // gte, not gt: API timestamps are whole milliseconds while created_at
      // keeps microseconds, so the client's newest note comes back again
      // (it dedupes by id) — gt could skip a note posted in that same ms.
      query = query.gte('created_at', since)
    }
    if (limitN !== null) query = query.limit(limitN)
    const { data, count, error } = await query
    if (error) return res.status(500).json({ error: error.message })
    // The app polls this every 10s per open tab, and each uncached poll is a
    // Function invocation billed as Fast Origin Transfer — a short edge
    // cache lets tabs viewing the same day share one response. Set only on
    // success so an error is never what gets cached.
    res.setHeader('Cache-Control', 's-maxage=10, stale-while-revalidate=30')
    const notes = data.map(toApiNote)
    if (limitN === null) return res.status(200).json(notes)
    return res.status(200).json({ notes, total: withTotal ? count ?? notes.length : null })
  }

  if (req.method === 'POST') {
    const { author, content } = req.body || {}
    const trimmedContent = typeof content === 'string' ? content.trim() : ''
    if (!trimmedContent) {
      return res.status(400).json({ error: 'content is required' })
    }
    // Write limits (see api/_lib/writeLimits.js): per IP first (free), then
    // across everyone with a head-only count — no rows leave the database.
    if (!takeIpWriteSlot(clientIp(req))) {
      return res.status(429).json({ error: TOO_MANY_WRITES_MESSAGE })
    }
    const recent = await supabase
      .from('notes')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', new Date(Date.now() - WRITE_WINDOW_MS).toISOString())
    if (recent.error) return res.status(500).json({ error: recent.error.message })
    if ((recent.count ?? 0) >= MAX_NOTES_PER_MINUTE) {
      return res.status(429).json({ error: TOO_MANY_WRITES_MESSAGE })
    }

    const { data, error } = await supabase
      .from('notes')
      .insert({
        author: (typeof author === 'string' ? author.trim() : '').slice(0, MAX_AUTHOR_LENGTH) || 'Ẩn danh',
        content: trimmedContent.slice(0, MAX_CONTENT_LENGTH)
      })
      .select('id, author, content, created_at')
      .single()
    if (error) return res.status(500).json({ error: error.message })
    return res.status(201).json(toApiNote(data))
  }

  res.setHeader('Allow', ['GET', 'POST'])
  return res.status(405).json({ error: `Method ${req.method} not allowed` })
}
