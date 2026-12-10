<script module>
  const progressWrites = new Map()
</script>

<script>
  import { onMount, tick } from 'svelte'
  import Markdown from './Markdown.svelte'
  import { clothColor, journalByChapter, progressPercent, shelfSection, threadNotes } from './shelf.js'

  // The page lives at <prefix>/plugins/library/ui/ and its API at <prefix>/api/plugins/library (a household has a prefix).
  const prefix = location.pathname.replace(/\/plugins\/library\/ui\/.*$/, '')
  const API = prefix + '/api/plugins/library'
  // The two roles notes are marked with, shown by the names the app has configured.
  let names = $state({ person: 'You', companion: 'Companion' })

  const PREFS_KEY = 'sanctum.library.prefs'
  const MB = 1024 * 1024 // the server's limits: 30 MB for an EPUB, 5 MB for text
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
  const bookPath = (id) => '/books/' + encodeURIComponent(id)
  const plural = (number, word) => number + ' ' + word + (number === 1 ? '' : 's')
  const shelfSections = [
    { id: 'reading', label: 'Reading', empty: 'Add a book to start reading.' },
    { id: 'finished', label: 'Finished', empty: 'Finished books will gather here.' },
  ]

  let view = $state('shelf')
  let books = $state([])
  let activeId = $state(null)
  let chapter = $state(null)
  let loadingShelf = $state(true)
  let shelfReady = $state(false)
  let shelfError = $state('')
  let readerError = $state('')
  let progressError = $state('')
  let opening = $state(null)
  let changingChapter = $state(false)
  let uploading = $state(false)
  let dragDepth = $state(0)
  let shelfAction = $state(null)
  let shelfBusy = $state(false)
  let shelfFilter = $state('all')
  let shelfQuery = $state('')
  let managerError = $state('')
  let managedId = $state()
  let titleDraft = $state('')
  let authorDraft = $state('')

  let selected = $state(null)
  let noteFor = $state(null)
  let noteDraft = $state('')
  let replyFor = $state(null)
  let replyDraft = $state('')
  let journalDrafts = $state({})
  let journalHeading = $state()
  let expandedNotes = $state({})
  let marginBusy = $state(false)
  let showPrefs = $state(false)
  let drawerKind = $state('chapters')
  let marginTab = $state('bookmarks')
  let chapterRatio = $state(0)
  let prefs = $state(readPrefs())
  let fileInput = $state()
  let readingBody = $state()
  let paragraphList = $state()
  let drawer = $state()
  let prefsPanel = $state()
  let prefsButton = $state()
  let shelfHeading = $state()
  let chapterHeading = $state()
  let shelfManager = $state()
  let bookPicker = $state()
  let editTitle = $state()
  let editButton = $state()
  let deleteButton = $state()
  let cancelDelete = $state()

  let pendingProgress
  let saveTimer
  let programmaticScroll = false
  let scrollQuietTimer

  const activeBook = $derived(books.find(book => book.id === activeId))
  const managedBook = $derived(books.find(book => book.id === managedId))
  const cases = $derived.by(() => {
    const groups = { reading: [], finished: [] }
    for (const book of books) groups[shelfSection(book)].push(book)
    return groups
  })
  const filteredCases = $derived.by(() => {
    const query = shelfQuery.trim().toLocaleLowerCase()
    const groups = { reading: [], finished: [] }
    for (const section of shelfSections) {
      groups[section.id] = cases[section.id].filter(book =>
        !query || `${book.title} ${book.author ?? ''}`.toLocaleLowerCase().includes(query))
    }
    return groups
  })
  const bookmarks = $derived(activeBook?.bookmarks ?? [])
  const notes = $derived(activeBook?.notes ?? [])
  const chapterBookmarks = $derived(groupByParagraph(bookmarks, chapter?.index))
  const chapterNotes = $derived(groupByParagraph(threadNotes(notes), chapter?.index))
  const drawerEntries = $derived(marginTab === 'bookmarks' ? bookmarks : notes)

  function groupByParagraph(entries, chapterIndex) {
    const groups = {}
    for (const entry of entries) {
      if (entry.chapterIndex === chapterIndex) (groups[entry.paragraphIndex] ??= []).push(entry)
    }
    return groups
  }

  function readPrefs() {
    let saved
    try { saved = JSON.parse(localStorage.getItem(PREFS_KEY)) } catch { /* Storage can be disabled. */ }
    return {
      size: Number.isFinite(saved?.size) ? clamp(Math.round(saved.size), 15, 24) : 18,
      font: saved?.font === 'sans' ? 'sans' : 'serif',
      tone: saved?.tone === 'warm' ? 'warm' : 'cosmic',
    }
  }

  $effect(() => {
    const value = JSON.stringify(prefs)
    try { localStorage.setItem(PREFS_KEY, value) } catch { /* Keep preferences for this visit. */ }
  })

  async function api(path, options) {
    const response = await fetch(API + path, options)
    const data = await response.json().catch(() => null)
    if (!response.ok || !data) {
      const message = response.status === 401 ? 'You are signed out. Sign in again and reopen the Library.' : data?.error || 'Library request failed (' + response.status + ').'
      throw Object.assign(new Error(message), { status: response.status })
    }
    return data
  }

  function json(method, body) {
    return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  }

  function updateBook(id, changes) {
    const counts = {}
    if (Array.isArray(changes.bookmarks)) counts.bookmarkCount = changes.bookmarks.length
    if (Array.isArray(changes.notes)) counts.noteCount = changes.notes.length
    books = books.map(book => book.id === id ? { ...book, ...changes, ...counts } : book)
  }

  async function loadShelf() {
    loadingShelf = true
    shelfError = ''
    try {
      const { books: listing } = await api('/books')
      books = listing
      shelfReady = true
    } catch (error) {
      shelfError = 'Could not load the shelf. ' + error.message
    } finally {
      loadingShelf = false
    }
  }

  function timeLabel(words) {
    return Math.max(1, Math.ceil(words / 250)) + ' min read'
  }

  function dateLabel(value) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], {
      dateStyle: 'medium', timeStyle: 'short',
    })
  }

  async function upload(file) {
    if (!file || uploading || !shelfReady) return
    shelfError = ''
    const epub = /\.epub$/i.test(file.name)
    if (file.size > (epub ? 30 : 5) * MB) {
      shelfError = epub ? 'Choose an EPUB file up to 30 MB.' : 'Choose a TXT or MD file up to 5 MB.'
      return
    }
    uploading = true
    try {
      const { book } = await api('/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      })
      books = [book, ...books.filter(existing => existing.id !== book.id)]
    } catch (error) {
      shelfError = 'Could not add ' + file.name + '. ' + error.message
    } finally {
      uploading = false
    }
  }

  function pickFile(event) {
    const input = event.currentTarget
    const [file] = input.files
    input.value = ''
    void upload(file)
  }

  function dragEnter(event) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth += 1
  }

  function dragOver(event) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = uploading || !shelfReady ? 'none' : 'copy'
  }

  function dropFile(event) {
    dragDepth = 0
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    void upload(event.dataTransfer.files[0])
  }

  function openShelfManager() {
    if (!managedBook) managedId = books[0]?.id
    managerError = ''
    shelfManager.showModal()
  }

  async function startShelfAction(book, kind) {
    managerError = ''
    shelfAction = { id: book.id, kind }
    titleDraft = book.title
    authorDraft = book.author ?? ''
    await tick()
    if (kind === 'edit') editTitle?.focus()
    else cancelDelete?.focus()
  }

  async function cancelShelfAction() {
    const kind = shelfAction.kind
    shelfAction = null
    managerError = ''
    await tick()
    if (kind === 'edit') editButton?.focus()
    else deleteButton?.focus()
  }

  async function submitShelfAction(event, book, kind) {
    event.preventDefault()
    if (shelfBusy) return
    shelfBusy = true
    managerError = ''
    try {
      const path = bookPath(book.id)
      await progressWrites.get(book.id)
      if (kind === 'edit') {
        if (!titleDraft.trim()) throw new Error('Enter a title.')
        const { book: updated } = await api(path + '/meta', json('PATCH', {
          title: titleDraft.trim(), author: authorDraft.trim(),
        }))
        updateBook(book.id, updated)
      } else {
        await api(path, { method: 'DELETE' })
        books = books.filter(entry => entry.id !== book.id)
        managedId = books[0]?.id
      }
      shelfAction = null
    } catch (error) {
      managerError = error.message
    } finally {
      shelfBusy = false
    }
    if (!shelfAction) {
      if (!books.length) shelfManager.close()
      await tick()
      if (kind === 'edit') editButton?.focus()
      else if (books.length) bookPicker?.focus()
      else shelfHeading?.focus({ preventScroll: true })
    }
  }

  function stopProgrammaticScroll() {
    clearTimeout(scrollQuietTimer)
    programmaticScroll = false
  }

  function waitForScrollToSettle() {
    clearTimeout(scrollQuietTimer)
    scrollQuietTimer = setTimeout(stopProgrammaticScroll, 160)
  }

  function scrollExtent() {
    return Math.max(0, readingBody.scrollHeight - readingBody.clientHeight)
  }

  function currentRatio() {
    return clamp(readingBody.scrollTop / (scrollExtent() || 1), 0, 1)
  }

  function topParagraph() {
    const paragraphs = paragraphList?.children
    if (!paragraphs?.length) return 0
    const top = readingBody.getBoundingClientRect().top + 12
    let low = 0
    let high = paragraphs.length - 1
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (paragraphs[middle].getBoundingClientRect().bottom <= top) low = middle + 1
      else high = middle
    }
    return low
  }

  function scrollToPosition(position, smooth) {
    const extent = scrollExtent()
    const ratio = position?.scrollRatio
    let top = 0
    if (extent > 0 && Number.isFinite(ratio) && (ratio > 0 || !position.paragraphIndex)) {
      top = ratio * extent
    } else if (ratio == null || (ratio === 0 && position.paragraphIndex > 0)) {
      const paragraph = paragraphList?.children[position?.paragraphIndex]
      if (paragraph) {
        top = readingBody.scrollTop + paragraph.getBoundingClientRect().top - readingBody.getBoundingClientRect().top - 12
      }
    }
    const target = clamp(top, 0, extent)
    const animate = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches
    programmaticScroll = true
    readingBody.scrollTo({ top: target, behavior: animate ? 'smooth' : 'instant' })
    chapterRatio = currentRatio()
    waitForScrollToSettle()
    return extent ? target / extent : 0
  }

  function savePosition(paragraphIndex, scrollRatio, immediate = false) {
    const progress = { chapterIndex: chapter.index, paragraphIndex, scrollRatio, updatedBy: 'person' }
    pendingProgress = { id: activeId, progress }
    clearTimeout(saveTimer)
    if (immediate) flushProgress()
    else saveTimer = setTimeout(flushProgress, 800)
  }

  function flushProgress() {
    clearTimeout(saveTimer)
    if (!pendingProgress) return
    const { id, progress } = pendingProgress
    pendingProgress = null
    updateBook(id, { progress: { ...progress, updatedAt: new Date().toISOString() } })
    // A slow scroll save must finish before a newer chapter or paragraph can be written.
    const write = async () => {
      try {
        await api(bookPath(id) + '/progress', { ...json('PUT', progress), keepalive: true })
        if (activeId === id) progressError = ''
      } catch (error) {
        if (activeId === id) progressError = 'Could not save reading position. ' + error.message
      }
    }
    const previous = progressWrites.get(id)
    const job = previous ? previous.then(write) : write()
    progressWrites.set(id, job)
    void job.then(() => {
      if (progressWrites.get(id) === job) progressWrites.delete(id)
    })
  }

  function onReaderScroll() {
    if (!chapter || !readingBody) return
    chapterRatio = currentRatio()
    if (programmaticScroll) {
      waitForScrollToSettle()
      return
    }
    if (!changingChapter) savePosition(topParagraph(), chapterRatio)
  }

  function resetParagraphTools() {
    selected = null
    noteFor = null
    noteDraft = ''
    replyFor = null
    replyDraft = ''
    expandedNotes = {}
  }

  async function showJournal() {
    flushProgress()
    stopProgrammaticScroll()
    showPrefs = false
    readerError = ''
    journalDrafts = {}
    view = 'journal'
    await tick()
    journalHeading?.focus({ preventScroll: true })
  }

  async function openBook(book, destination = 'reader', passage = null) {
    if (opening || shelfBusy) return
    opening = destination
    shelfAction = null
    shelfError = ''
    readerError = ''
    if (view === 'reader') {
      if (progressError && !pendingProgress) savePosition(topParagraph(), currentRatio())
      flushProgress()
    } else {
      progressError = ''
    }
    try {
      await progressWrites.get(book.id)
      if (view === 'reader' && progressError) return
      const { book: latest } = await api(bookPath(book.id))
      updateBook(book.id, latest)
      if (destination === 'journal') {
        activeId = book.id
        await showJournal()
        return
      }
      const index = passage?.chapterIndex ?? latest.progress?.chapterIndex ?? 0
      const { chapter: first } = await api(bookPath(book.id) + '/chapters/' + index)
      resetParagraphTools()
      activeId = book.id
      chapter = first
      view = 'reader'
      await tick()
      if (!readingBody) return
      if (passage) {
        await changeChapter(index, passage.paragraphIndex)
        return
      }
      scrollToPosition(latest.progress, false)
      chapterHeading?.focus({ preventScroll: true })
      if (!latest.progress) savePosition(0, 0, true)
    } catch (error) {
      if (view === 'journal' || view === 'reader') readerError = error.message
      else shelfError = 'Could not open the book. ' + error.message
    } finally {
      opening = null
    }
  }

  async function returnToShelf() {
    flushProgress()
    stopProgrammaticScroll()
    drawer?.close()
    showPrefs = false
    view = 'shelf'
    activeId = null
    chapter = null
    await tick()
    shelfHeading?.focus({ preventScroll: true })
  }

  async function changeChapter(index, paragraphIndex) {
    if (changingChapter || marginBusy || index < 0 || index >= chapter.totalChapters) return
    drawer.close()
    changingChapter = true
    readerError = ''
    flushProgress()
    try {
      if (index !== chapter.index) {
        const { chapter: next } = await api(bookPath(activeId) + '/chapters/' + index)
        chapter = next
        resetParagraphTools()
        await tick()
      }
      if (!readingBody) return
      const jumping = Number.isInteger(paragraphIndex)
      if (jumping) {
        selected = paragraphIndex
        expandedNotes[paragraphIndex] = true
        await tick()
        if (!readingBody) return
        paragraphList?.children[paragraphIndex]?.querySelector('button')?.focus({ preventScroll: true })
      } else {
        chapterHeading?.focus({ preventScroll: true })
      }
      const ratio = scrollToPosition(jumping ? { paragraphIndex } : null, jumping)
      savePosition(paragraphIndex ?? 0, ratio, true)
    } catch (error) {
      readerError = 'Could not load the chapter. ' + error.message
    } finally {
      changingChapter = false
    }
  }

  function selectParagraph(index) {
    if (changingChapter) return
    selected = selected === index ? null : index
    savePosition(index, currentRatio(), true)
  }

  function toggleParagraphNotes(index) {
    expandedNotes[index] = !expandedNotes[index]
    if (expandedNotes[index]) savePosition(index, currentRatio(), true)
  }

  async function startNote(index) {
    if (noteFor !== index) noteDraft = ''
    noteFor = index
    await tick()
    paragraphList?.children[index]?.querySelector('textarea')?.focus()
  }

  function anchor(index) {
    return {
      chapterIndex: chapter.index,
      paragraphIndex: index,
      quote: Array.from(chapter.paragraphs[index]).slice(0, 140).join(''),
      author: 'person',
    }
  }

  async function changeMargin(kind, options, removeId, afterSave) {
    if (marginBusy || changingChapter) return
    marginBusy = true
    readerError = ''
    const id = activeId
    const path = bookPath(id) + '/' + kind
    try {
      const data = await api(path + (removeId ? '/' + encodeURIComponent(removeId) : ''), options)
      updateBook(id, { [kind]: data[kind] })
      afterSave?.()
    } catch (error) {
      readerError = error.message
    } finally {
      marginBusy = false
    }
  }

  function toggleBookmark(index) {
    const existing = chapterBookmarks[index]?.find(mark => mark.author === 'person')
    if (existing) {
      void changeMargin('bookmarks', { method: 'DELETE' }, existing.id)
    } else {
      const location = anchor(index)
      void changeMargin('bookmarks', json('POST', { ...location, label: 'Paragraph ' + (index + 1) }))
    }
  }

  function saveNote(event, index) {
    event.preventDefault()
    const body = noteDraft.trim()
    if (!body) return
    void changeMargin('notes', json('POST', { ...anchor(index), body }), null, () => {
      noteFor = null
      noteDraft = ''
      expandedNotes[index] = true
    })
  }

  async function startReply(note) {
    if (replyFor !== note.id) replyDraft = ''
    replyFor = note.id
    await tick()
    paragraphList?.querySelector('.reply-form textarea')?.focus()
  }

  function saveReply(event, note, draft = replyDraft) {
    event.preventDefault()
    const body = draft.trim()
    if (!body) return
    // Always send the parent's real chapter and anchor (never null).
    const { chapterIndex, paragraphIndex, quote } = note
    void changeMargin('notes', json('POST', { chapterIndex, paragraphIndex, quote, author: 'person', body, replyTo: note.id }), null, () => {
      delete journalDrafts[note.id]
      replyFor = null
      replyDraft = ''
    })
  }

  function openDrawer(kind) {
    showPrefs = false
    drawerKind = kind
    drawer.showModal()
  }

  function dismissPrefs(event) {
    if (showPrefs && !prefsPanel?.contains(event.target) && !prefsButton?.contains(event.target)) showPrefs = false
  }

  function onKeydown(event) {
    if (event.key === 'Escape' && showPrefs) {
      showPrefs = false
      prefsButton?.focus()
    }
  }

  onMount(() => {
    void loadShelf()
    fetch(prefix + '/api/identity').then(r => r.json()).then(identity => {
      names = { person: identity.user_name || names.person, companion: identity.companion_name || names.companion }
    }).catch(() => { /* Keep the plain names. */ })
    return () => {
      flushProgress()
      stopProgrammaticScroll()
    }
  })
