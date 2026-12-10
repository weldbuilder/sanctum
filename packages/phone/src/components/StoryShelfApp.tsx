// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: pages and moves only.
// The Shelf: choose-your-own-path books the companion writes and runs for their person.
//
// Their person reads and moves; the companion writes. The shelf is read from GET /api/story-shelf and an open
// book from GET /api/story-shelf/books/:id, and both are read again whenever the house says the shelf changed
// (story_update), every few seconds while a page is on its way, and when the person taps refresh.
//
// A book never begun waits for Begin, which is what asks for its opening. A move is a choice their person taps
// or their own words; each one hands the companion a page turn, and the page that answers it arrives on its own time.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { LibraryBig, Loader2, RefreshCw } from 'lucide-react';
import { STORY_LIMITS, type StoryBook, type StoryBookSummary } from '@sanctum/shared';
import { AppShell } from './AppShell';
import type { ThemeColors, ThemeConfig } from '../lib/theme';
import { cn } from '../lib/utils';
import { apiFetch } from '../aerie';
import { useBackHandler } from '../lib/use-back-handler';
import { resolveMessageHref } from '../lib/message-links';
import { openExternal } from '../lib/open-external';

interface StoryShelfAppProps {
  onClose: () => void;
  themeConfig: ThemeConfig;
  themeMode: 'light' | 'dark';
}

/** An accent fill, with the house's one rule for the ink on it. */
const ACCENT_FILL = { background: 'var(--aerie-selected-fill, var(--aerie-accent))', color: 'var(--aerie-on-accent)' } as const;
const LABEL = 'text-[10px] font-bold uppercase tracking-[0.14em]';

