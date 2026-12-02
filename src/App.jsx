import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import arrowLeftIcon from './assets/theme/arrow-left.svg'
import arrowRightIcon from './assets/theme/arrow-right.svg'
import calendarIcon from './assets/theme/calendar.svg'
import chatIcon from './assets/theme/chat.svg'
import closeIcon from './assets/theme/close.svg'
import eyeIcon from './assets/theme/eye.svg'
import heartIcon from './assets/theme/heart.svg'
import listIcon from './assets/theme/list.svg'
import plusIcon from './assets/theme/plus.svg'
import sortIcon from './assets/theme/sort.svg'

// How often open screens check for new notes / replies, and for new reply
// counts on the topic list (topics themselves are seeded by hand and barely
// change). Every poll is a Vercel CDN request — 1M a month on the free plan —
// and a cache miss is also a Function call plus a Supabase query, so these
// trade a few seconds of freshness for staying within the plan. The API's
// edge caches (s-maxage) must be at least as long as these, or every poll
// from a tab misses the cache.
const POLL_INTERVAL_MS = 10000
const TOPICS_POLL_INTERVAL_MS = 30000
// How many of the day's newest notes to download (the API caps it at 200):
// the board shows at most MAX_VISIBLE_NOTES_DESKTOP, and the rest are
// spares that take the place of notes hidden after reading. The day's total
// comes with them, so the count and positions still cover every note.
const NOTES_FETCH_LIMIT = 150
// Picks up every image dropped into src/assets/photo/ automatically — add or
// remove files there and the slideshow adjusts, no code change needed.
const BG_IMAGES = Object.entries(
  import.meta.glob('./assets/photo/*.{jpg,jpeg,png,webp}', { eager: true, import: 'default' })
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, url]) => url)
// Same breakpoint as the .scatter-card mobile sizing in index.css, so the
// note count and card size shrink together.
const MOBILE_BREAKPOINT_PX = 600
const MAX_VISIBLE_NOTES_MOBILE = 30
const MAX_VISIBLE_NOTES_DESKTOP = 99

