const clothColors = ['#713a36', '#354d5c', '#395044', '#644737', '#4e3c58', '#66512e', '#384860', '#704837']
const finishedPercent = 99

function hashOf(id) {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return hash >>> 0
}

export function progressPercent(book) {
  const { chapterCount, progress } = book
  if (!progress || !Number.isInteger(chapterCount) || chapterCount < 1) return 0
  const { chapterIndex, scrollRatio } = progress
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || chapterIndex >= chapterCount ||
      !Number.isFinite(scrollRatio) || scrollRatio < 0 || scrollRatio > 1) return 0
  const percent = 100 * ((chapterIndex + scrollRatio) / chapterCount)
  // Normalize only floating-point noise at the boundary, not a partially read book.
  return Math.abs(percent - finishedPercent) <= finishedPercent * Number.EPSILON ? finishedPercent : percent
}

export function shelfSection(book) {
  return progressPercent(book) >= finishedPercent ? 'finished' : 'reading'
}

// The cloth of a book's cover: the same book is always the same colour.
export function clothColor(book) {
  return clothColors[hashOf(String(book.id ?? '')) % clothColors.length]
}

// Group margin notes into threads: top-level notes, each with its replies
// (oldest first). Threads are one level deep: a reply to a reply attaches to
// the top-level note above it. A reply whose parent was deleted (dangling
// replyTo) is surfaced as an ordinary top-level note. Each thread is a copy of
// the parent note with a `replies` array; top-level order follows the input.
export function threadNotes(notes) {
  const list = Array.isArray(notes) ? notes.filter(note => note && typeof note === 'object') : []
  const byId = new Map(list.map(note => [note.id, note]))
  const rootOf = (note) => {
    const seen = new Set([note.id])
    let current = note
    while (current.replyTo != null && byId.has(current.replyTo)) {
      if (seen.has(current.replyTo)) return note // cycle: show as top-level
      current = byId.get(current.replyTo)
      seen.add(current.id)
    }
    return current
  }
  const threads = new Map()
  const order = []
  for (const note of list) {
    const root = rootOf(note)
    if (root === note) {
      if (!threads.has(note.id)) { threads.set(note.id, { ...note, replies: [] }); order.push(note.id) }
    }
  }
  const replies = list.map((note, i) => ({ note, i })).filter(({ note }) => rootOf(note) !== note)
  const time = (note) => Date.parse(note.createdAt) || 0
  replies.sort((a, b) => time(a.note) - time(b.note) || a.i - b.i)
  for (const { note } of replies) {
    const thread = threads.get(rootOf(note).id)
    if (thread) thread.replies.push(note)
  }
  return order.map(id => threads.get(id))
}

export function journalByChapter(book) {
  const groups = new Map()
  for (const thread of threadNotes(book?.notes)) {
    if (!groups.has(thread.chapterIndex)) groups.set(thread.chapterIndex, [])
    groups.get(thread.chapterIndex).push(thread)
  }
  return (book?.chapters ?? [])
    .filter(chapter => groups.has(chapter.index))
    .map(({ index, title }) => ({ index, title, threads: groups.get(index) }))
}