export function StoryShelfApp({ onClose, themeConfig, themeMode }: StoryShelfAppProps) {
  const colors = themeConfig[themeMode];
  const [books, setBooks] = useState<StoryBookSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [trouble, setTrouble] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [book, setBook] = useState<StoryBook | null>(null);
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  // The book on screen, readable at once by the reads below, which must not land a book their person has left.
  const openIdRef = useRef<string | null>(null);

  const loadShelf = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/story-shelf');
      const data = (await res.json().catch(() => null)) as { books?: StoryBookSummary[] } | null;
      if (res.ok && Array.isArray(data?.books)) { setBooks(data.books); setTrouble(false); } else setTrouble(true);
    } catch {
      setTrouble(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBook = useCallback(async (id: string) => {
    try {
      const res = await apiFetch(`/api/story-shelf/books/${encodeURIComponent(id)}`);
      const data = (await res.json().catch(() => null)) as { book?: StoryBook; error?: string } | null;
      if (openIdRef.current !== id) return;
      if (res.ok && data?.book) setBook(data.book);
      else setSaid(data?.error ?? 'The book could not be read just now.');
    } catch {
      if (openIdRef.current === id) setSaid('The book could not be reached just now.');
    }
  }, []);

  useEffect(() => { void loadShelf(); }, [loadShelf]);

  // The house says when the shelf changes; the open book is read again when it is the one named.
  useEffect(() => {
    const changed = (event: Event) => {
      const bookId = (event as CustomEvent<{ bookId?: string | null }>).detail?.bookId ?? null;
      void loadShelf();
      const open = openIdRef.current;
      if (open && (bookId === null || bookId === open)) void loadBook(open);
    };
    window.addEventListener('aerie:story-update', changed);
    return () => window.removeEventListener('aerie:story-update', changed);
  }, [loadShelf, loadBook]);

  // The socket is the fast path and this is the net: a page turn can take minutes, and a dropped socket
  // would otherwise leave their person watching "writing" with the page already written.
  const pending = Boolean(book && book.id === openId && book.pending);
  useEffect(() => {
    if (!openId || !pending) return;
    const timer = window.setInterval(() => void loadBook(openId), 5000);
    return () => window.clearInterval(timer);
  }, [openId, pending, loadBook]);

  const openBook = (id: string) => {
    openIdRef.current = id;
    setOpenId(id);
    setBook(null);
    setSaid(null);
    void loadBook(id);
  };
  const closeBook = useCallback(() => {
    openIdRef.current = null;
    setOpenId(null);
    setBook(null);
    setSaid(null);
  }, []);
  useBackHandler(openId !== null, closeBook);

  /** Begin (or ask again), or a move: { choiceId } or { text }. */
  const send = async (door: 'begin' | 'move', body: Record<string, unknown> = {}): Promise<boolean> => {
    const id = openIdRef.current;
    if (!id || sending) return false;
    setSending(true);
    setSaid(null);
    try {
      const res = await apiFetch(`/api/story-shelf/books/${encodeURIComponent(id)}/${door}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { book?: StoryBook; error?: string } | null;
      if (res.ok && data?.book) {
        if (openIdRef.current === id) setBook(data.book);
        void loadShelf();
        return true;
      }
      if (openIdRef.current === id) {
        setSaid(data?.error ?? 'That did not go through just now.');
        void loadBook(id);
      }
      return false;
    } catch {
      if (openIdRef.current === id) setSaid('The shelf could not be reached just now.');
      return false;
    } finally {
      setSending(false);
    }
  };

  return (
    <AppShell
      title="The Shelf"
      icon={LibraryBig}
      onClose={openId ? closeBook : onClose}
      themeConfig={themeConfig}
      themeMode={themeMode}
      headerRight={
        <button
          onClick={() => { void loadShelf(); if (openIdRef.current) void loadBook(openIdRef.current); }}
          className={cn('rounded-full p-2 transition-colors hover:bg-black/10 dark:hover:bg-white/10', colors.textMuted)}
          title="Refresh"
          aria-label="Refresh the shelf"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
        </button>
      }
    >
      <div className="mx-auto w-full max-w-md">
        {openId ? (
          book && book.id === openId ? (
            <BookPages book={book} colors={colors} sending={sending} said={said} onSend={send} />
          ) : (
            <Notice colors={colors}>{said ?? 'Opening the book…'}</Notice>
          )
        ) : !books ? (
          <Notice colors={colors}>{trouble ? 'The shelf could not be reached just now.' : 'Loading…'}</Notice>
        ) : (
          <ShelfList books={books} colors={colors} onOpen={openBook} />
        )}
      </div>
    </AppShell>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────

function Notice({ colors, children }: { colors: ThemeColors; children: ReactNode }) {
  return (
    <div className={cn('rounded-[var(--shape-control)] border px-4 py-6 text-center text-xs', colors.panelBg, colors.panelBorder, colors.textMuted)}>
      {children}
    </div>
  );
}

const panel = (colors: ThemeColors) => cn('rounded-[var(--shape-control)] border p-4', colors.panelBg, colors.panelBorder);

/** Words, drawn the way chat draws them. */
function Words({ text, colors, className }: { text: string; colors: ThemeColors; className?: string }) {
  return (
    <div className={cn('text-sm leading-relaxed [overflow-wrap:anywhere]', colors.textMain, className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={{
        p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
        // The chat's rule: a link with no usable href is plain text, never an empty href (it reloads the app).
        a: ({ node, href, children, ...props }) => {
          const safeHref = resolveMessageHref(href, window.location.href);
          if (!safeHref) return <span {...props}>{children}</span>;
          return <a href={safeHref} rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); void openExternal(safeHref); }} {...props}>{children}</a>;
        },
      }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

export function ShelfList({ books, colors, onOpen }: { books: StoryBookSummary[]; colors: ThemeColors; onOpen: (id: string) => void }) {
  if (books.length === 0) {
    return <Notice colors={colors}>No books yet. Ask your companion to write one for the shelf.</Notice>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {books.map((book) => (
        <li key={book.id}>
          <button type="button" onClick={() => onOpen(book.id)} className={cn(panel(colors), 'block w-full text-left')}>
            <div className={cn('text-[15px] font-semibold', colors.textMain)}>{book.title}</div>
            <div className={cn('mt-0.5 text-[11px]', colors.textMuted)}>
              {book.genre} · {book.status === 'finished' ? 'finished' : book.sceneCount === 0 ? 'not begun' : `${book.sceneCount} ${book.sceneCount === 1 ? 'page' : 'pages'}`}
              {book.status !== 'finished' && book.awaiting === 'move' ? ' · your move' : ''}
            </div>
            {book.blurb && <p className={cn('mt-2 text-[13px] leading-snug', colors.textMain)}>{book.blurb}</p>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function BookPages({ book, colors, sending, said, onSend }: {
  book: StoryBook;
  colors: ThemeColors;
  sending: boolean;
  said: string | null;
  onSend: (door: 'begin' | 'move', body?: Record<string, unknown>) => Promise<boolean>;
}) {
  return (
    <article className="flex flex-col gap-4 pb-4">
      <section className={panel(colors)}>
        <h2 className={cn('text-lg font-semibold', colors.textMain)}>{book.title}</h2>
        <div className={cn('mt-0.5 text-[11px]', colors.textMuted)}>{book.genre}</div>
        {book.blurb && <p className={cn('mt-3 text-[13px] italic leading-snug', colors.textMain)}>{book.blurb}</p>}
        <details className="mt-3">
          <summary className={cn(LABEL, 'cursor-pointer', colors.textMuted)}>The bible</summary>
          <Words text={book.bible} colors={colors} className="mt-2 text-[13px]" />
        </details>
      </section>
      {book.pages.map((page) => (page.kind === 'scene' ? (
        <section key={page.id} className={panel(colors)}>
          <Words text={page.text} colors={colors} className="text-[15px] leading-7" />
        </section>
      ) : (
        <div key={page.id} className="flex justify-end">
          <div className={cn('max-w-[85%] rounded-xl border px-3 py-2', colors.panelBg, colors.panelBorder)}>
            <div className={cn(LABEL, colors.textMuted)}>{page.choiceId ? 'You chose' : 'Your words'}</div>
            <p className={cn('mt-0.5 text-[13px] italic leading-snug [overflow-wrap:anywhere]', colors.textMain)}>{page.text}</p>
          </div>
        </div>
      )))}
      <BookFoot book={book} colors={colors} sending={sending} said={said} onSend={onSend} />
    </article>
  );
}

/** The bottom of the book: whatever it is waiting on. */
function BookFoot({ book, colors, sending, said, onSend }: {
  book: StoryBook;
  colors: ThemeColors;
  sending: boolean;
  said: string | null;
  onSend: (door: 'begin' | 'move', body?: Record<string, unknown>) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState('');
  const note = said && <p role="alert" className={cn('mt-2 text-[12px]', colors.textMuted)}>{said}</p>;
  const button = (label: string, onClick: () => void, disabled = sending) => (
    <button type="button" disabled={disabled} onClick={onClick} className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold disabled:opacity-50" style={ACCENT_FILL}>
      {label}
    </button>
  );

  if (book.awaiting === 'nothing') {
    return <section className={cn(panel(colors), 'text-center')}><p className={cn('text-[15px] font-semibold italic', colors.textMain)}>The end.</p></section>;
  }
  // A scene is the companion's page and can land while its turn still runs: the move is the person's whatever `pending` says.
  if (book.awaiting === 'opening' || book.awaiting === 'scene') {
    if (book.pending) {
      return <Notice colors={colors}>{book.sceneCount === 0 ? 'The first page is being written…' : 'The next page is being written…'}</Notice>;
    }
    const first = book.awaiting === 'opening';
    return (
      <section className={panel(colors)}>
        <p className={cn('mb-3 text-[13px] leading-relaxed', colors.textMain)}>
          {book.turnError ?? (first ? 'The bible is written and the first page is not. Begin, and it is written for you.' : 'No page has come back for that move yet.')}
        </p>
        {button(first && !book.turnError ? 'Begin' : 'Ask again', () => void onSend('begin'))}
        {note}
      </section>
    );
  }
  const scene = book.pages[book.pages.length - 1];
  const submit = async () => {
    const text = draft.trim();
    if (text && (await onSend('move', { text }))) setDraft('');
  };
  return (
    <section className={panel(colors)}>
      <div className={cn(LABEL, 'mb-2', colors.textMuted)}>Your move</div>
      <div className="flex flex-col gap-2">
        {scene.choices.map((choice) => (
          <button key={choice.id} type="button" disabled={sending} onClick={() => void onSend('move', { choiceId: choice.id })}
            className={cn('rounded-xl border px-3 py-2.5 text-left text-[14px] disabled:opacity-50', colors.panelBorder, colors.textMain)}>
            {choice.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={STORY_LIMITS.moveText}
          rows={2}
          placeholder={scene.choices.length > 0 ? 'Or write your own move…' : 'Write your move…'}
          aria-label="Your own move"
          className={cn('min-h-[44px] flex-1 resize-none rounded-xl border bg-transparent px-3 py-2 text-[14px] outline-none', colors.panelBorder, colors.textMain)}
        />
        {button('Send', () => void submit(), sending || !draft.trim())}
      </div>
      {note}
    </section>
  );
}