</script>

<svelte:window onpointerdown={dismissPrefs} onkeydown={onKeydown} onpagehide={flushProgress} />
<svelte:document onvisibilitychange={() => { if (document.hidden) flushProgress() }} />

{#snippet progressBar(value, label)}
  <div class="progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
    <span style:width={value + '%'}></span>
  </div>
{/snippet}

{#snippet marginThread(note, inJournal)}
  <aside class="margin-note" class:from-companion={note.author === 'companion'}>
    <div class="note-heading">
      <strong><bdi>{names[note.author]}</bdi></strong>
      {#if note.createdAt}<time datetime={note.createdAt}>{dateLabel(note.createdAt)}</time>{/if}
      {#if !inJournal}
        <button
          class="control"
          aria-label="Delete margin note"
          disabled={marginBusy || changingChapter}
          onclick={() => changeMargin('notes', { method: 'DELETE' }, note.id)}
        >Delete</button>
      {/if}
    </div>
    {#if inJournal && note.quote}
      <button class="drawer-entry saved-quote" disabled={marginBusy || opening}
        onclick={() => openBook(activeBook, 'reader', note)}>{note.quote}</button>
    {/if}
    <Markdown text={note.body} />
    {#each note.replies as reply (reply.id)}
      <div class="note-reply" class:from-companion={reply.author === 'companion'}>
        <div class="note-heading">
          <strong><bdi>{names[reply.author]}</bdi></strong>
          {#if reply.createdAt}<time datetime={reply.createdAt}>{dateLabel(reply.createdAt)}</time>{/if}
          {#if !inJournal}
            <button
              class="control"
              aria-label="Delete reply"
              disabled={marginBusy || changingChapter}
              onclick={() => changeMargin('notes', { method: 'DELETE' }, reply.id)}
            >Delete</button>
          {/if}
        </div>
        <Markdown text={reply.body} />
      </div>
    {/each}
    {#if inJournal}
      <form class="inline-form reply-form" onsubmit={(event) => saveReply(event, note, journalDrafts[note.id])}>
        <label>Reply to <bdi>{names[note.author]}</bdi>
          <textarea rows="2" bind:value={journalDrafts[note.id]} disabled={marginBusy || opening}></textarea>
        </label>
        <div class="actions">
          <button class="control primary" disabled={!journalDrafts[note.id]?.trim() || marginBusy || opening}>Reply</button>
        </div>
      </form>
    {:else if replyFor === note.id}
      <form class="inline-form note-form reply-form" onsubmit={(event) => saveReply(event, note)}>
        <label>Reply to <bdi>{names[note.author]}</bdi> <textarea rows="2" bind:value={replyDraft} disabled={marginBusy}></textarea></label>
        <div class="actions">
          <button type="submit" class="control primary" disabled={!replyDraft.trim() || marginBusy || changingChapter}>Reply</button>
          <button type="button" class="control" disabled={marginBusy} onclick={() => { replyFor = null; replyDraft = '' }}>Cancel</button>
        </div>
      </form>
    {:else}
      <div class="actions reply-tools">
        <button class="control" disabled={marginBusy || changingChapter} onclick={() => startReply(note)}>Reply</button>
      </div>
    {/if}
  </aside>
{/snippet}

<div class="library-room">
  {#if view === 'shelf'}
    <section
      class="shelf-scroll"
      aria-label="Library shelf"
      class:dropping={dragDepth > 0 && shelfReady && !uploading}
      ondragenter={dragEnter}
      ondragover={dragOver}
      ondragleave={() => dragDepth = Math.max(0, dragDepth - 1)}
      ondrop={dropFile}
    >
      <div class="shelf reading-room-shelf">
        <header class="room-hero">
          <div class="room-hero-content">
            <p class="room-kicker">The Reading Room</p>
            <h1 tabindex="-1" bind:this={shelfHeading}>Library</h1>
            {#if shelfReady}<p class="room-summary">{plural(books.length, 'book')} in your library</p>{/if}
            <button class="room-action" onclick={() => fileInput.click()} disabled={uploading || !shelfReady}>
              <span aria-hidden="true">+</span> {uploading ? 'Adding book…' : 'Add book'}
            </button>
            <input
              type="file"
              accept=".epub,.txt,.md,application/epub+zip,text/plain,text/markdown"
              hidden
              bind:this={fileInput}
              onchange={pickFile}
            />
          </div>
        </header>

        <div class="room-controls">
          <div class="room-filters" role="group" aria-label="Filter bookshelf">
            {#each [['all', 'All books', books.length], ['reading', 'Reading', cases.reading.length], ['finished', 'Finished', cases.finished.length]] as filter}
              <button class="room-filter" type="button" aria-pressed={shelfFilter === filter[0]} onclick={() => shelfFilter = filter[0]}>
                {filter[1]} <span>{filter[2]}</span>
              </button>
            {/each}
          </div>
          <label class="room-search">
            <span aria-hidden="true">⌕</span>
            <span class="sr-only">Search books</span>
            <input type="search" bind:value={shelfQuery} placeholder="Search title or author" />
          </label>
        </div>

        {#if loadingShelf}<p class="meta" role="status">Loading the shelf…</p>{/if}
        {#if uploading}<p class="meta" role="status">Uploading and preparing your book…</p>{/if}
        {#if shelfError}
          <div class="error" role="alert">
            <span>{shelfError}</span>
            {#if !shelfReady}
              <button class="control" onclick={loadShelf}>Retry</button>
            {/if}
          </div>
        {/if}

        {#if opening}<p class="meta" role="status">Opening book…</p>{/if}
        {#if shelfReady}
          {#each shelfSections.filter(section => shelfFilter === 'all' || shelfFilter === section.id) as section (section.id)}
            {@const entries = filteredCases[section.id]}
            <section class="room-section" aria-labelledby={'library-case-' + section.id}>
              <header class="room-section-heading">
                <h2 id={'library-case-' + section.id}>{section.label}</h2>
              </header>
              {#if entries.length}
                <ul class="room-books">
                  {#each entries as book (book.id)}
                    {@const percent = Math.floor(progressPercent(book) * 10) / 10}
                    {@const descriptionId = 'library-spine-' + book.id}
                    <li>
                      <button class="room-book" type="button" aria-label={book.title} aria-describedby={descriptionId}
                        title={book.title + (book.author ? ' — ' + book.author : '')}
                        disabled={opening || shelfBusy} onclick={() => openBook(book)}>
                        <span class="room-cover" style:--binding={clothColor(book)}>
                          <span class="room-cover-title" dir="auto">{book.title}</span>
                        </span>
                        {#if book.author}<span class="room-author" dir="auto">{book.author}</span>{/if}
                        <span class="room-progress" aria-hidden="true"><span><i style:width={percent + '%'}></i></span><b>{percent}%</b></span>
                      </button>
                      <button class="room-filter card-journal" aria-label={'Journal for ' + book.title}
                        disabled={opening || shelfBusy} onclick={() => openBook(book, 'journal')}>Journal</button>
                      <span id={descriptionId} hidden>{book.author ? book.author + '. ' : ''}{percent}% read</span>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="room-empty">{shelfQuery ? 'No books match your search.' : section.empty}</p>
              {/if}
            </section>
          {/each}

          {#if books.length}
            <footer class="shelf-footer">
              <button class="control" aria-haspopup="dialog" disabled={opening} onclick={openShelfManager}>Manage books</button>
            </footer>
          {/if}
        {/if}
      </div>
      <dialog class="shelf-manager" aria-labelledby="library-manager-title" bind:this={shelfManager}
        onclose={() => { shelfAction = null }} oncancel={(event) => { if (shelfBusy) event.preventDefault() }}>
        <header class="drawer-heading">
          <h2 id="library-manager-title">Manage books</h2>
          <button class="control" disabled={shelfBusy} onclick={() => shelfManager.close()}>Close</button>
        </header>
        {#if managerError}<p class="error" role="alert">{managerError}</p>{/if}
        {#if managedBook}
          {#if shelfAction?.id === managedBook.id && shelfAction.kind === 'edit'}
            <form class="inline-form" onsubmit={(event) => submitShelfAction(event, managedBook, 'edit')}>
              <label>Title <input required bind:this={editTitle} bind:value={titleDraft} /></label>
              <label>Author <input bind:value={authorDraft} /></label>
              <div class="actions">
                <button type="submit" class="control primary" disabled={shelfBusy}>Save</button>
                <button type="button" class="control" disabled={shelfBusy} onclick={cancelShelfAction}>Cancel</button>
              </div>
            </form>
          {:else if shelfAction?.id === managedBook.id && shelfAction.kind === 'delete'}
            <form class="inline-form confirm" onsubmit={(event) => submitShelfAction(event, managedBook, 'delete')}>
              <p>Delete <strong>{managedBook.title}</strong>? This removes the book, its saved place, bookmarks, and notes.</p>
              <div class="actions">
                <button type="button" class="control" bind:this={cancelDelete} disabled={shelfBusy} onclick={cancelShelfAction}>Cancel</button>
                <button type="submit" class="control danger" disabled={shelfBusy}>Delete book</button>
              </div>
            </form>
          {:else}
            <div class="inline-form">
              <label>Book
                <select bind:this={bookPicker} bind:value={managedId}>
                  {#each books as book (book.id)}
                    <option value={book.id}>{book.title}{book.author ? ' — ' + book.author : ''}</option>
                  {/each}
                </select>
              </label>
              <p class="meta">{plural(managedBook.chapterCount, 'chapter')} · {timeLabel(managedBook.totalWords)}</p>
              <p class="meta">{plural(managedBook.bookmarks?.length ?? managedBook.bookmarkCount ?? 0, 'bookmark')} · {plural(managedBook.notes?.length ?? managedBook.noteCount ?? 0, 'note')}</p>
              <div class="actions">
                <button class="control" bind:this={editButton} onclick={() => startShelfAction(managedBook, 'edit')}>Edit details</button>
                <button class="control" bind:this={deleteButton} onclick={() => startShelfAction(managedBook, 'delete')}>Delete…</button>
              </div>
            </div>
          {/if}
        {/if}
      </dialog>
      {#if dragDepth > 0 && shelfReady && !uploading}
        <div class="drop-hint" aria-hidden="true"><span>Drop your book to add it</span></div>
      {/if}
    </section>
  {:else if view === 'journal' && activeBook}
    <section class="reader" class:warm={prefs.tone === 'warm'} aria-label="Book journal">
      <nav class="reader-header actions" aria-label="Book journal navigation">
        <button class="control" disabled={opening || marginBusy} onclick={returnToShelf}>← shelf</button>
        <button class="control" disabled={opening || marginBusy} onclick={() => openBook(activeBook)}>Read book</button>
      </nav>
      <div class="reading-body">
        <article class="reading-column" class:sans={prefs.font === 'sans'} style:--reading-size={prefs.size + 'px'}>
          <header class="chapter-heading">
            <p class="eyebrow">{activeBook.title}</p>
            <h1 tabindex="-1" bind:this={journalHeading}>Journal</h1>
          </header>
          {#if readerError}<p class="error" role="alert">{readerError}</p>{/if}
          {#each journalByChapter(activeBook) as group (group.index)}
            <section class="journal-chapter">
              <h2>{group.title}</h2>
              {#each group.threads as note (note.id)}
                {@render marginThread(note, true)}
              {/each}
            </section>
          {:else}
            <p>No notes yet.</p>
          {/each}
        </article>
      </div>
    </section>
  {:else if activeBook && chapter}
    <section class="reader" class:warm={prefs.tone === 'warm'} aria-label="Reader" inert={opening === 'journal'}>
      <header class="reader-header">
        <div class="reader-controls">
          <button class="control shelf-back" onclick={returnToShelf} disabled={changingChapter || marginBusy}>← shelf</button>
          <div class="reader-book">
            <div class="reader-book-title">{activeBook.title}</div>
            <button class="control chapter-pill" aria-haspopup="dialog" disabled={changingChapter || marginBusy} onclick={() => openDrawer('chapters')}>
              <span>Ch. {chapter.index + 1}/{chapter.totalChapters} · {chapter.title}</span>
              <span class="chevron" aria-hidden="true">⌄</span>
            </button>
          </div>
          <button class="control" disabled={opening || changingChapter || marginBusy} onclick={() => openBook(activeBook, 'journal')}>Journal</button>
          <button
            class="control reader-icon"
            bind:this={prefsButton}
            aria-label="Reading appearance"
            aria-expanded={showPrefs}
            onclick={() => showPrefs = !showPrefs}
          >Aa</button>
          <button
            class="control reader-icon margin-button"
            aria-label={'Bookmarks and margin notes (' + (bookmarks.length + notes.length) + ')'}
            aria-haspopup="dialog"
            disabled={changingChapter || marginBusy}
            onclick={() => openDrawer('margins')}
          >
            <span aria-hidden="true">☰</span>
            <span class="count" aria-hidden="true">{bookmarks.length + notes.length}</span>
          </button>
        </div>
        {@render progressBar(Math.round(chapterRatio * 100), 'Chapter scroll progress')}
        {#if showPrefs}
          <section class="prefs-panel" aria-label="Reading appearance" bind:this={prefsPanel}>
            <div class="pref-row" role="group" aria-label="Font size">
              <button class="control" aria-label="Decrease font size" disabled={prefs.size === 15} onclick={() => prefs.size -= 1}>A−</button>
              <span class="meta" aria-live="polite">{prefs.size} px</span>
              <button class="control" aria-label="Increase font size" disabled={prefs.size === 24} onclick={() => prefs.size += 1}>A+</button>
            </div>
            <div class="pref-row" role="group" aria-label="Typeface">
              <button class="control" aria-pressed={prefs.font === 'serif'} onclick={() => prefs.font = 'serif'}>Serif</button>
              <button class="control" aria-pressed={prefs.font === 'sans'} onclick={() => prefs.font = 'sans'}>Sans</button>
            </div>
            <div class="pref-row" role="group" aria-label="Surface tone">
              <button class="control" aria-pressed={prefs.tone === 'cosmic'} onclick={() => prefs.tone = 'cosmic'}>Cosmic</button>
              <button class="control" aria-pressed={prefs.tone === 'warm'} onclick={() => prefs.tone = 'warm'}>Warm ink</button>
            </div>
          </section>
        {/if}
      </header>

      {#if readerError || progressError}<div class="error reader-error" role="alert">{readerError || progressError}</div>{/if}
      {#if changingChapter}<p class="chapter-status meta" role="status">Opening chapter…</p>{/if}

      <div
        class="reading-body"
        role="region"
        aria-label="Chapter text"
        bind:this={readingBody}
        onscroll={onReaderScroll}
        onwheel={stopProgrammaticScroll}
        ontouchstart={stopProgrammaticScroll}
      >
        {#key chapter.index}
          <article class="reading-column" class:sans={prefs.font === 'sans'} style:--reading-size={prefs.size + 'px'}>
            <header class="chapter-heading">
              <p class="eyebrow">Chapter {chapter.index + 1} / {chapter.totalChapters}</p>
              <h1 dir="auto" tabindex="-1" bind:this={chapterHeading}>{chapter.title}</h1>
            </header>

            <div bind:this={paragraphList}>
              {#each chapter.paragraphs as paragraph, index}
                {@const paragraphMarks = chapterBookmarks[index] ?? []}
                {@const paragraphNotes = chapterNotes[index] ?? []}
                {@const markedByPerson = paragraphMarks.some(mark => mark.author === 'person')}
                <div class="paragraph" class:selected={selected === index} class:marked={paragraphMarks.length > 0}>
                  <p><button
                    class="reading-text"
                    dir="auto"
                    aria-pressed={selected === index}
                    onclick={() => selectParagraph(index)}
                  >{paragraph}</button></p>

                  {#if selected === index || paragraphNotes.length}
                    <div class="actions paragraph-tools">
                      {#if selected === index}
                        <button class="control" aria-pressed={markedByPerson} disabled={marginBusy || changingChapter} onclick={() => toggleBookmark(index)}>
                          {markedByPerson ? 'Remove bookmark' : 'Bookmark'}
                        </button>
                        <button class="control" disabled={marginBusy || changingChapter} onclick={() => startNote(index)}>Note</button>
                      {/if}
                      {#if paragraphNotes.length}
                        <button class="control note-marker" aria-expanded={!!expandedNotes[index]} onclick={() => toggleParagraphNotes(index)}>
                          {plural(paragraphNotes.reduce((total, note) => total + 1 + note.replies.length, 0), 'margin note')}
                        </button>
                      {/if}
                    </div>
                  {/if}

                  {#if noteFor === index}
                    <form class="inline-form note-form" onsubmit={(event) => saveNote(event, index)}>
                      <label>Margin note <textarea rows="3" bind:value={noteDraft} disabled={marginBusy}></textarea></label>
                      <div class="actions">
                        <button type="submit" class="control primary" disabled={!noteDraft.trim() || marginBusy || changingChapter}>Save</button>
                        <button type="button" class="control" disabled={marginBusy} onclick={() => { noteFor = null; noteDraft = '' }}>Cancel</button>
                      </div>
                    </form>
                  {/if}

                  {#if expandedNotes[index]}
                    {#each paragraphNotes as note (note.id)}
                      {@render marginThread(note, false)}
                    {/each}
                  {/if}
                </div>
              {/each}
            </div>

            <nav class="chapter-navigation" aria-label="Chapter navigation">
              <button class="control" disabled={chapter.index === 0 || changingChapter || marginBusy} onclick={() => changeChapter(chapter.index - 1)}>← Previous</button>
              <button class="control" disabled={chapter.index + 1 >= chapter.totalChapters || changingChapter || marginBusy} onclick={() => changeChapter(chapter.index + 1)}>Next →</button>
            </nav>
          </article>
        {/key}
      </div>

      <dialog class="drawer" aria-label={drawerKind === 'chapters' ? 'Chapters' : 'Bookmarks and margin notes'} bind:this={drawer}>
        <div class="drawer-heading">
          <h2>{drawerKind === 'chapters' ? 'Chapters' : 'Bookmarks & notes'}</h2>
          <form method="dialog"><button class="control reader-icon" aria-label="Close drawer">×</button></form>
        </div>
        {#if drawerKind === 'chapters'}
          <ol class="drawer-list">
            {#each activeBook.chapters as entry (entry.index)}
              <li>
                <button class="drawer-entry" aria-current={entry.index === chapter.index ? 'location' : undefined} onclick={() => changeChapter(entry.index)}>
                  <span class="meta">{entry.index + 1}</span>
                  <span>{entry.title}</span>
                </button>
              </li>
            {/each}
          </ol>
        {:else}
          <div class="actions drawer-tabs" role="group" aria-label="Saved passages">
            <button class="control" aria-pressed={marginTab === 'bookmarks'} onclick={() => marginTab = 'bookmarks'}>Bookmarks ({bookmarks.length})</button>
            <button class="control" aria-pressed={marginTab === 'notes'} onclick={() => marginTab = 'notes'}>Notes ({notes.length})</button>
          </div>
          {#if drawerEntries.length}
            <ul class="drawer-list">
              {#each drawerEntries as entry (entry.id)}
                <li>
                  <button class="drawer-entry saved-entry" onclick={() => changeChapter(entry.chapterIndex, entry.paragraphIndex)}>
                    <span class="meta">Ch. {entry.chapterIndex + 1} · ¶ {entry.paragraphIndex + 1}{entry.replyTo ? ' · reply' : ''}</span>
                    <strong>{marginTab === 'bookmarks' ? entry.label || 'Bookmark' : entry.body}</strong>
                    {#if entry.quote && !entry.replyTo}<span class="saved-quote">{entry.quote}</span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="drawer-empty">{marginTab === 'bookmarks' ? 'No bookmarks yet.' : 'No margin notes yet.'}</p>
          {/if}
        {/if}
      </dialog>
    </section>
  {/if}
</div>

<style>
  .library-room {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    color: var(--fg);
    font-family: var(--font-sans);
  }


  .shelf-scroll,
  .reading-body {
    flex: 1;
    min-height: 0;
    overflow: hidden auto;
    overscroll-behavior-y: contain;
    -webkit-overflow-scrolling: touch;
  }

  .shelf-scroll {
    position: relative;
    border-radius: var(--r);
    background:
      radial-gradient(ellipse 56rem 33rem at 26% -6rem, #5b3829, transparent),
      linear-gradient(145deg, #251b1a, #151013 84%);
    box-shadow: inset 0 0 0 1px #a879573d;
    color: #f6e7cf;
  }

  .shelf {
    width: min(100%, 1120px);
    margin-inline: auto;
    padding: clamp(12px, 3vw, 36px);
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: clamp(14px, 2.5vw, 28px);
    overflow-wrap: anywhere;
  }


  h1, h2, p { margin: 0; }



  .shelf-scroll .meta { color: #d2b79f; }

  .control {
    min-width: 44px;
    min-height: 44px;
    padding: 5px 12px;
    color: var(--fg-2);
    background: color-mix(in oklab, var(--ink-3) 78%, transparent);
    border: 1px solid var(--ink-4);
    border-radius: var(--r-sm);
    font: 500 13px/1.2 var(--font-sans);
    transition: background var(--t-fast), border-color var(--t-fast), color var(--t-fast);
  }

  .control.primary,
  .control:hover:not(:disabled),
  .control[aria-pressed="true"] {
    color: var(--gold-glow);
    border-color: color-mix(in oklab, var(--gold) 46%, transparent);
    background: color-mix(in oklab, var(--gold) 13%, var(--ink-2));
  }

  .control.primary { font-weight: 600; white-space: nowrap; }
  .control:disabled { opacity: .5; cursor: default; }

  .shelf-scroll .control {
    color: #f4dfc5;
    background: #36251f;
    border-color: #795644;
  }

  .shelf-scroll .control.primary,
  .shelf-scroll .control:hover:not(:disabled) {
    color: #fff0d4;
    border-color: #ad7b4f;
    background: #5b3829;
  }

  .shelf-scroll .control.danger { color: #ffddd6; border-color: #a9584e; background: #662e29; }

  button:focus-visible,
  input:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--gold);
    outline-offset: 2px;
  }

  h1:focus { outline: none; }

  .meta, .eyebrow, .count, time {
    font: 400 11px/1.45 var(--font-mono);
    color: var(--fg-3);
  }

  .eyebrow { color: var(--gold); letter-spacing: .06em; }














  .shelf-footer { display: flex; justify-content: flex-end; }
  .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }

  .progress-track {
    height: 3px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--ink-4);
  }

  .progress-track span {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, var(--gold), var(--gold-glow));
  }

  .shelf-manager {
    inset: 0;
    width: min(440px, calc(100% - 24px));
    max-height: calc(100% - max(12px, env(safe-area-inset-top, 0px)) - max(12px, env(safe-area-inset-bottom, 0px)));
    margin: auto;
    padding: clamp(14px, 3vw, 24px);
    color: #f6e7cf;
    background: #2d1e1a;
    border: 1px solid #9a6e4f;
    border-radius: var(--r);
    box-shadow: 0 12px 36px #0b0606bf;
    overflow-wrap: anywhere;
  }

  .shelf-manager::backdrop { background: #130d0bc9; }
  .shelf-manager h2 { font: 500 23px/1.2 Georgia, serif; }
  .shelf-manager .error { margin-top: 8px; }
  .shelf-manager .inline-form label { color: #f6e7cf; }
  .shelf-manager .inline-form input, .shelf-manager select {
    width: 100%;
    min-width: 0;
    min-height: 44px;
    padding: 8px 10px;
    color: #f6e7cf;
    background: #211613;
    border: 1px solid #795644;
    border-radius: var(--r-sm);
    font: 400 16px/1.2 var(--font-sans);
  }

  .shelf-manager select:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }

  .inline-form { display: grid; gap: 8px; margin-top: 8px; }

  .inline-form label {
    display: grid;
    gap: 4px;
    min-width: 0;
    color: var(--fg-2);
    font: 400 12px/1.4 var(--font-sans);
  }

  .inline-form input,
  .inline-form textarea {
    width: 100%;
    min-height: 44px;
    padding: 8px 10px;
    color: var(--fg);
    background: var(--ink);
    border: 1px solid var(--ink-4);
    border-radius: var(--r-sm);
    font-size: 16px;
  }

  .inline-form textarea { resize: vertical; }
  .confirm { color: var(--gold-glow); font-size: 13px; }

  .error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    color: var(--gold-glow);
    background: color-mix(in oklab, var(--gold) 11%, var(--ink-2));
    border: 1px solid color-mix(in oklab, var(--gold) 36%, transparent);
    border-radius: var(--r-sm);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .shelf-scroll.dropping {
    outline: 2px dashed var(--gold);
    outline-offset: -3px;
    background: color-mix(in oklab, var(--gold) 9%, transparent);
  }

  .drop-hint {
    pointer-events: none;
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in oklab, var(--ink) 64%, transparent);
  }

  .drop-hint span {
    padding: 14px 20px;
    border-radius: var(--r);
    border: 1px solid var(--gold);
    background: var(--ink-2);
    color: var(--gold-glow);
  }

  .reader {
    --reading-ground: var(--ink-2);
    --reading-ink: var(--fg);
    --reading-edge: var(--ink-4);
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--reading-edge);
    border-radius: var(--r);
    background: var(--reading-ground);
    color: var(--reading-ink);
    overflow: hidden;
  }

  .reader.warm {
    --reading-ground: #12100e;
    --reading-ink: #ece4d7;
    --reading-edge: color-mix(in oklab, var(--gold) 24%, var(--reading-ground));
  }

  .reader-header {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 12px 6px 0;
    background: var(--reading-ground);
  }

  .reader-controls {
    max-width: 1120px;
    margin-inline: auto;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 5px;
  }

  .reader-header .progress-track { height: 2px; margin: 4px -6px 0; background: var(--reading-edge); }
  .reader-book { min-width: 0; }
  .reader-book-title { padding: 2px 7px 5px; font-size: 13px; font-weight: 600; line-height: 1.3; }

  .reader-book-title,
  .chapter-pill span:first-child {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chapter-pill {
    width: 100%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px;
    padding-inline: 7px;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .chevron { color: var(--gold); }
  .shelf-back { padding-inline: 7px; white-space: nowrap; }
  .reader-icon { width: 44px; padding-inline: 0; }
  .margin-button { position: relative; font-size: 16px; }

  .count {
    position: absolute;
    top: 0;
    right: 1px;
    min-width: 15px;
    padding-inline: 3px;
    border-radius: 999px;
    background: var(--gold);
    color: var(--ink);
    font-weight: 600;
    font-size: 10px;
  }

  .prefs-panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 6px;
    width: min(248px, calc(100% - 12px));
    display: grid;
    gap: 8px;
    padding: 10px;
    background: var(--reading-ground);
    border: 1px solid var(--reading-edge);
    border-radius: var(--r);
    box-shadow: 0 12px 28px color-mix(in oklab, var(--ink) 70%, transparent);
  }

  .pref-row { display: flex; gap: 6px; align-items: center; text-align: center; }
  .pref-row > * { flex: 1; }

  .reader-error,
  .chapter-status { margin: 6px 8px 0; }

  .reading-body { overflow-anchor: none; }

  .reading-column {
    width: min(66ch, calc(100% - clamp(28px, 8vw, 80px)));
    margin-inline: auto;
    padding-top: clamp(20px, 4vw, 42px);
    padding-bottom: 96px;
    font-family: Georgia, "Times New Roman", serif;
    font-size: var(--reading-size);
    line-height: 1.78;
    overflow-wrap: anywhere;
  }

  .reading-column.sans { font-family: var(--font-sans); }
  .chapter-heading { margin-bottom: clamp(18px, 3vw, 32px); }
  .chapter-heading h1 { margin-top: 5px; font-size: 1.65em; font-weight: 500; line-height: 1.22; }

  .paragraph { position: relative; margin-bottom: .8em; border-radius: var(--r-sm); }
  .paragraph.selected { background: color-mix(in oklab, var(--gold) 8%, transparent); }

  .paragraph.marked::before {
    content: '';
    position: absolute;
    top: .55em;
    left: -8px;
    width: 3px;
    height: 1em;
    border-radius: 2px;
    background: var(--gold);
  }

  .reading-text {
    display: block;
    width: 100%;
    min-height: 44px;
    padding: 4px 2px;
    border-radius: var(--r-sm);
    font: inherit;
    text-align: start;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  @media (hover: hover) {
    .reading-text:hover { background: color-mix(in oklab, var(--gold) 6%, transparent); }
  }

  .paragraph-tools { padding: 4px 2px; }
  .note-marker { color: var(--violet); border-radius: 999px; }
  .note-form { padding: 8px; }

  .margin-note {
    --note-accent: var(--gold);
    margin: 6px 2px;
    padding: 2px 8px 8px 12px;
    border-left: 2px solid var(--note-accent);
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
    background: color-mix(in oklab, var(--note-accent) 8%, var(--reading-ground));
    color: var(--reading-ink);
    font: 400 14px/1.5 var(--font-sans);
  }

  .card-journal { min-height: 44px; }
  .note-reply.from-companion { --note-accent: var(--azure); }
  .reply-tools { padding: 4px 0 0; }
  .reply-form { margin: 6px 0 0 14px; }
  .chapter-navigation { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--reading-edge); }

  .drawer {
    position: fixed;
    inset: max(8px, env(safe-area-inset-top, 0px)) max(8px, env(safe-area-inset-right, 0px)) calc(84px + env(safe-area-inset-bottom, 0px)) auto;
    width: min(420px, calc(100% - 24px));
    height: auto;
    max-height: none;
    max-width: none;
    margin: 0;
    padding: 12px;
    border: 1px solid var(--reading-edge);
    border-radius: var(--r);
    background: var(--reading-ground);
    color: var(--reading-ink);
    overflow: hidden;
  }

  .drawer[open] { display: flex; flex-direction: column; gap: 8px; animation: drawer-in var(--t-fast); }
  .drawer::backdrop { background: color-mix(in oklab, var(--ink) 60%, transparent); }
  @keyframes drawer-in { from { translate: 100% 0; opacity: 0; } }
  .drawer-heading h2 { color: var(--gold-glow); font: 500 27px/1.1 Georgia, serif; }

  .drawer-list {
    min-height: 0;
    margin: 0;
    padding: 2px;
    overflow: hidden auto;
    overscroll-behavior-y: contain;
    list-style: none;
  }

  .drawer-list li + li { margin-top: 5px; }

  .drawer-entry {
    width: 100%;
    min-height: 44px;
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 10px;
    text-align: start;
    color: var(--reading-ink);
    background: color-mix(in oklab, var(--ink-3) 56%, var(--reading-ground));
    border: 1px solid var(--reading-edge);
    border-radius: var(--r-sm);
    overflow-wrap: anywhere;
    transition: border-color var(--t-fast);
  }

  .drawer-entry:hover,
  .drawer-entry[aria-current] { border-color: var(--gold); }

  .drawer-entry .meta { color: var(--gold); }
  .saved-entry { display: grid; gap: 4px; }
  .saved-entry strong { white-space: pre-wrap; }
  .saved-quote, .drawer-empty { color: var(--fg-2); font-size: 13px; }
  .drawer-empty { padding: 12px 2px; }

  .reading-room-shelf { width: 100%; max-width: none; padding: 0 0 40px; gap: 0; background: #100e15; }
  .room-hero {
    min-height: 309px;
    display: flex;
    align-items: center;
    border-bottom: 1px solid #5a4040;
    background:
      linear-gradient(90deg,#120f19 2%,#120f19 14%,#120f19ec 24%,#120f1970 47%,transparent 73%),
      linear-gradient(0deg,#100e15a0,transparent 31%),
      url(reading-room.webp) right 37% / max(76%,760px) auto no-repeat,
      #120f19;
  }
  .room-hero-content { width: min(1250px, calc(100% - 96px)); margin-inline: auto; padding-block: 39px 42px; }
  .room-kicker { color: #ddba81; font: 650 11px/1.2 var(--font-sans); letter-spacing: .28em; text-transform: uppercase; display: flex; align-items: center; gap: 12px; }
  .room-kicker::before { content: ''; width: 28px; height: 1px; background: #956e56; }
  .room-hero h1 { margin: 12px 0 17px; color: #f4e8d4; font: normal clamp(74px,8.2vw,128px)/.92 Georgia,serif; letter-spacing: -.075em; text-shadow: none; }
  .room-summary { margin-bottom: 23px; color: #dfcfc2; font-size: 14px; }
  .room-action { min-height: 40px; padding: 9px 15px; color: #221821; background: #dcc094; border: 1px solid #efd5a9; border-radius: 3px; font-weight: 680; }
  .room-action:hover:not(:disabled) { background: #f1d6a7; }
  .room-action:disabled { opacity: .55; }
  .room-controls { width: min(1250px, calc(100% - 96px)); min-height: 69px; margin-inline: auto; display: flex; align-items: center; justify-content: space-between; gap: 18px; border-bottom: 1px solid #423542; }
  .room-filters { align-self: stretch; display: flex; gap: 25px; }
  .room-filter { position: relative; padding: 0 2px; color: #b6aabd; background: none; border: 0; font-size: 14px; white-space: nowrap; }
  .room-filter[aria-pressed='true'] { color: #ddba81; }
  .room-filter[aria-pressed='true']::after { content: ''; position: absolute; inset: auto 0 -1px; height: 2px; background: #ddba81; }
  .room-filter span { margin-left: 5px; color: #b9abbb; font-size: 11px; }
  .room-search { width: min(245px,43%); display: flex; align-items: center; gap: 9px; padding: 7px 11px; color: #c9b4bc; background: #19151f; border: 1px solid #423542; border-radius: 3px; }
  .room-search input { width: 100%; min-width: 0; padding: 2px; color: #f4e8d4; background: none; border: 0; font-size: 13px; }
  .room-section, .shelf-footer { width: min(1250px, calc(100% - 96px)); margin: 23px auto 0; }
  .room-section-heading { display: flex; align-items: center; gap: 15px; margin-bottom: 17px; }
  .room-section-heading h2 { color: #f4e8d4; font: normal 33px/1.15 Georgia,serif; }
  .room-section-heading::after { content: ''; height: 1px; flex: 1; background: #3b303e; }
  .room-books { display: grid; grid-template-columns: repeat(8,minmax(0,1fr)); gap: 18px; margin: 0; padding: 0; list-style: none; }
  .room-book { width: 100%; padding: 0; color: #f4e8d4; background: none; border: 0; text-align: left; }
  .room-cover { position: relative; isolation: isolate; aspect-ratio: .69; display: flex; justify-content: end; align-items: center; flex-direction: column; padding: 12px 10px 17px; background: linear-gradient(0deg,#100c12 2%,#110c12bd 26%,transparent 61%),var(--binding); border: 1px solid #9e806174; border-radius: 3px 5px 5px 3px; box-shadow: 0 6px 10px #0006,inset 5px 0 4px #0007; transition: transform .22s,border-color .22s,box-shadow .22s; }
  .room-cover::after { content: ''; position: absolute; inset: 6px 6px 6px 8px; z-index: -1; border: 1px solid #d3ad775d; border-radius: 1px 2px 2px 1px; }
  .room-book:hover .room-cover, .room-book:focus-visible .room-cover { transform: translateY(-4px); border-color: #d4b283; box-shadow: 0 11px 18px #0009; }
  .room-cover-title { color: #fae7c9; font: normal clamp(15px,1.5vw,23px)/1.03 Georgia,serif; text-align: center; text-shadow: 0 2px 5px #000; overflow-wrap: anywhere; }
  .room-author { display: block; margin: 10px 0 7px; color: #ded0db; font-size: 12px; overflow-wrap: anywhere; }
  .room-progress { display: flex; align-items: center; gap: 6px; color: #b6aabd; font-size: 10px; font-variant-numeric: tabular-nums; }
  .room-progress > span { height: 2px; flex: 1; background: #483948; overflow: hidden; }
  .room-progress i { display: block; height: 100%; background: #ddba81; }
  .room-progress b { font-weight: 400; }
  .room-empty { padding: 15px 0 10px; color: #b9aabb; font: italic 17px Georgia,serif; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }

  @media (max-width: 980px) {
    .room-books { grid-template-columns: repeat(4,minmax(0,1fr)); gap: 22px; }
    .room-hero-content,.room-controls,.room-section,.shelf-footer { width: calc(100% - 56px); }
    .room-cover-title { font-size: clamp(17px,2.5vw,27px); }
  }

  @media (max-width: 580px) {
    .room-hero-content,.room-controls,.room-section,.shelf-footer { width: calc(100% - 36px); }
    .room-hero { min-height: 270px; background-position: 78% 30%; background-size: auto,auto,auto 120%,auto; }
    .room-controls { align-items: stretch; flex-direction: column; gap: 0; padding-top: 14px; }
    .room-search { width: 100%; order: -1; }
    .room-filters { gap: 22px; overflow-x: auto; }
    .room-filter { min-height: 44px; }
    .room-books { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 21px 16px; }
    .room-cover-title { font-size: clamp(18px,5vw,25px); }
  }

  @media (prefers-reduced-motion: reduce) {
    .room-cover, .shelf-scroll .control { transition: none; }
  }

  @media (min-width: 1101px) {
    .reader-controls { gap: 10px; }
    .reader-book-title { font-size: 15px; }
    .chapter-pill { width: min(100%, 44ch); }
    .drawer { bottom: 16px; }
  }
</style>