// Local calendar-day key (YYYY-MM-DD) for a timestamp, used to group notes
// by the day they were created on rather than a rolling time window.
function formatDateKey(timestampMs) {
  const d = new Date(timestampMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// [from, to) ISO timestamps spanning one local calendar day (a
// formatDateKey key), for asking /api/notes for just that day's notes.
function dayRange(dateKey) {
  const start = new Date(`${dateKey}T00:00:00`)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { from: start.toISOString(), to: end.toISOString() }
}

// Polling also pauses once nobody has touched the page for this long, so a
// screen left open on the site all day stops paying for updates too.
const IDLE_AFTER_MS = 10 * 60 * 1000
// Kept current by useActivityTracking.
let lastActivityAt = Date.now()

// Wraps a polling callback so its ticks are skipped while the tab is in the
// background or idle — every poll is a Vercel Function call billed as Fast
// Origin Transfer, and a tab left open but unseen would otherwise keep
// paying for updates nobody looks at. The next tick after the tab comes
// back (or the user touches the page again) catches up.
function whenActive(poll) {
  return () => {
    if (!document.hidden && Date.now() - lastActivityAt < IDLE_AFTER_MS) poll()
  }
}

// Records the last time the user interacted with the page, for whenActive.
// Listens in the capture phase so scrolls inside inner elements count too,
// and treats coming back to the tab as activity.
function useActivityTracking() {
  useEffect(() => {
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']
    function markActive() {
      lastActivityAt = Date.now()
    }
    function handleVisibilityChange() {
      if (!document.hidden) markActive()
    }
    for (const type of events) {
      document.addEventListener(type, markActive, { capture: true, passive: true })
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      for (const type of events) {
        document.removeEventListener(type, markActive, { capture: true })
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])
}

// Clock time for a note's creation, e.g. "09:05", "23:41".
function formatClockTime(createdAtMs) {
  if (!createdAtMs) return ''
  const d = new Date(createdAtMs)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

// Elapsed time for topics and replies in the design's Vietnamese units:
// "14p trước", "3 giờ trước", "81 ngày trước" — only the largest unit, so
// long-lived topics don't show counts like "72h54m trước".
function formatTopicElapsed(createdAtMs) {
  if (!createdAtMs) return ''
  const totalMinutes = Math.max(0, Math.floor((Date.now() - createdAtMs) / 60000))
  if (totalMinutes < 60) return `${totalMinutes}p trước`
  const hours = Math.floor(totalMinutes / 60)
  if (hours < 24) return `${hours} giờ trước`
  return `${Math.floor(hours / 24)} ngày trước`
}

// How many notes to scatter on screen at once — fewer on phones, where the
// full 99 makes the board feel cluttered. Re-evaluates on resize/rotate via
// the same 600px breakpoint the scatter-card CSS uses, so both shrink
// together instead of the note count and card size disagreeing.
function useMaxVisibleNotes() {
  const getValue = () =>
    window.innerWidth <= MOBILE_BREAKPOINT_PX ? MAX_VISIBLE_NOTES_MOBILE : MAX_VISIBLE_NOTES_DESKTOP
  const [maxVisible, setMaxVisible] = useState(getValue)

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`)
    function handleChange() {
      setMaxVisible(getValue())
    }
    mql.addEventListener('change', handleChange)
    return () => mql.removeEventListener('change', handleChange)
  }, [])

  return maxVisible
}

// Eye with a slash — notes are hidden, click to show them again.
function EyeOffIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
      <line x1="3" y1="21" x2="21" y2="3" />
    </svg>
  )
}

function HandPetIcon({ size = 20 }) {
  return (
    <span
      style={{
        fontSize: `${size}px`,
        lineHeight: 1,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        userSelect: 'none'
      }}
      aria-hidden="true"
    >
      🫳
    </span>
  )
}

function HandPinchIcon({ size = 20 }) {
  return (
    <span
      style={{
        fontSize: `${size}px`,
        lineHeight: 1,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        userSelect: 'none'
      }}
      aria-hidden="true"
    >
      🤏
    </span>
  )
}

function InteractionOverlay({ mode }) {
  const active = Boolean(mode)
  const [pos, setPos] = useState({ x: -200, y: -200 })
  const [isHolding, setIsHolding] = useState(false)
  const [isPatting, setIsPatting] = useState(false)
  const [particles, setParticles] = useState([])
  const [showToast, setShowToast] = useState(false)
  const isHoldingRef = useRef(false)
  const lastSpawnRef = useRef({ x: 0, y: 0, time: 0 })
  const pattingTimeoutRef = useRef(null)

  // Toggle body cursor: none class
  useEffect(() => {
    if (active) {
      document.body.classList.add('petting-mode-active')
    } else {
      document.body.classList.remove('petting-mode-active')
    }
    return () => {
      document.body.classList.remove('petting-mode-active')
    }
  }, [active])

  useEffect(() => {
    if (!active) {
      setParticles([])
      setShowToast(false)
      setIsHolding(false)
      setIsPatting(false)
      isHoldingRef.current = false
      setPos({ x: -200, y: -200 })
      return
    }

    setShowToast(true)
    const toastTimer = setTimeout(() => setShowToast(false), 3000)

    function spawnParticles(x, y, burstCount = null) {
      const isPinch = mode === 'pinch'
      const newBatch = []

      if (isPinch) {
        // Pinch mode: spawn "đủ ời, đau nha=))"
        const count = burstCount || 1
        for (let i = 0; i < count; i++) {
          const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
          const angle = Math.random() * Math.PI * 2
          const distance = 30 + Math.random() * 50
          const vx = Math.cos(angle) * distance
          const vy = -35 - Math.random() * 55
          const rotStart = (Math.random() * 20 - 10).toFixed(1)
          const rotDelta = (Math.random() * 30 - 15).toFixed(1)

          newBatch.push({
            id,
            x: x + (Math.random() * 16 - 8),
            y: y + (Math.random() * 16 - 8),
            vx,
            vy,
            rotStart,
            rotDelta,
            type: 'text',
            text: 'đủ ời, đau nha=))'
          })
        }
      } else {
        // Pet mode: 🌸 🥑 🩵 ✨
        const emojis = ['🌸', '🥑', '🩵', '✨', '🌸', '🥑', '🩵', '✨']
        const count = burstCount || (Math.random() < 0.65 ? 2 : 1)

        for (let i = 0; i < count; i++) {
          const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
          const angle = Math.random() * Math.PI * 2
          const distance = 40 + Math.random() * 65
          const vx = Math.cos(angle) * distance
          const vy = -35 - Math.random() * 65 // Bias upwards
          const rotStart = (Math.random() * 40 - 20).toFixed(1)
          const rotDelta = (Math.random() * 120 - 60).toFixed(1)
          const emoji = emojis[Math.floor(Math.random() * emojis.length)]
          const size = (1.3 + Math.random() * 0.7).toFixed(2)

          newBatch.push({
            id,
            x: x + (Math.random() * 20 - 10),
            y: y + (Math.random() * 20 - 10),
            vx,
            vy,
            rotStart,
            rotDelta,
            type: 'emoji',
            emoji,
            size
          })
        }
      }

      setParticles((prev) => [...prev.slice(-30), ...newBatch])
    }

    function handlePointerDown(e) {
      if (e.button && e.button !== 0) return

      const clientX = e.touches ? e.touches[0].clientX : e.clientX
      const clientY = e.touches ? e.touches[0].clientY : e.clientY
      if (typeof clientX !== 'number' || typeof clientY !== 'number') return

      isHoldingRef.current = true
      setIsHolding(true)
      setIsPatting(true)
      setPos({ x: clientX, y: clientY })
      lastSpawnRef.current = { x: clientX, y: clientY, time: performance.now() }
      spawnParticles(clientX, clientY, mode === 'pinch' ? 1 : 3)
    }

    function handlePointerMove(e) {
      const isTouch = !!e.touches && e.touches.length > 0
      const isMouseDown = (e.buttons & 1) === 1
      const isPressed = isMouseDown || isTouch

      const clientX = isTouch ? e.touches[0].clientX : e.clientX
      const clientY = isTouch ? e.touches[0].clientY : e.clientY
      if (typeof clientX !== 'number' || typeof clientY !== 'number') return

      setPos({ x: clientX, y: clientY })

      if (!isPressed) {
        if (isHoldingRef.current) {
          isHoldingRef.current = false
          setIsHolding(false)
          setIsPatting(false)
        }
        return
      }

      isHoldingRef.current = true
      setIsHolding(true)
      setIsPatting(true)

      if (pattingTimeoutRef.current) clearTimeout(pattingTimeoutRef.current)
      pattingTimeoutRef.current = setTimeout(() => setIsPatting(false), 220)

      const now = performance.now()
      const dx = clientX - lastSpawnRef.current.x
      const dy = clientY - lastSpawnRef.current.y
      const dist = Math.sqrt(dx * dx + dy * dy)

      const minDistance = mode === 'pinch' ? 35 : 22
      const minInterval = mode === 'pinch' ? 220 : 90

      if (dist > minDistance || (now - lastSpawnRef.current.time > minInterval && dist > 10)) {
        lastSpawnRef.current = { x: clientX, y: clientY, time: now }
        spawnParticles(clientX, clientY)
      }
    }

    function handlePointerUp() {
      isHoldingRef.current = false
      setIsHolding(false)
      setIsPatting(false)
    }

    window.addEventListener('mousedown', handlePointerDown, { passive: true })
    window.addEventListener('mousemove', handlePointerMove, { passive: true })
    window.addEventListener('mouseup', handlePointerUp, { passive: true })
    window.addEventListener('mouseleave', handlePointerUp, { passive: true })
    window.addEventListener('blur', handlePointerUp, { passive: true })

    window.addEventListener('touchstart', handlePointerDown, { passive: true })
    window.addEventListener('touchmove', handlePointerMove, { passive: true })
    window.addEventListener('touchend', handlePointerUp, { passive: true })
    window.addEventListener('touchcancel', handlePointerUp, { passive: true })

    return () => {
      clearTimeout(toastTimer)
      if (pattingTimeoutRef.current) clearTimeout(pattingTimeoutRef.current)
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('mousemove', handlePointerMove)
      window.removeEventListener('mouseup', handlePointerUp)
      window.removeEventListener('mouseleave', handlePointerUp)
      window.removeEventListener('blur', handlePointerUp)
      window.removeEventListener('touchstart', handlePointerDown)
      window.removeEventListener('touchmove', handlePointerMove)
      window.removeEventListener('touchend', handlePointerUp)
      window.removeEventListener('touchcancel', handlePointerUp)
    }
  }, [active, mode])

  // Cleanup old particles from DOM
  useEffect(() => {
    if (particles.length === 0) return
    const timer = setTimeout(() => {
      setParticles((prev) => prev.slice(5))
    }, 900)
    return () => clearTimeout(timer)
  }, [particles])

  if (!active) return null

  const isPinch = mode === 'pinch'
  const handEmoji = isPinch ? '🤏' : '🫳'
  const followerAnimClass = isPatting ? (isPinch ? ' is-pinching' : ' is-patting') : ''

  return (
    <div className="petting-overlay" aria-hidden="true">
      {showToast && (
        <div className="petting-toast">
          {isPinch
            ? '🤏 Chế độ véo má: Nhấn giữ chuột và chà lên ảnh idol nhé! =))'
            : '🫳 Nhấn giữ chuột và chà lên ảnh để xoa đầu idol nhé! 🌸🥑🩵✨'}
        </div>
      )}

      {pos.x >= 0 && (
        <div
          className={'petting-follower' + followerAnimClass}
          style={{ left: `${pos.x}px`, top: `${pos.y - 12}px` }}
        >
          {handEmoji}
        </div>
      )}

      {particles.map((p) =>
        p.type === 'text' ? (
          <div
            key={p.id}
            className="pinch-text-particle"
            style={{
              left: `${p.x}px`,
              top: `${p.y}px`,
              '--vx': `${p.vx}px`,
              '--vy': `${p.vy}px`,
              '--rot-start': `${p.rotStart}deg`,
              '--rot-delta': `${p.rotDelta}deg`
            }}
          >
            {p.text}
          </div>
        ) : (
          <div
            key={p.id}
            className="petting-particle"
            style={{
              left: `${p.x}px`,
              top: `${p.y}px`,
              fontSize: `${p.size}rem`,
              '--vx': `${p.vx}px`,
              '--vy': `${p.vy}px`,
              '--rot-start': `${p.rotStart}deg`,
              '--rot-delta': `${p.rotDelta}deg`
            }}
          >
            {p.emoji}
          </div>
        )
      )}
    </div>
  )
}

// Cross-fades to the next image in BG_IMAGES (looping back to the first)
// each time the caller advances `index` — driven by a click on the stage,
// not a timer.
function BackgroundSlideshow({ index }) {
  // Only photos that have been on screen get their background set — the
  // others would all download on load even at opacity 0, several MB per
  // visitor out of Vercel's monthly transfer for photos most people never
  // click through to. Seen ones keep theirs so they can fade out.
  const [seen, setSeen] = useState(() => new Set([index]))
  if (!seen.has(index)) setSeen(new Set(seen).add(index))

  // Downloads and decodes the next photo ahead of the click that shows it:
  // decoding these large photos mid cross-fade stalled frames for 50–80ms.
  useEffect(() => {
    if (BG_IMAGES.length < 2) return
    const img = new Image()
    img.src = BG_IMAGES[(index + 1) % BG_IMAGES.length]
    img.decode?.().catch(() => {})
  }, [index])

  return (
    <div className="bg-slideshow" aria-hidden="true">
      {BG_IMAGES.map((src, i) => (
        <div
          key={src}
          className="bg-slide"
          style={{
            backgroundImage: seen.has(i) || i === index ? `url(${src})` : undefined,
            opacity: i === index ? 1 : 0
          }}
        />
      ))}
    </div>
  )
}

// Deterministic pseudo-random in [0, 1) so each note keeps the same scatter
// position/rotation across re-renders and polling refreshes.
function seededRandom(seed) {
  let h = 0
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0
  }
  h ^= h << 13
  h ^= h >>> 17
  h ^= h << 5
  return ((h >>> 0) % 100000) / 100000
}

// Halton low-discrepancy sequence: the n-th point in base `base`, used to
// spread notes evenly across the board. Unlike per-note independent random
// coordinates (which can clump together purely by chance, especially with
// only a handful of notes), every prefix of a Halton sequence — the first
// note, the first two, the first three, and so on — stays well spread out
// on its own, regardless of how many notes end up on screen.
function halton(index, base) {
  let result = 0
  let f = 1 / base
  let i = index
  while (i > 0) {
    result += f * (i % base)
    i = Math.floor(i / base)
    f /= base
  }
  return result
}
const SCATTER_JITTER = 0.06

function clamp01(n) {
  return Math.min(1, Math.max(0, n))
}

function NoteScatterCard({ note, index, total, onClick, leaving, rank }) {
  // Halton point for this note's rank, nudged by a small note-id-seeded
  // jitter so cards don't look like they're sitting on a rigid sequence.
  // `rank` is the note's stable position among *all* of today's notes,
  // oldest-first (see NoteListView) — not `index` (its position among
  // just the currently-visible ones) — so a note's spot on the board
  // doesn't shift when an earlier note is hidden, or jump for every note
  // when a new one arrives (oldest-first means a new note is appended
  // after every existing rank instead of shifting them all up by one).
  const rLeft = clamp01(halton(rank + 1, 2) + (seededRandom(note.id + ':left') - 0.5) * SCATTER_JITTER)
  const rTop = clamp01(halton(rank + 1, 3) + (seededRandom(note.id + ':top') - 0.5) * SCATTER_JITTER)
  const rotate = (seededRandom(note.id + ':rot') * 16 - 8).toFixed(1)
  // Newest note (index 0) is fully opaque and on top; older notes fade and
  // sit further back in the stack.
  const opacity = Math.max(0.3, 1 - index * 0.12)
  const zIndex = total - index

  // rLeft/rTop place the CARD'S CENTER anywhere from 0% to 100% of the
  // container — including right up to the true edge — instead of keeping
  // the whole card inside a safety-margined box. A card whose center lands
  // near an edge simply hangs off it; .notes-stage clips the overflow
  // (`overflow: hidden`), so only the part still over the photo is shown.
  // Cards are as wide as the author's name, so they're centered with a
  // translate (in .scatter-card's transform) rather than a known width.
  const left = `${(rLeft * 100).toFixed(2)}%`
  const top = `${(rTop * 100).toFixed(2)}%`

  return (
    <div
      className={'scatter-card' + (leaving ? ' scatter-card-leaving' : '')}
      style={{ left, top, '--rotate': `${rotate}deg`, opacity, zIndex }}
      onClick={(e) => {
        e.stopPropagation()
        onClick(note)
      }}
    >
      <p className="note-meta note-meta-compact">{note.author}</p>
    </div>
  )
}

// Full-size readable version of a note, shown over a backdrop after
// clicking a shrunk scatter card.
function NoteExpandOverlay({ note, onClose, closing }) {
  return (
    <div
      className={'note-expand-overlay' + (closing ? ' note-expand-overlay-closing' : '')}
      onClick={onClose}
    >
      <div className="note-expand-card" onClick={(e) => e.stopPropagation()}>
        <p className="note-content">{note.content}</p>
        <p className="note-meta">
          — {note.author} · {formatClockTime(note.createdAt)}
        </p>
      </div>
    </div>
  )
}

// Golden firework palette (warm white core → amber), sampled from the
// concert reference.
const FIREWORK_COLORS = ['#fff8e1', '#ffeeb0', '#ffe08a', '#ffd166', '#ffc23d', '#ffad1f']
const FIREWORK_ROCKET_COUNT = 28
const FIREWORK_ROCKET_FLIGHT = 0.75
// Launches are spread over this window; the last one bursts at ~1.7s
// (launch + flight) and its sparks fade by ~3s, so the show lasts ~3s.
const FIREWORK_LAUNCH_WINDOW = 0.95
const FIREWORK_SHOW_LENGTH = 3

function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

// Rockets for one show: launch time (s), alternating bottom corners, and a
// burst point as fractions of the area below the header (x of its width,
// y of its height), kept to the upper part of it so the bursts cluster just
// under the menu.
function makeFireworkRockets() {
  return Array.from({ length: FIREWORK_ROCKET_COUNT }, (_, i) => ({
    at: (i / (FIREWORK_ROCKET_COUNT - 1)) * FIREWORK_LAUNCH_WINDOW,
    side: i % 2 === 0 ? 'left' : 'right',
    x: 0.12 + Math.random() * 0.76,
    y: 0.08 + Math.random() * 0.4,
    burst: false,
  }))
}

// One-shot welcome fireworks: rockets shoot up from both bottom corners and
// burst into golden streaks just under the header, drawn on a full-screen
// canvas layered between the page and the header (so sparks pass behind the
// header bar) — or over everything while
// `overPopup` is set — which removes itself once the show is over. Skipped
// entirely for users who prefer reduced motion.
function Fireworks({ overPopup }) {
  const canvasRef = useRef(null)
  const [done, setDone] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  )

  useEffect(() => {
    if (done) return
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let width = 0
    let height = 0
    // Top of the area the bursts aim for: the bottom of the header.
    let headerBottom = 0
    function resize() {
      width = window.innerWidth
      height = window.innerHeight
      headerBottom = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const rockets = makeFireworkRockets()
    // Sparks: burst streaks and rocket trail embers alike. Velocities are
    // in px/s and decay exponentially (drag), so a burst spreads fast then
    // hangs and droops under gravity, like the reference.
    const sparks = []
    const flashes = []
    const DRAG = 2.4
    const GRAVITY = 70

    function burst(x, y) {
      const radius = Math.min(width, height) * (0.24 + Math.random() * 0.09)
      // All 28 bursts overlap within ~2s, so this is kept modest to bound
      // the sparks alive at the peak (~28 × count) for slower phones.
      const count = 80
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.08
        // sqrt-ish spread keeps a dense glowing core with long outer rays.
        const speed = radius * DRAG * (0.25 + 0.75 * Math.sqrt(Math.random()))
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.9 + Math.random() * 0.4,
          color: pick(FIREWORK_COLORS),
          width: Math.random() < 0.5 ? 1.2 : 2,
          streak: 0.05,
        })
      }
      flashes.push({ x, y, radius: radius * 0.55, life: 0 })
    }

    // Show clock, advanced by the capped frame delta rather than wall time,
    // so a backgrounded tab (rAF paused) resumes the show where it left off
    // instead of bursting every pending rocket in one frame.
    let t = 0
    let last = null
    let frame = requestAnimationFrame(tick)

    function tick(now) {
      if (last === null) last = now
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      t += dt

      ctx.clearRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'lighter'

      for (const r of rockets) {
        if (r.burst || t < r.at) continue
        const u = Math.min((t - r.at) / FIREWORK_ROCKET_FLIGHT, 1)
        const eased = 1 - (1 - u) ** 2
        const x0 = r.side === 'left' ? 0 : width
        const x = x0 + (r.x * width - x0) * eased
        const targetY = headerBottom + r.y * (height - headerBottom)
        const y = height + (targetY - height) * eased
        // Rocket head and a few short-lived embers trailing behind it.
        ctx.fillStyle = '#fff3c4'
        ctx.beginPath()
        ctx.arc(x, y, 2.2, 0, Math.PI * 2)
        ctx.fill()
        for (let i = 0; i < 2; i++) {
          sparks.push({
            x,
            y,
            vx: (Math.random() - 0.5) * 40,
            vy: 30 + Math.random() * 40,
            life: 0,
            maxLife: 0.25 + Math.random() * 0.25,
            color: pick(FIREWORK_COLORS),
            width: 1.2,
            streak: 0,
          })
        }
        if (u >= 1) {
          r.burst = true
          burst(x, y)
        }
      }

      for (const f of flashes) {
        f.life += dt
        const alpha = Math.max(0, 1 - f.life / 0.35)
        if (alpha === 0) continue
        const glow = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius)
        glow.addColorStop(0, `rgba(255, 244, 200, ${0.55 * alpha})`)
        glow.addColorStop(1, 'rgba(255, 190, 60, 0)')
        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2)
        ctx.fill()
      }

      // Thousands of sparks are live at the peak, so instead of one stroke
      // each, they're batched into one path per (color, width, alpha step)
      // and each batch is stroked once.
      const batches = new Map()
      const decay = Math.exp(-DRAG * dt)
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]
        s.life += dt
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1)
          continue
        }
        s.vx *= decay
        s.vy = s.vy * decay + GRAVITY * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        const fade = 1 - s.life / s.maxLife
        // Late in life, sparks flicker like the reference's glitter.
        const alpha = fade * (fade < 0.5 && Math.random() < 0.3 ? 0.3 : 1)
        const alphaStep = Math.ceil(alpha * 5)
        const key = `${s.color}|${s.width}|${alphaStep}`
        let path = batches.get(key)
        if (!path) {
          path = new Path2D()
          batches.set(key, path)
        }
        path.moveTo(s.x, s.y)
        path.lineTo(s.x - s.vx * s.streak - 0.1, s.y - s.vy * s.streak)
      }
      ctx.lineCap = 'round'
      for (const [key, path] of batches) {
        const [color, lineWidth, alphaStep] = key.split('|')
        ctx.globalAlpha = alphaStep / 5
        ctx.strokeStyle = color
        ctx.lineWidth = lineWidth
        ctx.stroke(path)
      }
      ctx.globalAlpha = 1

      if (t < FIREWORK_SHOW_LENGTH || sparks.length > 0) {
        frame = requestAnimationFrame(tick)
      } else {
        setDone(true)
      }
    }

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [done])

  if (done) return null
  return (
    <canvas
      ref={canvasRef}
      className={'fireworks' + (overPopup ? ' fireworks-over-popup' : '')}
      aria-hidden="true"
    />
  )
}

// Concert Day 3 (local midnight); Day 4 is the day after.
const CONCERT_DATE = new Date(2026, 11, 5)
const DAY_MS = 24 * 60 * 60 * 1000

// Whole calendar days from today to the concert: 0 on Day 3, -1 on Day 4.
function daysUntilConcert(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((CONCERT_DATE - today) / DAY_MS)
}

// Popup shown over the page on every visit until the concert is over (see
// App), per the team's brief: "ARE YOU READY!!!!!!!" on top and "Cùng gửi
// tới Bơ đôi lời nha!!!" at the bottom, with "CÒN <n> NGÀY" in the middle
// before the concert and the day itself — "D3", "D4" — on the concert days
// (Figma iPhone 21 / Desktop 12). Same wording on phones and desktops; only
// the poster's shape and sizes differ (index.css). No programme name or
// logo anywhere: the team uses its colours, not its branding.
// Closes on the button, a backdrop click or Escape.
function CountdownPopup({ days, onClose, onFirstInteraction }) {
  // Lets App give the popup a history entry (so the phone back button closes
  // it) on the user's first tap/key while it's shown — not on load: Chrome
  // marks entries pushed without a user gesture as skippable, so back would
  // jump past it and leave the site. pointerup (not pointerdown) because
  // that's where a touch counts as a gesture. Registered here, so it only
  // runs while the popup is actually on screen (e.g. not behind the quiz).
  useEffect(() => {
    window.addEventListener('pointerup', onFirstInteraction, true)
    window.addEventListener('keydown', onFirstInteraction, true)
    return () => {
      window.removeEventListener('pointerup', onFirstInteraction, true)
      window.removeEventListener('keydown', onFirstInteraction, true)
    }
  }, [onFirstInteraction])

  useEffect(() => {
    function handleKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  // Focus the dialog itself on open, so keyboard/screen-reader users land in
  // it — not the × button: focused on page load (no click yet), browsers
  // treat that as keyboard focus and draw their focus ring around it. Tab
  // still reaches the button next, with its own ring (see index.css).
  const dialogRef = useRef(null)
  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  const isConcertDay = days <= 0
  // Day 3 is CONCERT_DATE itself (days === 0), Day 4 the day after.
  const concertDayLabel = `D${3 - days}`
  return (
    <div className="countdown-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="countdown-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={isConcertDay ? `Hôm nay là concert ${concertDayLabel}` : `Còn ${days} ngày đến concert`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="countdown-poster">
          <button type="button" className="countdown-close" onClick={onClose} aria-label="Đóng">
            <img src={closeIcon} alt="" />
          </button>
          <p className="countdown-title">
            <span>are you</span>
            <span>ready!!!!!!!</span>
          </p>
          <div className="countdown-main">
            {isConcertDay ? (
              <span className="countdown-big">{concertDayLabel}</span>
            ) : (
              <>
                <span className="countdown-word countdown-word-left">Còn</span>
                <span className="countdown-big">{days}</span>
                <span className="countdown-word">Ngày</span>
              </>
            )}
          </div>
          <p className="countdown-caption">
            <span>Cùng gửi tới Bơ đôi lời nha!!!</span>
          </p>
        </div>
      </div>
    </div>
  )
}

// Add more entries here to expose new pages as options next to the brand title.
const NAV_ITEMS = [{ key: 'confession', label: 'Góc tâm sự' }]

function AppHeader({ activePage, onNavigate }) {
  return (
    <header className="app-header">
      <div className="app-header-bar">
        <div className="app-header-inner">
          <button type="button" className="brand-button" onClick={() => onNavigate('notes')} aria-label="Súp Bơ – trang chủ">
            <span className="brand-title">supbo</span>
          </button>
          <nav className="nav-options">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                className={'nav-item' + (item.key === activePage ? ' nav-item-active' : '')}
                onClick={() => onNavigate(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </div>
    </header>
  )
}

// How many topics one page of the topic list shows: the design fits 4
// cards on a phone and 5 on desktop above the pager. Same breakpoint as
// useMaxVisibleNotes.
const TOPICS_PER_PAGE_MOBILE = 4
const TOPICS_PER_PAGE_DESKTOP = 5

function useIsMobile() {
  const query = `(max-width: ${MOBILE_BREAKPOINT_PX}px)`
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(query).matches)

  useEffect(() => {
    const mql = window.matchMedia(query)
    function handleChange() {
      setIsMobile(mql.matches)
    }
    mql.addEventListener('change', handleChange)
    return () => mql.removeEventListener('change', handleChange)
  }, [query])

  return isMobile
}

// "← 1/3 →" pager shared by the topic list and a topic's replies. Hidden
// when everything fits on one page.
function Pager({ page, totalPages, onChange }) {
  if (totalPages <= 1) return null
  return (
    <div className="pager">
      <button
        type="button"
        className="pager-btn"
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        aria-label="Trang trước"
      >
        <img src={arrowLeftIcon} alt="" />
      </button>
      <span className="pager-label">
        {page}/{totalPages}
      </span>
      <button
        type="button"
        className="pager-btn"
        onClick={() => onChange(page + 1)}
        disabled={page >= totalPages}
        aria-label="Trang sau"
      >
        <img src={arrowRightIcon} alt="" />
      </button>
    </div>
  )
}

function TopicListView({ topics, error, onTopicClick, loaded, page, onPageChange }) {
  const perPage = useIsMobile() ? TOPICS_PER_PAGE_MOBILE : TOPICS_PER_PAGE_DESKTOP
  // Topics are few and seeded by hand (no create API), so the whole list
  // is already here from /api/topics — paging it client-side costs no
  // extra requests. Clamped so a resize to fewer pages, or a topic removed
  // between polls, never leaves an empty page on screen.
  const totalPages = Math.max(1, Math.ceil(topics.length / perPage))
  const currentPage = Math.min(page, totalPages)
  const pageTopics = topics.slice((currentPage - 1) * perPage, currentPage * perPage)

  return (
    <div className="page page-confession">
      <h1 className="page-title">Góc tâm sự</h1>

      {error && <p className="error">{error}</p>}

      {!loaded && !error && <p className="empty-state">Đang tải...</p>}
      {loaded && topics.length === 0 && !error && <p className="empty-state">Chưa có chủ đề nào.</p>}

      <ul className="topic-list">
        {pageTopics.map((topic) => (
          <li key={topic.id} className="glass-card topic-card" onClick={() => onTopicClick(topic)}>
            <p className="topic-title">{topic.title}</p>
            <p className="topic-reply-row">
              <span className="topic-reply-number">{topic.replyCount}</span>
              <span>Tình iu gửi đến bạn học Nguyễn Mạnh Cường</span>
            </p>
            {/* The design says "Update …", but the API only knows when a
                topic was created, so that's what this tells. */}
            <p className="topic-time">Tạo {formatTopicElapsed(topic.createdAt)}</p>
          </li>
        ))}
      </ul>

      <Pager
        page={currentPage}
        totalPages={totalPages}
        onChange={(newPage) => {
          onPageChange(newPage)
          window.scrollTo(0, 0)
        }}
      />
    </div>
  )
}

function ReplyItem({ reply }) {
  return (
    <li className="glass-card reply-card">
      <p className="reply-content">{reply.content}</p>
      <p className="reply-time">{formatTopicElapsed(reply.createdAt)}</p>
    </li>
  )
}

const REPLY_ORDERS = [
  { key: 'desc', label: 'Mới nhất' },
  { key: 'asc', label: 'Sớm nhất' }
]

// "Đọc theo" pill with its dropdown of reply orders. Closes on a pick, a
// tap anywhere else or Escape.
function SortMenu({ order, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    function handlePointerDown(e) {
      if (!ref.current?.contains(e.target)) setOpen(false)
    }
    function handleKey(e) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open])

  return (
    <div className="sort-menu" ref={ref}>
      <button
        type="button"
        className="glass-pill sort-button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <img src={sortIcon} alt="" />
        Đọc theo
      </button>
      {open && (
        <ul className="sort-options" role="listbox" aria-label="Thứ tự đọc">
          {REPLY_ORDERS.map((option) => (
            <li key={option.key}>
              <button
                type="button"
                role="option"
                aria-selected={option.key === order}
                className={'sort-option' + (option.key === order ? ' sort-option-active' : '')}
                onClick={() => {
                  setOpen(false)
                  onChange(option.key)
                }}
              >
                {option.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TopicDetailView({
  topic,
  replies,
  page,
  totalPages,
  order,
  error,
  onAddClick,
  onPageChange,
  onOrderChange,
  loaded
}) {
  function goToPage(newPage) {
    onPageChange(newPage)
    // Instant, not smooth: the reply list's height changes as soon as the
    // new page's data arrives, which cuts an in-progress smooth scroll short.
    window.scrollTo(0, 0)
  }

  return (
    <div className="page page-confession page-topic">
      <h1 className="page-title topic-detail-title">{topic.title}</h1>

      <div className="reply-toolbar">
        <SortMenu order={order} onChange={onOrderChange} />
      </div>

      {error && <p className="error">{error}</p>}

      {!loaded && !error && <p className="empty-state">Đang tải...</p>}
      {loaded && replies.length === 0 && !error && <p className="empty-state">Chưa có câu trả lời nào.</p>}

      <ul className="reply-list">
        {replies.map((reply) => (
          <ReplyItem key={reply.id} reply={reply} />
        ))}
      </ul>

      <Pager page={page} totalPages={totalPages} onChange={goToPage} />

      {/* Not in the design, but it's the only way to reply. */}
      <button className="fab" onClick={onAddClick} aria-label="Trả lời" title="Trả lời">
        <img src={plusIcon} alt="" />
      </button>
    </div>
  )
}

function ReplyCreateView({ topic, onCancel, onCreated }) {
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    if (!content.trim()) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/topics/${topic.id}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content })
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'HTTP ' + res.status)
      }
      onCreated()
    } catch (err) {
      setError('Gửi câu trả lời thất bại: ' + err.message)
      setSubmitting(false)
    }
  }

  return (
    <div className="page">
      <button className="back-link" onClick={onCancel} aria-label="Quay lại">
        ←
      </button>
      <h1>Trả lời</h1>
      <p className="subtitle">{topic.title}</p>
      <form className="note-form" onSubmit={handleSubmit}>
        <textarea
          placeholder="Viết câu trả lời..."
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={1000}
          rows={6}
          required
          autoFocus
        />
        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={submitting}>
            Hủy
          </button>
          <button type="submit" disabled={submitting}>
            {submitting ? 'Đang gửi...' : 'Gửi trả lời'}
          </button>
        </div>
      </form>
    </div>
  )
}

// Owns its own list/detail/create navigation so App() only needs to mount it
// for the 'confession' page, same as NoteListView owns scatter/list toggling.
function ConfessionPage({ pushScreen }) {
  const [view, setView] = useState('list')
  const [topics, setTopics] = useState([])
  const [topicsLoaded, setTopicsLoaded] = useState(false)
  const [error, setError] = useState('')
  const [selectedTopic, setSelectedTopic] = useState(null)
  // Kept here, not in TopicListView, so coming back from a topic returns to
  // the page of the list it was opened from.
  const [topicsPage, setTopicsPage] = useState(1)
  const [replies, setReplies] = useState([])
  const [repliesLoaded, setRepliesLoaded] = useState(false)
  const [repliesError, setRepliesError] = useState('')
  const [repliesPage, setRepliesPage] = useState(1)
  const [repliesTotalPages, setRepliesTotalPages] = useState(1)
  // 'desc' (newest first, shown by default) or 'asc' (oldest first, the
  // API's default when no order is sent) — the "Đọc theo" menu.
  const [repliesOrder, setRepliesOrder] = useState('desc')
  // Bumped on every loadReplies call; a response only applies if no newer
  // call started since. Otherwise a slow answer for the previous topic, or
  // an in-flight poll of the page just left, lands after the newer one and
  // shows the wrong topic's replies or snaps the page back.
  const repliesRequestRef = useRef(0)

  const loadTopics = useCallback(async () => {
    try {
      const res = await fetch('/api/topics')
      if (!res.ok) throw new Error('HTTP ' + res.status)
      setTopics(await res.json())
      setError('')
    } catch (err) {
      setError('Không tải được chủ đề: ' + err.message)
    } finally {
      setTopicsLoaded(true)
    }
  }, [])

  const loadReplies = useCallback(async (topicId, page, order) => {
    const requestId = ++repliesRequestRef.current
    const isLatest = () => repliesRequestRef.current === requestId
    try {
      const res = await fetch(`/api/topics/${topicId}/replies?${new URLSearchParams({ page, order })}`)
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      if (!isLatest()) return
      setReplies(data.replies)
      setRepliesPage(data.page)
      setRepliesTotalPages(data.totalPages)
      setRepliesError('')
    } catch (err) {
      if (isLatest()) setRepliesError('Không tải được câu trả lời: ' + err.message)
    } finally {
      if (isLatest()) setRepliesLoaded(true)
    }
  }, [])

  useEffect(() => {
    loadTopics()
    if (view !== 'list') return
    const interval = setInterval(whenActive(loadTopics), TOPICS_POLL_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [loadTopics, view])

  useEffect(() => {
    if (view !== 'detail' || !selectedTopic) return
    loadReplies(selectedTopic.id, repliesPage, repliesOrder)
    const interval = setInterval(
      whenActive(() => loadReplies(selectedTopic.id, repliesPage, repliesOrder)),
      POLL_INTERVAL_MS
    )
    return () => clearInterval(interval)
  }, [loadReplies, view, selectedTopic, repliesPage, repliesOrder])

  function openTopic(topic) {
    pushScreen(() => setView('list'))
    setSelectedTopic(topic)
    // Clear the previously opened topic's replies (and its pager) so they
    // don't show under this topic's title while its own load is in flight.
    setReplies([])
    setRepliesTotalPages(1)
    setRepliesError('')
    setRepliesPage(1)
    setRepliesLoaded(false)
    setView('detail')
  }

  if (view === 'detail' && selectedTopic) {
    return (
      <TopicDetailView
        topic={selectedTopic}
        replies={replies}
        page={repliesPage}
        totalPages={repliesTotalPages}
        order={repliesOrder}
        error={repliesError}
        loaded={repliesLoaded}
        onAddClick={() => {
          pushScreen(() => setView('detail'))
          setView('create-reply')
        }}
        onPageChange={setRepliesPage}
        onOrderChange={(order) => {
          if (order === repliesOrder) return
          // The current page's number means something else in the other
          // order, so start again from its first page.
          setRepliesOrder(order)
          setRepliesPage(1)
          setReplies([])
          setRepliesLoaded(false)
        }}
      />
    )
  }

  if (view === 'create-reply' && selectedTopic) {
    return (
      <ReplyCreateView
        topic={selectedTopic}
        onCancel={() => window.history.back()}
        onCreated={async () => {
          // Show the new reply: newest-first it's at the top of page 1;
          // oldest-first it lands on the last page — request a page far
          // beyond what's known and let the API clamp it to the real last
          // page.
          await loadReplies(
            selectedTopic.id,
            repliesOrder === 'desc' ? 1 : Number.MAX_SAFE_INTEGER,
            repliesOrder
          )
          window.history.back()
        }}
      />
    )
  }

  return (
    <TopicListView
      topics={topics}
      error={error}
      onTopicClick={openTopic}
      loaded={topicsLoaded}
      page={topicsPage}
      onPageChange={setTopicsPage}
    />
  )
}

function NoteListView({
  notes,
  total,
  error,
  onAddClick,
  loaded,
  readNoteIds,
  onNoteRead,
  selectedDate,
  onSelectDate
}) {
  const [displayMode, setDisplayMode] = useState('scatter')
  const [expandedNote, setExpandedNote] = useState(null)
  const [overlayClosing, setOverlayClosing] = useState(false)
  const [leavingId, setLeavingId] = useState(null)
  const [bgIndex, setBgIndex] = useState(0)
  const [notesHidden, setNotesHidden] = useState(false)
  const [interactionMode, setInteractionMode] = useState(null)
  const todayKey = formatDateKey(Date.now())
  const maxVisibleNotes = useMaxVisibleNotes()
  const actionsRef = useRef(null)
  const naturalActionsWidthRef = useRef(null)
  const [dateIconOnly, setDateIconOnly] = useState(false)

  // Collapses the date-picker to an icon (no visible day/month/year text)
  // only once the header controls genuinely don't fit their available
  // width — instead of guessing a fixed screen-width breakpoint, which
  // wouldn't catch e.g. a larger OS/browser font size doing the same thing
  // at an otherwise "fine" viewport width.
  //
  // Measures .list-header (this row's parent) instead of the actions row
  // itself: .list-header-actions has no explicit width, so it always
  // shrink-wraps to fit whatever it's currently showing — once collapsed,
  // its own clientWidth shrinks right along with it and permanently looks
  // "not overflowing" even with plenty of room to spare. .list-header's
  // width comes from the page layout instead, unaffected by its child's
  // collapsed/expanded state, so it's safe to compare against.
  //
  // naturalActionsWidthRef freezes the row's fully-expanded width the
  // first time it's measured (buttons are fixed-size circles and the date
  // text is always the same DD/MM/YYYY digit count, so this stays valid)
  // — comparing against a frozen baseline instead of re-measuring the
  // already-collapsed row avoids flip-flopping between the two states.
  useEffect(() => {
    const el = actionsRef.current
    const header = el && el.parentElement
    if (!el || !header) return

    function measureAndDecide() {
      const headerWidth = header.clientWidth
      // 0 means this hasn't actually been laid out yet (e.g. a hidden
      // ancestor, or a stray callback firing before the first real
      // layout) rather than a genuinely 0px-wide screen — skip it
      // instead of freezing a bogus "always collapsed" baseline.
      if (headerWidth === 0) return

      const isRow = getComputedStyle(header).flexDirection === 'row'
      let availableWidth = headerWidth
      if (isRow) {
        // Side by side with a subtitle, if the header has one (the concert
        // theme moved it into the app header) — only the leftover width
        // after it (and the row's own gap) is available to the actions row.
        const subtitle = header.querySelector('.subtitle')
        const headerGap = parseFloat(getComputedStyle(header).columnGap) || 0
        availableWidth -= (subtitle ? subtitle.getBoundingClientRect().width : 0) + headerGap
      }

      if (naturalActionsWidthRef.current == null && !dateIconOnly) {
        const children = [...el.children]
        const gapTotal = 8 * Math.max(0, children.length - 1)
        naturalActionsWidthRef.current =
          children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) + gapTotal
      }
      if (naturalActionsWidthRef.current != null) {
        setDateIconOnly(availableWidth < naturalActionsWidthRef.current)
      }
    }

    measureAndDecide()
    const observer = new ResizeObserver(measureAndDecide)
    observer.observe(header)
    return () => observer.disconnect()
  }, [dateIconOnly])

  // Memoized: with thousands of notes in a day, filtering and ranking them
  // on every unrelated re-render (overlay open/close, view toggle, …) adds
  // up; these only change when the notes or the day do.
  const todaysNotes = useMemo(
    () => notes.filter((note) => formatDateKey(note.createdAt) === selectedDate),
    [notes, selectedDate]
  )
  // The API sends only the newest notes (NOTES_FETCH_LIMIT) plus the day's
  // total, so count from the total.
  const dateNoteCount = Math.max(total, todaysNotes.length)
  const visibleNotes = useMemo(
    () => todaysNotes.filter((note) => !readNoteIds.has(note.id)).slice(0, maxVisibleNotes),
    [todaysNotes, readNoteIds, maxVisibleNotes]
  )

  // Each note's scatter position is keyed off its rank here, oldest-first
  // among *all* of today's notes (not just the currently-visible ones) —
  // so hiding a note doesn't reshuffle where the others sit, and a brand
  // new note (always the newest) only ever gets appended a rank, instead
  // of bumping every existing note's rank/position up by one the way
  // sorting newest-first would. Only the newest notes are loaded, so a
  // note's rank counts back from the day's total: the newest is total - 1.
  const rankById = useMemo(() => {
    const newestFirst = [...todaysNotes].sort((a, b) => b.createdAt - a.createdAt)
    const last = Math.max(total, newestFirst.length) - 1
    return new Map(newestFirst.map((note, i) => [note.id, last - i]))
  }, [todaysNotes, total])

  // Plays the overlay's fade-out and the scatter card's shrink-out at the
  // same time, then hides the note for the rest of this browser session
  // (readNoteIds, reset on reload) only once the card's animation has
  // actually finished — instead of both vanishing instantly.
  function closeExpandedNote() {
    const note = expandedNote
    if (!note) return
    setOverlayClosing(true)
    setLeavingId(note.id)
    setTimeout(() => {
      setExpandedNote(null)
      setOverlayClosing(false)
    }, 200)
    setTimeout(() => {
      onNoteRead(note.id)
      setLeavingId((id) => (id === note.id ? null : id))
    }, 320)
  }

  function handleAdvanceBg() {
    setBgIndex((i) => (i + 1) % BG_IMAGES.length)
  }

  return (
    <div className="page page-list">
      {/* Pet/pinch modes temporarily disabled for the concert theme.
      <InteractionOverlay mode={interactionMode} /> */}
      <p className="list-heading">
        Hãy gửi tới anh tài 14 casper
        <br />
        một lời yêu thương nhé
      </p>
      <div className="list-header">
        <div className="list-header-actions" ref={actionsRef}>
          <div className={'date-picker-wrap' + (dateIconOnly ? ' date-picker-icon-only' : '')}>
            <input
              type="date"
              className={'date-picker' + (dateIconOnly ? ' date-picker-icon-only' : '')}
              value={selectedDate}
              max={todayKey}
              onChange={(e) => onSelectDate(e.target.value || todayKey)}
              aria-label="Chọn ngày xem note"
            />
            {dateIconOnly && (
              <span className="date-picker-icon-overlay">
                <img src={calendarIcon} alt="" />
              </span>
            )}
          </div>
          {/* Grouped so the date pill sits at the left and these at the right
              (space-between) while staying two children for the width check
              above. */}
          <div className="list-header-buttons">
            {/* Pet/pinch buttons temporarily disabled for the concert theme.
            <button
              className={'all-btn' + (interactionMode === 'pet' ? ' all-btn-active' : '')}
              onClick={() => setInteractionMode((m) => (m === 'pet' ? null : 'pet'))}
              aria-label={interactionMode === 'pet' ? 'Tắt chế độ xoa đầu' : 'Bật chế độ xoa đầu 🫳'}
              title={interactionMode === 'pet' ? 'Tắt chế độ xoa đầu' : 'Bật chế độ xoa đầu 🫳'}
            >
              <HandPetIcon size={20} />
            </button>
            <button
              className={'all-btn' + (interactionMode === 'pinch' ? ' all-btn-active-pinch' : '')}
              onClick={() => setInteractionMode((m) => (m === 'pinch' ? null : 'pinch'))}
              aria-label={interactionMode === 'pinch' ? 'Tắt chế độ véo má' : 'Bật chế độ véo má 🤏'}
              title={interactionMode === 'pinch' ? 'Tắt chế độ véo má' : 'Bật chế độ véo má 🤏'}
            >
              <HandPinchIcon size={20} />
            </button>
            */}
            <button
              className="all-btn"
              onClick={() => setNotesHidden((hidden) => !hidden)}
              aria-label={notesHidden ? 'Hiện note' : 'Ẩn note'}
              title={notesHidden ? 'Hiện note' : 'Ẩn note'}
            >
              {/* The design's icons come with their own ring and glow; the
                  toggled-state glyphs get the same ring from CSS. */}
              {notesHidden ? (
                <span className="all-btn-ring">
                  <EyeOffIcon size={16} />
                </span>
              ) : (
                <img className="all-btn-img" src={eyeIcon} alt="" />
              )}
            </button>
            <button
              className="all-btn"
              onClick={() => setDisplayMode((mode) => (mode === 'scatter' ? 'list' : 'scatter'))}
              aria-label={displayMode === 'scatter' ? 'Xem dạng danh sách' : 'Xem ngẫu nhiên'}
              title={displayMode === 'scatter' ? 'Xem dạng danh sách' : 'Xem ngẫu nhiên'}
            >
              {/* Shows the view you'd switch to: lines for the list, a
                  speech bubble for the name tags (Figma iPhone 25). */}
              <img className="all-btn-img" src={displayMode === 'scatter' ? listIcon : chatIcon} alt="" />
            </button>
          </div>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="notes-stage" onClick={handleAdvanceBg}>
        <BackgroundSlideshow index={bgIndex} />
        {notesHidden ? null : displayMode === 'scatter' ? (
          <div className="scatter-board">
            {visibleNotes.map((note, index) => (
              <NoteScatterCard
                key={note.id}
                note={note}
                index={index}
                total={visibleNotes.length}
                onClick={setExpandedNote}
                leaving={note.id === leavingId}
                rank={rankById.get(note.id)}
              />
            ))}
          </div>
        ) : (
          <ul className="note-list-scroll" onClick={(e) => e.stopPropagation()}>
            {visibleNotes.map((note) => (
              <NoteListItem key={note.id} note={note} onClick={setExpandedNote} leaving={note.id === leavingId} />
            ))}
          </ul>
        )}
      </div>

      {/* The count with the add button: stacked on phones, side by side on
          desktop (index.css). */}
      <div className="list-footer">
        {/* Only once the day has loaded: while switching days the list is
            empty, and "0" would flash before the real count. */}
        {loaded ? (
          <p className="love-count-text">
            Hôm nay có <span className="love-count-number">{dateNoteCount}</span> lời thương gửi tới Bạn học Mạnh
            Bơ <img className="love-count-heart" src={heartIcon} alt="" />
          </p>
        ) : (
          !error && <p className="love-count-text">Đang tải...</p>
        )}

        {/* In the page flow under the count, where the design puts it, rather
            than pinned to the corner like the reply button. */}
        <button className="fab fab-inline" onClick={onAddClick} aria-label="Thêm note" title="Thêm note">
          <img src={plusIcon} alt="" />
        </button>
      </div>

      {expandedNote && (
        <NoteExpandOverlay note={expandedNote} onClose={closeExpandedNote} closing={overlayClosing} />
      )}
    </div>
  )
}

// A note in list mode (Figma iPhone 25 / Desktop 11): a frosted card with
// the author and the start of the message. Tapping it opens the full note,
// and closing that hides it like a name tag in scatter mode.
function NoteListItem({ note, onClick, leaving }) {
  return (
    <li className={'glass-card note-list-card' + (leaving ? ' note-list-card-leaving' : '')}>
      <button type="button" className="note-list-card-button" onClick={() => onClick(note)}>
        <span className="note-list-author">{note.author}</span>
        <span className="note-list-content">{note.content}</span>
      </button>
    </li>
  )
}

function NoteCreateView({ onCancel, onCreated }) {
  const [author, setAuthor] = useState('')
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    if (!content.trim()) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author, content })
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'HTTP ' + res.status)
      }
      onCreated(await res.json())
    } catch (err) {
      setError('Gửi note thất bại: ' + err.message)
      setSubmitting(false)
    }
  }

  return (
    <div className="page">
      <button className="back-link" onClick={onCancel} aria-label="Quay lại">
        ←
      </button>
      <h1>Viết note mới</h1>

      <form className="note-form" onSubmit={handleSubmit}>
        <input
          type="text"
          placeholder="Tên của bạn (không bắt buộc)"
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
          maxLength={50}
          autoFocus
        />
        <textarea
          placeholder="Viết note ở đây..."
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={1000}
          rows={6}
          required
        />
        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={submitting}>
            Hủy
          </button>
          <button type="submit" disabled={submitting}>
            {submitting ? 'Đang gửi...' : 'Gửi note'}
          </button>
        </div>
      </form>
    </div>
  )
}

const DEFAULT_QUIZ = {
  title: '🔒 Em là ai?',
  subtitle: 'Trả lời đúng các câu hỏi để vào trang nhé!',
  timeLimit: 30,
  questions: [
    {
      id: 'q1',
      type: 'choice',
      question: 'Ngày 14 Casper chính thức debut theo đuổi sự nghiệp âm nhạc?',
      options: [
        { label: 'A', text: '19/8/2019', value: '19/8/2019' },
        { label: 'B', text: '18/9/2018', value: '18/9/2018' },
        { label: 'C', text: '19/8/2018', value: '19/8/2018' },
        { label: 'D', text: '18/9/2019', value: '18/9/2019' }
      ]
    },
    {
      id: 'q2',
      type: 'text',
      question: 'MV solo cá nhân mới ra mắt của 14 Casper gần đây nhất?',
      hint: '(viết hoa đầu các chữ)',
      placeholder: 'Nhập tên MV...'
    },
    {
      id: 'q3',
      type: 'choice',
      question: 'MV nào của 14 Casper chạm mốc 100tr views đầu tiên?',
      options: [
        { label: 'A', text: 'Một Đời', value: 'Một Đời' },
        { label: 'B', text: 'Bao Tiền Một Mớ Bình Yên', value: 'Bao Tiền Một Mớ Bình Yên' },
        { label: 'C', text: 'Người Tốt Nhất Cho Em', value: 'Người Tốt Nhất Cho Em' },
        { label: 'D', text: 'Có Ai Ở Đây Không', value: 'Có Ai Ở Đây Không' }
      ]
    }
  ]
}

function QuizGate({ onPass }) {
  const [quiz, setQuiz] = useState(DEFAULT_QUIZ)
  const [answers, setAnswers] = useState({})
  const [timeLeft, setTimeLeft] = useState(30)
  const [error, setError] = useState('')
  const [shaking, setShaking] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Fetch quiz questions from data file via backend
  useEffect(() => {
    fetch('/api/quiz')
      .then((res) => res.json())
      .then((data) => {
        if (data && Array.isArray(data.questions) && data.questions.length > 0) {
          setQuiz(data)
          if (data.timeLimit && typeof data.timeLimit === 'number') {
            setTimeLeft(data.timeLimit)
          }
        }
      })
      .catch(() => {
        // Fallback to DEFAULT_QUIZ
      })
  }, [])

  useEffect(() => {
    if (timeLeft <= 0) return
    const timer = setTimeout(() => setTimeLeft((t) => t - 1), 1000)
    return () => clearTimeout(timer)
  }, [timeLeft])

  // Block copy, right-click, screenshots, and dev-tools while quiz is active
  useEffect(() => {
    function blockCopy(e) { e.preventDefault() }
    function blockContext(e) { e.preventDefault() }
    function blockKeys(e) {
      const k = e.key.toLowerCase()
      if (
        e.key === 'PrintScreen' ||
        (e.ctrlKey && ['c', 'a', 'p', 'u', 's'].includes(k)) ||
        (e.ctrlKey && e.shiftKey && ['i', 'j', 'c'].includes(k)) ||
        e.key === 'F12'
      ) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    function blockDrag(e) { e.preventDefault() }

    document.addEventListener('copy', blockCopy, true)
    document.addEventListener('cut', blockCopy, true)
    document.addEventListener('contextmenu', blockContext, true)
    document.addEventListener('keydown', blockKeys, true)
    document.addEventListener('dragstart', blockDrag, true)
    document.addEventListener('selectstart', blockCopy, true)

    return () => {
      document.removeEventListener('copy', blockCopy, true)
      document.removeEventListener('cut', blockCopy, true)
      document.removeEventListener('contextmenu', blockContext, true)
      document.removeEventListener('keydown', blockKeys, true)
      document.removeEventListener('dragstart', blockDrag, true)
      document.removeEventListener('selectstart', blockCopy, true)
    }
  }, [])

  function handleRetry() {
    setAnswers({})
    setTimeLeft(quiz.timeLimit || 30)
    setError('')
    setShaking(false)
  }

  function handleAnswerChange(questionId, value) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (timeLeft <= 0 || submitting) return

    setSubmitting(true)
    setError('')

    try {
      const res = await fetch('/api/quiz/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers })
      })
      const data = await res.json()

      if (data.valid) {
        sessionStorage.setItem('quizPassed', '1')
        onPass()
      } else {
        setError(data.error || 'Sai rồi! Bạn có thật sự là fan của 14 Casper không? 🤔')
        setShaking(true)
        setTimeout(() => setShaking(false), 500)
      }
    } catch {
      setError('Lỗi kết nối máy chủ. Vui lòng thử lại!')
    } finally {
      setSubmitting(false)
    }
  }

  const expired = timeLeft <= 0
  const maxTime = quiz.timeLimit || 30
  const questions = quiz.questions || []
  const isAllAnswered = questions.length > 0 && questions.every((q) => {
    const val = answers[q.id]
    return typeof val === 'string' && val.trim().length > 0
  })

  return (
    <div className="quiz-gate">
      <div className={'quiz-card' + (shaking ? ' quiz-shake' : '')}>
        <h1 className="quiz-title">{quiz.title || '🔒 Em là ai?'}</h1>
        <p className="quiz-subtitle">{quiz.subtitle || 'Trả lời đúng các câu hỏi để vào trang nhé!'}</p>

        <div className="quiz-timer-bar">
          <div
            className={'quiz-timer-fill' + (timeLeft <= 10 ? ' quiz-timer-danger' : '')}
            style={{ width: `${Math.max(0, (timeLeft / maxTime) * 100)}%` }}
          />
        </div>
        <p className={'quiz-timer-text' + (timeLeft <= 10 ? ' quiz-timer-danger-text' : '')}>
          ⏱ {timeLeft}s
        </p>

        {expired ? (
          <div className="quiz-expired">
            <p className="quiz-expired-text">⏰ Hết giờ rồi!</p>
            <button type="button" className="quiz-retry-btn" onClick={handleRetry}>
              Thử lại
            </button>
          </div>
        ) : (
          <form className="quiz-form" onSubmit={handleSubmit}>
            <div className="quiz-questions-scroll">
              {questions.map((q, idx) => (
                <div key={q.id || idx} className="quiz-question">
                  <p className="quiz-q-label">Câu {idx + 1}:</p>
                  <p className="quiz-q-text">
                    {q.question}
                    {q.hint && <span className="quiz-hint"> {q.hint}</span>}
                  </p>

                  {q.type === 'choice' && Array.isArray(q.options) && (
                    <div className="quiz-options">
                      {q.options.map((opt) => (
                        <button
                          key={opt.value + opt.label}
                          type="button"
                          className={'quiz-option' + (answers[q.id] === opt.value ? ' quiz-option-selected' : '')}
                          onClick={() => handleAnswerChange(q.id, opt.value)}
                        >
                          <span className="quiz-option-label">{opt.label}.</span>
                          {opt.text}
                        </button>
                      ))}
                    </div>
                  )}

                  {q.type === 'text' && (
                    <input
                      type="text"
                      className="quiz-input"
                      placeholder={q.placeholder || 'Nhập câu trả lời...'}
                      value={answers[q.id] || ''}
                      onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                      maxLength={100}
                    />
                  )}
                </div>
              ))}
            </div>

            {error && <p className="quiz-error">{error}</p>}

            <button
              type="submit"
              className="quiz-submit-btn"
              disabled={!isAllAnswered || submitting}
            >
              {submitting ? 'Đang kiểm tra...' : 'Xác nhận'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

export default function App() {
  // Entry quiz gate disabled — visitors go straight to the site.
  // const [quizPassed, setQuizPassed] = useState(
  //   () => import.meta.env.DEV || sessionStorage.getItem('quizPassed') === '1'
  // )
  const [page, setPage] = useState('notes')
  const [view, setView] = useState('list')
  useActivityTracking()
  const [notes, setNotes] = useState([])
  // Latest notes for pollNotes, which runs from a timer.
  const notesRef = useRef(notes)
  notesRef.current = notes
  const [notesLoaded, setNotesLoaded] = useState(false)
  // How many notes the selected day has in all; `notes` holds only the
  // newest NOTES_FETCH_LIMIT of them.
  const [notesTotal, setNotesTotal] = useState(0)
  // Lives here rather than in NoteListView so loadNotes can fetch only the
  // day being viewed instead of every note ever written.
  const [selectedDate, setSelectedDate] = useState(() => formatDateKey(Date.now()))
  const selectedDateRef = useRef(selectedDate)
  selectedDateRef.current = selectedDate
  // Notes this tab just posted. /api/notes is edge-cached for a few
  // seconds, so a poll right after posting can still get the list from
  // before the post — these are merged in until a fetched list has them.
  const postedNotesRef = useRef([])
  const showingNoteList = page !== 'confession' && view !== 'create'
  const [error, setError] = useState('')
  // Notes closed after viewing are hidden for the rest of this browser
  // session only — never persisted, so a reload brings them all back.
  const [readNoteIds, setReadNoteIds] = useState(() => new Set())

  function markNoteRead(noteId) {
    setReadNoteIds((ids) => new Set(ids).add(noteId))
  }
  // Screens pushed onto browser history, deepest last. The phone/browser
  // back button fires 'popstate', which pops and runs whichever function
  // is on top — so back always returns to the previous in-app screen
  // instead of exiting the site. Empty stack means we're at the notes
  // home screen, so an unhandled back there falls through and actually
  // exits, which is correct.
  const backStackRef = useRef([])
  // popstate events to let pass without popping a screen: the ones caused
  // by our own history.go() when handleNavigate unwinds several screens at
  // once (it has already run the right handler itself).
  const skipPopsRef = useRef(0)
  // Where in backStackRef the confession page's own entry sits (screens
  // opened before it, e.g. the note form, can be under it).
  const confessionEntryRef = useRef(0)
  const [countdownDays] = useState(() => daysUntilConcert())
  // Shown through the last concert day (Day 4 is one day after Day 3).
  const [countdownOpen, setCountdownOpen] = useState(countdownDays >= -1)
  // The popup's back-stack handler once its history entry is pushed, and a
  // flag set once a close is under way (so a double click/Escape doesn't go
  // back twice, which would leave the site).
  const countdownBackRef = useRef(null)
  const countdownClosingRef = useRef(false)
  // When the popup has its own history entry on top, closing it (×, Escape,
  // backdrop) goes back one entry and the popstate handler hides it, so the
  // phone back button also closes it instead of exiting. Otherwise (no entry
  // yet, see the effect below) it just hides.
  const closeCountdown = useCallback(() => {
    if (countdownClosingRef.current) return
    countdownClosingRef.current = true
    const stack = backStackRef.current
    if (countdownBackRef.current && stack[stack.length - 1] === countdownBackRef.current) {
      window.history.back()
    } else {
      backStackRef.current = stack.filter((fn) => fn !== countdownBackRef.current)
      setCountdownOpen(false)
    }
  }, [])

  function pushScreen(onBack) {
    window.history.pushState({ appNav: true }, '')
    backStackRef.current.push(onBack)
  }

  useEffect(() => {
    function handlePopState() {
      if (skipPopsRef.current > 0) {
        skipPopsRef.current -= 1
        return
      }
      const onBack = backStackRef.current.pop()
      if (onBack) onBack()
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // Gives the popup its own history entry, called by CountdownPopup on the
  // user's first tap/key while it's on screen (see there for why not on load).
  const pushCountdownEntry = useCallback(() => {
    if (countdownBackRef.current || countdownClosingRef.current) return
    const onBack = () => {
      countdownClosingRef.current = true
      setCountdownOpen(false)
    }
    countdownBackRef.current = onBack
    window.history.pushState({ appNav: true }, '')
    backStackRef.current.push(onBack)
  }, [])

  // The list now only holds the previously selected day's notes, so clear
  // it and show "Đang tải..." until the new day arrives instead of briefly
  // showing a 0 count for it.
  const selectDate = useCallback((date) => {
    if (date === selectedDateRef.current) return
    // Updated right away (not just on the next render) so a request for the
    // old day finishing in between is already seen as stale.
    selectedDateRef.current = date
    setSelectedDate(date)
    setNotes([])
    setNotesTotal(0)
    setNotesLoaded(false)
  }, [])

  const loadNotes = useCallback(async () => {
    const date = selectedDate
    const { from, to } = dayRange(date)
    // Switched to another day while this was in flight — drop the result
    // rather than overwrite (or mark loaded) that day's notes with this one's.
    const isCurrent = () => selectedDateRef.current === date
    try {
      const res = await fetch(`/api/notes?${new URLSearchParams({ from, to, limit: NOTES_FETCH_LIMIT })}`)
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const { notes: data, total } = await res.json()
      if (!isCurrent()) return
      const fetchedIds = new Set(data.map((note) => note.id))
      postedNotesRef.current = postedNotesRef.current.filter((note) => !fetchedIds.has(note.id))
      const fromMs = Date.parse(from)
      const toMs = Date.parse(to)
      const missing = postedNotesRef.current.filter((note) => note.createdAt >= fromMs && note.createdAt < toMs)
      setNotes(
        missing.length
          ? [...missing, ...data].sort((a, b) => b.createdAt - a.createdAt).slice(0, NOTES_FETCH_LIMIT)
          : data
      )
      // Notes this tab just posted aren't in a cached response's total yet.
      setNotesTotal((total ?? data.length) + missing.length)
      setError('')
    } catch (err) {
      if (isCurrent()) setError('Không tải được note: ' + err.message)
    } finally {
      if (isCurrent()) setNotesLoaded(true)
    }
  }, [selectedDate])

  // Asks only for notes at or after the newest one already on screen, so a
  // poll costs about the same however many notes the day has — loadNotes
  // fetches the day's newest notes and total only when the day or screen
  // changes. A note deleted from the database meanwhile stays on screen
  // until then.
  const pollNotes = useCallback(async () => {
    // Polls only run while "today" is on screen, so a different today means
    // midnight passed with the tab open (common on concert nights). Move to
    // the new day — its notes would never match the old day's range, and the
    // count would keep saying "Hôm nay" about yesterday.
    const today = formatDateKey(Date.now())
    if (today !== selectedDate) return selectDate(today)

    const newest = notesRef.current.reduce((max, note) => Math.max(max, note.createdAt), -Infinity)
    // Nothing to build on (an empty day, or the first load failed) — the
    // whole day is just as cheap or needed anyway.
    if (newest === -Infinity) return loadNotes()

    const date = selectedDate
    const { from, to } = dayRange(date)
    const since = new Date(newest).toISOString()
    try {
      const res = await fetch(`/api/notes?${new URLSearchParams({ from, to, since, limit: NOTES_FETCH_LIMIT })}`)
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const { notes: data } = await res.json()
      if (selectedDateRef.current !== date) return
      // `since` is inclusive, so the newest note already on screen comes
      // back each time — only add the ones not seen yet. Worked out here
      // rather than inside the setNotes updater because the day's total
      // grows by the same amount (the poll itself sends no total).
      const knownIds = new Set(notesRef.current.map((note) => note.id))
      const added = data.filter((note) => !knownIds.has(note.id))
      if (added.length) {
        setNotes((current) => {
          const currentIds = new Set(current.map((note) => note.id))
          const fresh = added.filter((note) => !currentIds.has(note.id))
          return [...fresh, ...current].sort((a, b) => b.createdAt - a.createdAt).slice(0, NOTES_FETCH_LIMIT)
        })
        setNotesTotal((total) => total + added.length)
      }
      setError('')
    } catch (err) {
      if (selectedDateRef.current === date) setError('Không tải được note: ' + err.message)
    }
  }, [selectedDate, loadNotes, selectDate])

  // NoteListView used to own the selected day, so leaving the list (writing
  // a note, opening the confession page) and coming back reset it to today
  // — keep that, so e.g. a just-posted note is on screen when you return.
  useEffect(() => {
    if (!showingNoteList) selectDate(formatDateKey(Date.now()))
  }, [showingNoteList, selectDate])

  useEffect(() => {
    loadNotes()
    if (page !== 'notes' || view !== 'list') return
    // A past day can't get new notes, so there's nothing to poll for.
    if (selectedDate !== formatDateKey(Date.now())) return
    const interval = setInterval(whenActive(pollNotes), POLL_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [loadNotes, pollNotes, page, view, selectedDate])

  // Clicking a nav item that's already active toggles back to the notes
  // home screen instead of doing nothing — except from inside the
  // confession page (a topic or a reply form), where "Góc tâm sự" goes back
  // to its topic list: the new design has no back arrow there.
  function handleNavigate(key) {
    const stack = backStackRef.current
    const entry = confessionEntryRef.current
    if (page === 'confession' && key === 'confession' && stack.length > entry + 1) {
      // stack[entry] opened the confession page and stack[entry + 1] a
      // topic (its handler returns to the list). Drop everything above the
      // page's entry, rewind history to match (its single popstate is
      // skipped) and run the topic's handler here.
      const backToList = stack[entry + 1]
      const depth = stack.length - entry - 1
      backStackRef.current = stack.slice(0, entry + 1)
      skipPopsRef.current += 1
      window.history.go(-depth)
      backToList()
      return
    }
    const nextPage = page === key ? 'notes' : key
    if (nextPage === 'notes') {
      // Going home (brand click, or toggling the active nav item off):
      // unwind any pushed screens (e.g. confession sub-views) and correct
      // the browser history position to match, instead of leaving stale
      // entries that a later physical back-press would misinterpret.
      const depth = backStackRef.current.length
      backStackRef.current = []
      if (depth > 0) window.history.go(-depth)
      setPage('notes')
      setView('list')
      return
    }
    if (nextPage === 'confession') confessionEntryRef.current = stack.length
    pushScreen(() => {
      setPage('notes')
      setView('list')
    })
    setPage(nextPage)
  }

  // if (!quizPassed) {
  //   return <QuizGate onPass={() => setQuizPassed(true)} />
  // }

  return (
    <>
      {/* The welcome fireworks start on load, drawn over the countdown popup
          while it's open and back under the header once it's closed. Both
          end with the concert (after Day 4). */}
      {countdownDays >= -1 && <Fireworks overPopup={countdownOpen} />}
      {countdownOpen && (
        <CountdownPopup days={countdownDays} onClose={closeCountdown} onFirstInteraction={pushCountdownEntry} />
      )}
      {/* Inert while the popup is open, so keyboard users can't Tab to (and
          open) screens hidden behind it. */}
      <div className="app-shell" inert={countdownOpen ? '' : undefined}>
        <AppHeader activePage={page} onNavigate={handleNavigate} />
        {page === 'confession' ? (
          <ConfessionPage pushScreen={pushScreen} />
        ) : view === 'create' ? (
          <NoteCreateView
            onCancel={() => window.history.back()}
            onCreated={async (note) => {
              postedNotesRef.current.push(note)
              await loadNotes()
              window.history.back()
            }}
          />
        ) : (
          <NoteListView
            notes={notes}
            total={notesTotal}
            error={error}
            loaded={notesLoaded}
            readNoteIds={readNoteIds}
            onNoteRead={markNoteRead}
            selectedDate={selectedDate}
            onSelectDate={selectDate}
            onAddClick={() => {
              pushScreen(() => setView('list'))
              setView('create')
            }}
          />
        )}
      </div>
    </>
  )
}
