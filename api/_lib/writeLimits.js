// Write (POST) limits shared by both backends — api/*.js on Vercel and
// server/index.js locally — so they behave the same. Files under api/ whose
// path starts with "_" are not deployed as routes.
//
// Why: posting has no login, so without a cap one script could fill the
// Supabase free plan's 500 MB, and since every visitor downloads the notes
// of the day, a flooded day would also burn through the egress quotas.

// Per IP, per instance: a Vercel Function instance is reused while it's warm
// (and the Express server is a single process), so this catches a script
// hammering from one address. It's best effort — another instance has its
// own count — and generous, because people at the venue can share one
// address behind the carrier's or the venue's NAT.
export const MAX_WRITES_PER_IP_PER_MINUTE = 10
// Across everyone, checked against the database itself so every instance
// agrees: well above a busy concert minute, but a flood can add at most
// this many rows a minute.
export const MAX_NOTES_PER_MINUTE = 120
export const MAX_REPLIES_PER_MINUTE = 60
export const WRITE_WINDOW_MS = 60 * 1000
export const TOO_MANY_WRITES_MESSAGE = 'Đang có quá nhiều lời nhắn, bạn đợi một chút rồi gửi lại nhé'

const writesByIp = new Map()

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim()
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown'
}

// Records a write from this IP and says whether it's within the limit.
export function takeIpWriteSlot(ip, now = Date.now()) {
  const since = now - WRITE_WINDOW_MS
  const recent = (writesByIp.get(ip) || []).filter((t) => t > since)
  if (recent.length >= MAX_WRITES_PER_IP_PER_MINUTE) {
    writesByIp.set(ip, recent)
    return false
  }
  recent.push(now)
  writesByIp.set(ip, recent)
  // Keeps the map from growing without bound on a long-lived instance.
  if (writesByIp.size > 5000) {
    for (const [key, times] of writesByIp) {
      if (!times.some((t) => t > since)) writesByIp.delete(key)
    }
  }
  return true
}
