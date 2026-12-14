// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: phone layout step one, shelf.
import { pageName } from './lib/companion-scope';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { isBackSwipe } from './lib/edge-swipe';
import { runBackHandler } from './lib/back-stack';
import { useBrowserBack } from './lib/use-browser-back';
import { useSettingsSync } from './lib/use-settings-sync';
import { useBackHandler } from './lib/use-back-handler';
import { holdAtBottom, holdMessageInView, searchJumpReporter } from './lib/hold-message';
import { MessageBubble } from './components/MessageBubble';
import { TypingIndicator } from './components/TypingIndicator';
import { ChatInput } from './components/ChatInput';
import { ErrorToast } from './components/ErrorToast';
import { MessageListFrame } from './components/MessageListFrame';
import { Message, AppTheme, ContactProfile, AppSettings } from './types';
import { Loader2, Smartphone, Search, X, Star, ChevronLeft, Sun, Moon, WifiOff, TreePine } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn, haptic } from './lib/utils';
import { SettingsDashboard } from './components/SettingsDashboard';
import { LockScreen } from './components/LockScreen';
import { HomeScreen } from './components/HomeScreen';
import { GamesApp } from './components/GamesApp';
import { ScreeningApp } from './components/ScreeningApp';
import { StoryShelfApp } from './components/StoryShelfApp';
import { ThreadSwitcher } from './components/ThreadSwitcher';
import { AppDrawer } from './components/AppDrawer';
import { APPS, DOCK_APPS, drawerColumnsOf, migrateAppIds, type AppDef } from './lib/apps';
import { BRAND } from './lib/brand';
import { signedInFrom } from './lib/signed-in';
import { THEMES, liveTheme, PALETTE_TILES, contrastTextColor, onAccentInk, resolveThemeColors, themeRadiusPx, shapeVarsFor, setLivePalette, paletteVars, flattenOver, selectedFill, fitForWhite, nightUserStops } from './lib/theme';
import { PALETTES } from './lib/palettes';
import { DEFAULT_THEME, readSavedTheme, useCustomThemeStyles, useThemeFrame } from './lib/use-app-theme';
import { applyThemeUpdate } from './lib/wallpaper-mode';
import { nextSlide, slideshowSecondsOf } from './lib/slideshow';
import {
  AerieLoginGate,
  useMessages,
  useStreaming,
  usePresence,
  useStatusWord,
  useStatuses,
  useConnectionState,
  useLoadingThread,
  useThreads,
  useActiveThreadId,
  useIsStreaming,
  sendUserMessage,
  deleteMessage as ksDeleteMessage,
  editMessage,
  regenerateMessage,
  addReaction,
  removeReaction,
  toPhoneMessage,
  stopGeneration,
  syncEmojis,
  listEmojiPacks,
  loadStickers,
  apiFetch,
  loadThread,
  loadThreadAround,
  loadOlderMessages,
  useAerie,
  markRead,
  proveAliveOrReconnect,
} from './aerie';
import { setSingleCompanionSlug } from './lib/single-companion';
import { setOwnerAvatarLive } from './lib/house';
import { fetchOwnerFromPreferences, ownerFromCompanionsPayload } from './lib/owner';
import { StreamingReply } from './components/StreamingReply';
import { ContextIndicator } from './components/ContextIndicator';
import { CompactionBanner } from './components/CompactionBanner';
import { RateLimitBanner } from './components/RateLimitBanner';
import { SearchResults, type SearchResult } from './components/SearchResults';
import { useMessageSearch } from './lib/use-message-search';
import { DateDivider } from './components/DateDivider';
import { splitMessageVoices } from './lib/voices';
import { liveStatus, refreshStatuses, useMinuteClock } from './lib/statuses';
import { StatusIcon } from './components/Statuses';
import { homeClockLookOf, lockClockAtOf, lockFaceOf, lockHiddenOf, lockPositionOf, lockShortcutsOf, lockShowOf, lockSizeOf, withHidden } from './lib/lock-clock';
import { lockSpotsOf } from './lib/lock-grid';
import { useLockUnread } from './aerie/lock-unread';
import { homePlacesOf, homeWidgetsOf, homeCardStyleOf } from './lib/home-widgets';
import { lockCardBacksOf, lockCardsOf } from './lib/lock-cards';
import { headerWord } from './lib/presence-word';
import { bubbleInks, bubbleLookOf, mixHex } from './lib/bubble-look';
import { drawerLookOf } from './lib/drawer-look';
import { bodyStack, fontsOf, titleStack } from './lib/fonts';

interface DBCompanion {
  id: string;
  slug: string;
  display_name: string;
  avatar_url: string | null;
  color: string | null;
  emoji: string | null;
}

const DEFAULT_CONTACTS: Record<string, ContactProfile> = {
  companion1: {
    name: 'Companion',
    image: '/icons/icon-192.png', // bundled: a default avatar should not ask a third party for anything
    bio: 'Your AI companion.',
    status: 'Online',
    phone: '(555) 000-0000',
  }
};

/** Bubbles and date lines drawn on the first frame into the chat. */
const ENTRY_NODES = 40;

function AppBackground({ theme }: { theme: AppTheme }) {
  const [slideshowIndex, setSlideshowIndex] = useState(0);

  // Their pace and their shuffle (lib/slideshow.ts). Unset is
  // the ten seconds, in the order they added them, that it always was.
  const pace = slideshowSecondsOf(theme.slideshowSeconds);
  const shuffle = theme.slideshowShuffle === true;
  useEffect(() => {
    if (!theme.slideshowEnabled || !theme.wallpapers || theme.wallpapers.length <= 1) return;
    const count = theme.wallpapers.length;

    const interval = setInterval(() => {
      setSlideshowIndex((prev) => nextSlide(prev, count, shuffle));
    }, pace * 1000);

    return () => clearInterval(interval);
  }, [theme.slideshowEnabled, theme.wallpapers, pace, shuffle]);

  if (theme.slideshowEnabled && theme.wallpapers && theme.wallpapers.length > 0) {
    return (
      <AnimatePresence>
        <img key={`blur-${slideshowIndex}`} aria-hidden="true" className="aerie-wall-blur" src={theme.wallpapers[slideshowIndex % theme.wallpapers.length]} alt="" referrerPolicy="no-referrer" />
        <motion.img 
          key={slideshowIndex}
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.8 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5 }}
          className="aerie-wall absolute inset-0 z-0 pointer-events-none w-full h-full object-cover"
          src={theme.wallpapers[slideshowIndex % theme.wallpapers.length]}
          alt="Slideshow"
          referrerPolicy="no-referrer"
        />
      </AnimatePresence>
    );
  }

  if (theme.wallpaper) {
    return (
      <>
        <img aria-hidden="true" className="aerie-wall-blur" src={theme.wallpaper} alt="" referrerPolicy="no-referrer" />
        <img 
          className="aerie-wall absolute inset-0 z-0 opacity-80 pointer-events-none w-full h-full object-cover"
          src={theme.wallpaper}
          alt="Wallpaper"
          referrerPolicy="no-referrer"
        />
      </>
    );
  }

  return null;
}

export type OsScreen = 'locked' | 'home' | 'appdrawer' | 'messages' | 'games' | 'screening' | 'shelf';

const reportSearchJump = searchJumpReporter((body) => {
  void apiFetch('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }).catch(() => {});
});

export default function App() {
  const [osState, setOsState] = useState<OsScreen>('locked');
  // Where the Messages chat header back button returns to — 'home' unless
  // Messages was launched from the app drawer.
  const [messagesReturnTo, setMessagesReturnTo] = useState<'home' | 'appdrawer'>('home');
  // Where the current full-screen app's back button returns to — set at
  // launch time so back always goes to wherever the app was opened from
  // (home shortcut vs app drawer), no per-app hardcoding. Also carries
  // 'messages' when a screen is opened from inside a thread (e.g. tapping
  // the chat-header avatars), so back drops you into the conversation you
  // came from rather than out to home.
  const [appReturnTo, setAppReturnTo] = useState<'home' | 'appdrawer' | 'messages'>('appdrawer');
  const [showThreadSwitcher, setShowThreadSwitcher] = useState(false);

  // Safe-area insets come from the index.css env() defaults on all platforms.
  // The Android shell needs no special floor since APK v1.2: it opted out of
  // edge-to-edge, so the WebView already sits below the system bars.

  // Global button haptics — one listener so every tappable control in the
  // house ticks (composer icons, pickers, headers, future buttons included)
  // without per-component wiring. Tiles layer their own firmer open-pulse
  // on top of this press tick.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('button, [role="button"]')) haptic(55);
    };
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);
  // Messages stream live from the Aerie backend over WebSocket.
  const ksMessages = useMessages();
  const ksStreaming = useStreaming();
  const ksIsStreaming = useIsStreaming();
  const ksPresence = usePresence();
  const statusWord = useStatusWord();
  // Our statuses (lib/statuses.ts): the shared one shows under our faces, and
  // tapping that line opens all of them. The minute clock lets one fade on screen.
  const statuses = useStatuses();
  const statusNow = useMinuteClock();
  const sharedStatus = liveStatus(statuses.shared, statusNow);
  const signedIn = useAerie((s) => signedInFrom(s.auth));
  useEffect(() => { if (signedIn) void refreshStatuses(); }, [signedIn]);
  const ksConnection = useConnectionState();
  const ksLoadingThread = useLoadingThread();
  const ksThreads = useThreads();
  const ksActiveThreadId = useActiveThreadId();
  const ksIsViewingAround = useAerie((s) => s.isViewingAround);
  // The lock screen's message card counts our unread words, read off the rows
  // of each room with something waiting, never the room's counter, which
  // counts everybody a listening cafe says (aerie/lock-unread.ts).
  const lockThreads = useAerie((s) => s.threads);

  const activeThread = useMemo(
    () => ksThreads.find((t) => t.id === ksActiveThreadId) || null,
    [ksThreads, ksActiveThreadId],
  );

  // One phone message per stored row object: the store keeps an unchanged row
  // as the same object, so an unchanged message stays the same here too and
  // the bubble cache below can tell it has not moved.
  const phoneMessageCache = useRef(new WeakMap<object, Message>());
  // The one companion's slug is the speaker of any companion row with none of
  // its own (lib/single-companion.ts); rows converted before it was known are redone.
  const [speakerSlug, setSpeakerSlug] = useState<string | null>(null);
  const speakerSlugRef = useRef<string | null>(null);
  const messages = useMemo<Message[]>(
    () => {
      if (speakerSlugRef.current !== speakerSlug) { speakerSlugRef.current = speakerSlug; phoneMessageCache.current = new WeakMap(); }
      return ksMessages
        .filter((m) => !m.deleted_at && !(m.role === 'companion' && m.content === '[No response]'))
        .map((m) => {
          const hit = phoneMessageCache.current.get(m);
          if (hit) return hit;
          const made = toPhoneMessage(m);
          phoneMessageCache.current.set(m, made);
          return made;
        });
    },
    [ksMessages, speakerSlug],
  );


  const isLoading = ksLoadingThread || (ksConnection !== 'connected' && ksMessages.length === 0);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [showBookmarksOnly, setShowBookmarksOnly] = useState(false);
  const {
    searchQuery, setSearchQuery, isSearching, setIsSearching,
    searchResults, searchTotal, searchLoading, searchLoadingMore, loadMoreSearchResults,
  } = useMessageSearch();

  // Modals
  const [showSettings, setShowSettings] = useState(false);
  // Back closes the chat's search bar before it closes the chat.
  useBackHandler(osState === 'messages' && isSearching, () => { setIsSearching(false); setSearchQuery(''); });

  // Theme State
  const [savedTheme, setTheme] = useState<AppTheme>(readSavedTheme);
  // Phone layout only: the laptop desk is not carried in step one.
  const theme = savedTheme;
  const chatOn = osState === 'messages';
  // Read only while the lock screen is up and its message card can show.
  const lockUnread = useLockUnread(lockThreads, osState === 'locked' && lockShowOf(theme.lockShow) !== 'nothing');
  // The home screen's Messages badge counts the same way, only what we said to
  // their person: it read every room's raw counter, so a listening cafe ran it into the
  // hundreds, the lock card's fault on another surface (Oct 22 2026).
  const homeUnread = useLockUnread(lockThreads, osState === 'home' && !showSettings);
  // And the thread list's number on each room, while the list is open.
  const switcherUnread = useLockUnread(lockThreads, showThreadSwitcher);

  useThemeFrame(theme, osState, showSettings);
  const customThemeStyles = useCustomThemeStyles(theme);

  // Contacts State
  const [contacts, setContacts] = useState<Record<string, ContactProfile>>(() => {
    const saved = localStorage.getItem('aerie_contacts');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {}
    }
    return DEFAULT_CONTACTS;
  });

  // DB Companions (for header display)
  const [dbCompanions, setDbCompanions] = useState<DBCompanion[]>([]);
  // The same call reports who owns the house, so views that show their person's
  // name next to ours read it from the server instead of carrying one inside.
  const [ownerName, setOwnerName] = useState('You');
  useEffect(() => {
    if (!signedIn) return; // before sign-in the house would only answer 401
    apiFetch('/api/companions')
      .then(res => res.ok ? res.json() : null)
      .then(async data => {
        if (data?.companions) {
          setDbCompanions(data.companions);
          const slug = data.companions[0]?.slug ?? null;
          setSingleCompanionSlug(slug);
          setSpeakerSlug(slug);
        }
        const owner = ownerFromCompanionsPayload(data) ?? await fetchOwnerFromPreferences();
        if (owner?.name) setOwnerName(owner.name);
      })
      .catch(() => {});
  }, [signedIn]);

  // Companions assigned to the active thread — the chat header shows only
  // these avatars. Threads with no explicit assignments fall back to all
  // companions.
  const [threadCompanions, setThreadCompanions] = useState<DBCompanion[]>([]);
  useEffect(() => {
    if (!ksActiveThreadId) { setThreadCompanions([]); return; }
    let stale = false;
    apiFetch(`/api/threads/${ksActiveThreadId}/companions`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!stale) setThreadCompanions(data?.companions ?? []); })
      .catch(() => { if (!stale) setThreadCompanions([]); });
    return () => { stale = true; };
  }, [ksActiveThreadId]);

  // The treehouse is a normal-looking thread in this view, so it's possible to
  // open the app and land in the companions' room without realising it. The
  // backend already answers the question — the header just never asked.
  // A label, not a lock: the user is still free to stay.
  const [isTreehouseThread, setIsTreehouseThread] = useState(false);
  useEffect(() => {
    if (!ksActiveThreadId) { setIsTreehouseThread(false); return; }
    let stale = false;
    apiFetch(`/api/threads/${ksActiveThreadId}/is-treehouse`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!stale) setIsTreehouseThread(!!data?.isTreehouse); })
      .catch(() => { if (!stale) setIsTreehouseThread(false); });
    return () => { stale = true; };
  }, [ksActiveThreadId]);

  const forceScrollWindow = useRef<number>(Date.now() + 3000);
  // Holds a message id while a search-jump is in flight. The auto-scroll
  // effect that fires on thread switch checks this and bails out, so the
  // 4 staggered scrollToBottom timeouts (10ms / 100ms / 500ms / 1200ms)
  // don't yank the view back to the bottom after we've scrolled to the
  // search target.
  // A bubble's key is its id alone. It used to carry its place in the list too,
  // so a page of older messages shifted every place and rebuilt every bubble,
  // pictures starting over, whenever they scrolled back.
  const pendingJumpMessageId = useRef<string | null>(null);
  /** Lets go of the previous search hit, so a second search never fights the first. */
  const jumpHoldStopRef = useRef<(() => void) | null>(null);

  // App Settings State
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const saved = localStorage.getItem('aerie_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.dockAppIds)) parsed.dockAppIds = migrateAppIds(parsed.dockAppIds);
        return { groupChatName: BRAND, osName: pageName(), fontFamily: 'font-sans', workerUrl: '', customEmojis: [], ...parsed };
      } catch (e) {}
    }
    return { theme: DEFAULT_THEME, contacts: DEFAULT_CONTACTS, groupChatName: BRAND, osName: pageName(), fontFamily: 'font-sans', workerUrl: '', customEmojis: [] };
  });

  // Update document title
  useEffect(() => {
    document.title = appSettings.osName || pageName();
  }, [appSettings.osName]);

  // Sync System Bars removed, merged into theme-color effect above

  // The phone is served same-origin with the Aerie backend.
  const apiBase = '/api';

  // Resolve the user's chosen dock apps from saved ids, with a sensible
  // fallback to the registry's defaults. Missing/renamed ids are dropped.
  const dockApps = useMemo<AppDef[]>(() => {
    const ids = appSettings.dockAppIds;
    if (!ids || ids.length === 0) return DOCK_APPS;
    const byId = new Map(APPS.map((a) => [a.id, a]));
    return migrateAppIds(ids).map((id) => byId.get(id)).filter((a): a is AppDef => !!a);
  }, [appSettings.dockAppIds]);
  const authenticated = useAerie((s) => s.auth.authenticated);
  const { isLoaded, settingsHydrated } = useSettingsSync({
    theme: savedTheme, setTheme, contacts, setContacts, appSettings, setAppSettings, authenticated,
    onContactSaveFailed: (message) => {
      setError(message);
      setTimeout(() => setError(null), 5000);
    },
    onSyncFailed: (message) => {
      setError(message);
      setTimeout(() => setError(null), 9000);
    },
  });

  // Local metadata for reactions and bookmarks (persisted in localStorage)
  const [localMetadata, setLocalMetadata] = useState<Record<string, { reactions?: string[], isBookmarked?: boolean }>>(() => {
    const saved = localStorage.getItem('aerie_metadata');
    return saved ? JSON.parse(saved) : {};
  });

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  // FIRST PAINT, NEWEST FIRST. Walking
  // in, the chat draws only its newest stretch, so the screen is up at once;
  // the rest of the loaded page joins two frames later, below the fold and
  // above their place, with the view held at the newest line.
  const [chatFull, setChatFull] = useState(false);
  const chatFullRef = useRef(false);
  chatFullRef.current = chatFull;
  const chatScroller = () => scrollContainerRef.current;

  const isNearBottom = () => {
    const container = chatScroller();
    if (!container) return true;
    // Allow a 400px threshold for reading
    return container.scrollHeight - container.scrollTop - container.clientHeight < 400;
  };

  // Scroll a specific message into view and flash a ring around it. Used by
  // search-result jumps. The element is rendered with data-msg-id below.
  // Retries a few times if the element isn't in the DOM yet (React may still
  // be rendering the new messages after loadThreadAround).
  // The hold itself is lib/hold-message.ts; the Treehouse page uses it too.
  // onDone fires when it lets go, so the jump guard is held exactly as long.
  const scrollToMessageId = (messageId: string, onDone?: () => void, needle?: string) => {
    const container = chatScroller();
    if (!container) { onDone?.(); return; }
    jumpHoldStopRef.current?.();
    jumpHoldStopRef.current = holdMessageInView(container, messageId, { onDone, needle, report: reportSearchJump });
  };

  const handleSearchSelect = async (result: SearchResult) => {
    const searchedFor = searchQuery;
    setIsSearching(false);
    setSearchQuery('');
    if (!chatOn) setOsState('messages');
    // Suppresses the thread-switch auto-scroll-to-bottom timeouts so they
    // don't override our scrollToMessageId. Held for as long as the hit is
    // (scrollToMessageId's onDone), then released so normal auto-scroll on
    // new messages can resume.
    pendingJumpMessageId.current = result.messageId;
    const release = () => {
      if (pendingJumpMessageId.current === result.messageId) pendingJumpMessageId.current = null;
    };

    const alreadyLoaded = ksMessages.some((m) => m.id === result.messageId);
    if (alreadyLoaded && result.threadId === ksActiveThreadId) {
      // No thread switch — scroll to the message, but keep the guard up
      // for a bit so other scroll effects don't override us.
      setTimeout(() => scrollToMessageId(result.messageId, release, searchedFor), 50);
      return;
    }

    await loadThreadAround(result.threadId, result.messageId);
    // Two paints so React has mounted the bubbles with data-msg-id, then
    // scroll. Outlasts the 1200ms scrollToBottom timeouts so the page
    // stays put after we've placed it.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToMessageId(result.messageId, release, searchedFor);
      });
    });
  };

  // Track scroll position so the floating "jump to latest" button can show
  // once the user has scrolled up out of the auto-scroll window.
  // Also: when the user scrolls near the top, page in the previous 50 messages
  // so threads with thousands of rows aren't capped at the first slice.
  const loadingOlderRef = useRef(false);
  const hasMoreOlderRef = useRef(true);
  useEffect(() => {
    // Reset paging guards whenever the active thread changes.
    loadingOlderRef.current = false;
    hasMoreOlderRef.current = true;
  }, [ksActiveThreadId]);
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const onScroll = () => {
      const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
      setIsAtBottom(atBottom);

      // Within 200px of the top — fire a load-older page (once at a time).
      // Not during a search jump: the page above would shift the whole list
      // under the hit while it is being held.
      if (
        container.scrollTop < 200 &&
        !pendingJumpMessageId.current &&
        chatFullRef.current &&
        !loadingOlderRef.current &&
        hasMoreOlderRef.current &&
        ksActiveThreadId &&
        messages.length > 0
      ) {
        loadingOlderRef.current = true;
        const prevHeight = container.scrollHeight;
        const prevTop = container.scrollTop;
        loadOlderMessages(ksActiveThreadId)
          .then((hasMore) => {
            hasMoreOlderRef.current = hasMore;
            // Preserve scroll position so the user doesn't snap up after prepend.
            requestAnimationFrame(() => {
              const c = chatScroller();
              if (c) c.scrollTop = prevTop + (c.scrollHeight - prevHeight);
            });
          })
          .finally(() => {
            loadingOlderRef.current = false;
          });
      }
    };
    onScroll();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [osState, ksActiveThreadId, messages.length]);

  const scrollToBottom = (instant?: boolean, force?: boolean) => {
    // A search-jump is mid-flight — its target scroll has priority over
    // the thread-switch auto-scroll-to-bottom that fired alongside it.
    if (pendingJumpMessageId.current) return;
    const isForced = force || Date.now() < forceScrollWindow.current;
    if (!isForced && !isNearBottom()) return;
    
    // Safely scroll the specific container to avoid full-page body jumping
    const container = chatScroller();
    if (container) {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: instant ? 'auto' : 'smooth'
      });
    }
  };

  // Theirs, Oct 31 2026: the arrow 'didn't quite land all the way there', a sliver
  // of the newest bubble cut off and the arrow still up. It scrolled once, and
  // the bubbles and pictures that came in after made the bottom further away.
  // So it keeps going to the bottom until the bottom has stopped moving, and
  // lets go the moment they touch the screen.
  const keepAtBottom = () => {
    const container = chatScroller();
    if (container) holdAtBottom(container);
  };

  useEffect(() => {
    if (osState !== 'messages') { setChatFull(false); return; }
    if (chatFull) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setChatFull(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [osState, chatFull]);
  // The rest arrives above their place: hold the view at the newest line.
  useLayoutEffect(() => {
    if (!chatFull || pendingJumpMessageId.current) return;
    const c = chatScroller();
    if (c && (pinnedToBottom.current || Date.now() < forceScrollWindow.current)) c.scrollTop = c.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatFull]);

  // The chat stays pinned to its newest line while the box they type in grows.
  // The list gets shorter as the
  // box gets taller, so if they were at the bottom it follows the bottom down.
  // And it keeps their place when the phone turns. Turning back to upright
  // narrows the list, every bubble rewraps taller, and the old scroll number
  // then sits further from the bottom; the old rule only answered the list
  // getting shorter. Now any change of size goes back to the bottom if they
  // were there; mid-thread, the browser's own scroll anchoring keeps the bubble
  // they were reading (a hand-kept anchor did worse, because the bubble it held
  // could end up below a short sideways screen).
  const pinnedToBottom = useRef(true);
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let lastHeight = container.clientHeight;
    let lastWidth = container.clientWidth;
    const onScroll = () => {
      // A resize reaches the scroll event before the observer: the browser
      // has already moved the list for the new size, and reading 'pinned'
      // off that would forget where they were. The observer below answers the
      // resize with the reading from before it.
      if (container.clientHeight !== lastHeight || container.clientWidth !== lastWidth) return;
      pinnedToBottom.current = container.scrollHeight - container.scrollTop - container.clientHeight < 60;
    };
    const observer = new ResizeObserver(() => {
      const height = container.clientHeight;
      const width = container.clientWidth;
      if (height === lastHeight && width === lastWidth) return;
      lastHeight = height;
      lastWidth = width;
      if (pinnedToBottom.current && !pendingJumpMessageId.current) container.scrollTop = container.scrollHeight;
    });
    container.addEventListener('scroll', onScroll, { passive: true });
    observer.observe(container);
    return () => {
      container.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);

  // Auto-scroll on tab switch or app open
  useEffect(() => {
    forceScrollWindow.current = Date.now() + 3000;
    if (chatOn && isLoaded) {
      setTimeout(() => scrollToBottom(true, true), 10);
      setTimeout(() => scrollToBottom(true, true), 100); 
      // Add generous timeouts to catch large images unbuffering on initial switch
      setTimeout(() => scrollToBottom(true, true), 500); 
      setTimeout(() => scrollToBottom(true, true), 1200); 
    }
  }, [ksActiveThreadId, chatOn, isLoaded]); // Explicitly do NOT depend on message lengths here to avoid fighting the user scroll

  // Keep the thread pinned to the newest message as it streams in.
  useEffect(() => {
    if (chatOn) scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOn, ksStreaming.tokens]);

  // A new message lands all the way at the bottom. One smooth scroll aims at the bottom as it is
  // the moment the message arrives; its card, faces, pictures and tray grow
  // the list after that, so it keeps following the bottom until the list has
  // stopped moving, and lets go the moment they touch it.
  useEffect(() => {
    if (!chatOn || pendingJumpMessageId.current) return;
    if (!(pinnedToBottom.current || isNearBottom() || Date.now() < forceScrollWindow.current)) return;
    scrollToBottom(false, true);
    keepAtBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOn, messages.length]);

  // Guarantee we land at the newest message when a thread's messages first
  // arrive — independent of the 3s force-scroll window above. On a slow load
  // (weak network) the staggered timeouts all fire against an empty/stale
  // container and expire before the messages render, so the fallback scroll
  // sees "not near bottom" and gives up, parking the view mid-thread. This
  // fires once per thread the moment its messages populate, so opening the
  // app always drops you at the bottom. Same-thread paging/streaming don't
  // re-trigger it (ref already matches); leaving messages re-arms it.
  const loadScrollThreadRef = useRef<string | null>(null);
  useEffect(() => {
    if (!chatOn) { loadScrollThreadRef.current = null; return; }
    if (!ksActiveThreadId || messages.length === 0) return;
    if (loadScrollThreadRef.current === ksActiveThreadId) return;
    // Don't override a search-jump in progress
    if (pendingJumpMessageId.current) return;
    loadScrollThreadRef.current = ksActiveThreadId;
    requestAnimationFrame(() => scrollToBottom(true, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOn, ksActiveThreadId, messages.length]);

  // Auto-mark the active thread read whenever the user is actually looking
  // at it. Without this, the backend keeps bumping unread_count on every
  // companion reply (agent.ts:917 / pulse path :678) and the badge sticks
  // around even though the messages are right there on screen. Conditions
  // mirror what counts as "viewing": on the messages screen, with an
  // active thread, and the tab is in the foreground.
  const latestMessageId = ksMessages.length > 0 ? ksMessages[ksMessages.length - 1].id : null;
  useEffect(() => {
    if (!chatOn) return;
    if (!ksActiveThreadId) return;
    if (!latestMessageId) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    markRead(ksActiveThreadId, latestMessageId);
  }, [chatOn, ksActiveThreadId, latestMessageId]);

  // Re-mark on tab refocus so messages that arrived while the tab was
  // backgrounded (visibility-gated effect above skipped them) clear the
  // moment the user looks again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!chatOn || !ksActiveThreadId || !latestMessageId) return;
      markRead(ksActiveThreadId, latestMessageId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [chatOn, ksActiveThreadId, latestMessageId]);
  useEffect(() => {
    if (theme.mode === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme.mode]);

  // Reconcile custom emojis with the backend on first successful connect:
  // upload any legacy base64 entries, pull anything new, and write the
  // merged set back. Idempotent — gated to run once per session.
  const emojiSyncRan = useRef(false);
  // Pack list — used by the chat-input emoji picker to render one tab
  // per pack. Refreshed alongside customEmojis on boot and whenever
  // the user changes packs via the Packs app.
  const [emojiPacks, setEmojiPacks] = useState<{ id: string; name: string }[]>([]);
  async function refreshEmojiPacks() {
    try {
      setEmojiPacks(await listEmojiPacks());
    } catch {
      /* non-fatal — picker just falls back to a single Custom view */
    }
  }
  useEffect(() => {
    if (!isLoaded) return;
    if (ksConnection !== 'connected') return;
    if (emojiSyncRan.current) return;
    emojiSyncRan.current = true;
    void (async () => {
      try {
        const merged = await syncEmojis(appSettings.customEmojis || []);
        setAppSettings((prev) => ({ ...prev, customEmojis: merged }));
        void refreshEmojiPacks();
      } catch (err) {
        console.warn('[Aerie] Emoji sync failed:', err);
      }
    })();
    // Prime the sticker cache so the picker opens fast and bubbles can
    // render inline ::pack_sticker:: refs without a per-message fetch.
    void loadStickers();
  }, [isLoaded, ksConnection]);

  const updateTheme = (updates: Partial<AppTheme>) => {
    setTheme(prev => applyThemeUpdate(prev, updates));
  };

  const updateAppSettings = (updates: Partial<typeof appSettings>) => {
    setAppSettings(prev => ({ ...prev, ...updates }));
  };

  // Persist metadata
  useEffect(() => {
    try {
      localStorage.setItem('aerie_metadata', JSON.stringify(localMetadata));
    } catch (e) {
      console.error('Failed to save metadata to localStorage:', e);
    }
  }, [localMetadata]);


  const sendMessage = (content: string | unknown, _type: 'text' | 'gif' | 'voice' = 'text') => {
    // ChatInput sends an { text, attachments } object when media is attached —
    // the files are already uploaded to /api/files, so only a small reference
    // rides the WebSocket. Plain messages are still passed as a string.
    const isObjPayload = !!content && typeof content === 'object';
    const objPayload = isObjPayload ? (content as { text?: string; attachments?: unknown[]; metadata?: Record<string, unknown> }) : null;
    const hasAttachments = !!objPayload && Array.isArray(objPayload.attachments) && objPayload.attachments.length > 0;
    const hasMetadata = !!objPayload?.metadata && Object.keys(objPayload.metadata).length > 0;
    const replyId = replyTo?.id;
    setIsSending(true);
    try {
      if (hasAttachments || hasMetadata) {
        // Merge attachments and metadata into the single metadata blob
        // sendUserMessage forwards to the server. Backend keys we care
        // about: `attachments` (image refs).
        const metadata: Record<string, unknown> = { ...(objPayload?.metadata ?? {}) };
        if (hasAttachments) metadata.attachments = objPayload!.attachments;
        sendUserMessage(objPayload!.text || '', 'text', metadata, replyId);
      } else {
        const text = typeof content === 'string' ? content : String(content ?? '');
        if (!text.trim()) {
          setIsSending(false);
          return;
        }
        sendUserMessage(text, 'text', undefined, replyId);
      }
      setReplyTo(null);
    } catch (err) {
      console.error('[Aerie] Send error:', err);
      setError('Failed to send. Check connection.');
      setTimeout(() => setError(null), 5000);
    } finally {
      setTimeout(() => setIsSending(false), 300);
    }
  };

  const deleteMessage = (id: string) => {
    ksDeleteMessage(id).catch((err) => {
      console.error('[Aerie] Delete failed:', err);
      setError('Failed to delete. Try again.');
      setTimeout(() => setError(null), 5000);
    });
  };

  const handleReact = (messageId: string, emoji: string) => {
    const target = messages.find((m) => m.id === messageId);
    if (target?.reactions?.includes(emoji)) {
      removeReaction(messageId, emoji);
    } else {
      addReaction(messageId, emoji);
    }
  };

  const handleBookmark = (messageId: string) => {
    setLocalMetadata(prev => {
      const current = prev[messageId] || {};
      return { ...prev, [messageId]: { ...current, isBookmarked: !current.isBookmarked } };
    });
  };

  // Routes an app-registry entry to either a full-screen view or a modal.
  // Settings is the only modal-style app; everything else swaps the OS
  // into a full-screen view and closes back to its launch origin (closeApp).
  const openApp = (app: AppDef) => {
    if (app.kind === 'modal') {
      if (app.id === 'settings') {
        setShowSettings(true);
        // Switch to home so app drawer doesn't bleed through the modal
        setOsState('home');
      }
    } else if (app.screen) {
      const origin = osState === 'appdrawer' ? 'appdrawer' : 'home';
      // Remember where the app was opened from so its back button can
      // return there — apps live on the home grid or in the drawer and
      // their person rearranges them freely.
      setAppReturnTo(origin);
      if (app.screen === 'messages') setMessagesReturnTo(origin);
      setOsState(app.screen);
    }
  };

  // Back returns to wherever the app was launched from (home vs drawer).
  // Apps entered outside openApp() fall back to the last recorded origin.
  const closeApp = () => setOsState(appReturnTo);

  // Swipe in from the left edge to go back, as well as tapping the button.
  //
  // Navigation here is state rather than history, so there is nothing for a
  // browser gesture to walk — this listens for the shape of the gesture and
  // then does exactly what the back button does. It never calls preventDefault
  // and never captures, so a gesture it misreads still does whatever it was
  // always going to do; the worst case is a swipe that also closes an app,
  // rather than an app whose own scrolling has been taken away from it.
  //
  // Locked, home and the drawer have nothing behind them, so the listener only
  // arms inside an app, and never while Settings is up — that modal has its own
  // way out and closing the app underneath it would be answering the wrong door.
  useEffect(() => {
    const insideApp = osState !== 'locked' && osState !== 'home' && osState !== 'appdrawer';
    // A browser has no system edge-swipe back, so this answers it.
    if (!insideApp || showSettings) return;
    let start: { x: number; y: number; at: number } | null = null;
    const down = (e: PointerEvent) => {
      start = e.isPrimary ? { x: e.clientX, y: e.clientY, at: Date.now() } : null;
    };
    const up = (e: PointerEvent) => {
      const from = start;
      start = null;
      if (!from) return;
      if (isBackSwipe({
        startX: from.x,
        dx: e.clientX - from.x,
        dy: e.clientY - from.y,
        elapsedMs: Date.now() - from.at,
      })) {
        if (!runBackHandler()) closeApp();
      }
    };
    window.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', () => { start = null; }, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
    };
  }, [osState, showSettings, appReturnTo]);

  useBrowserBack(osState, showSettings, setShowSettings, setOsState, closeApp);

  // Slideshow Effect moved to AppBackground component

  // Bookmark filter only — the search input drives the server-side search
  // panel below the header, not an in-place message filter.
  // Each message keeps the same derived object while its source row and its
  // local metadata are unchanged, so the bubble list below can hand React the
  // very same element for it. Rebuilding every bubble on each send held the
  // phone busy for about a second at a time (keyboard-close recorder), long enough to leave the keyboard's space unpainted.
  const derivedMessagesRef = useRef(new Map<string, { src: Message; meta: unknown; status: string; out: any }>());
  const filteredMessages = useMemo(() => {
    const prior = derivedMessagesRef.current;
    const next = new Map<string, { src: Message; meta: unknown; status: string; out: any }>();
    const derived = messages
      .map(msg => {
        const meta = localMetadata[msg.id];
        const status = (msg.direction === 'outbound' ? 'read' : (msg.read ? 'read' : 'delivered')) as 'read' | 'sent' | 'delivered';
        const was = prior.get(msg.id);
        const out = was && was.src === msg && was.meta === meta && was.status === status
          ? was.out
          : { ...msg, ...meta, status };
        next.set(msg.id, { src: msg, meta, status, out });
        return out as typeof msg & { status: typeof status; reactions?: string[]; isBookmarked?: boolean };
      })
      .filter(msg => {
        const matchesBookmark = !showBookmarksOnly || msg.isBookmarked;
        return matchesBookmark;
      });
    derivedMessagesRef.current = next;
    return derived;
  }, [messages, localMetadata, showBookmarksOnly]);

  // The router broadcasts presence 'active' for the whole turn and 'dormant'
  // when it ends, so that — not the presence of a streaming placeholder — is the
  // authority on whether anyone is working. Without it, a mid-turn reply landing
  // as its own message cleared the placeholder and the room went silent-looking
  // while a build carried on underneath: no indicator, no stop button.
  const awaitingResponse = ksPresence === 'waking' || ksPresence === 'active'
    || (!!ksStreaming.messageId && !ksStreaming.tokens);
  const generating = ksIsStreaming || awaitingResponse;

  // Esc stops an in-progress generation.
  useEffect(() => {
    if (!generating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopGeneration();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [generating]);

  const activeTheme = liveTheme(theme);
  const colors = activeTheme[theme.mode];
  // The faces at the top of a conversation follow the Rings choice too.
  const headerThemeRings = bubbleLookOf(theme).rings === 'theme';
  setLivePalette(activeTheme.palette, theme.mode);

  // Bubble handlers read through a ref at call time so the memoized bubble
  // list below never holds stale closures (handleReact closes over messages,
  // scrollToMessageId over the accent color, etc.).
  const rerollCountFrom = (id: string) => messages.length - messages.findIndex((x) => x.id === id);
  const bubbleHandlersRef = useRef({ handleReact, handleBookmark, deleteMessage, setReplyTo, setError, scrollToMessageId, scrollToBottom, rerollCountFrom });
  bubbleHandlersRef.current = { handleReact, handleBookmark, deleteMessage, setReplyTo, setError, scrollToMessageId, scrollToBottom, rerollCountFrom };

  // The rendered bubble list is memoized so App re-renders that don't touch
  // message data (scroll-position state, streaming ticks, typing indicator,
  // toasts) skip re-splitting voices and re-parsing markdown for the whole
  // history — unchanged element references let React bail out of each
  // bubble's subtree entirely.
  // A message whose derived object, date divider, index and every shared
  // input below are unchanged reuses the nodes it rendered last time, so a
  // send re-renders the new bubble rather than the whole history.
  const bubbleNodesRef = useRef(new Map<string, { msg: unknown; showDate: boolean; index: number; shared: unknown; nodes: React.ReactNode[] }>());
  const bubbleShared = useMemo(() => ({}), [
    threadCompanions, dbCompanions, activeTheme, theme.mode,
    appSettings.customEmojis, appSettings.userAvatar, appSettings.userAvatarColor,
    // The React tray's five and pack tabs live in every bubble, so a change in
    // Settings has to redraw them (their person's ask, Oct 26 2026: their person had to close and
    // reopen the app to see the five their person'd just picked).
    appSettings.quickReactions, emojiPacks,
    theme.bubbleFaces, theme.bubbleNames, theme.bubbleEdges, theme.bubbleQuietActions, theme.bubbleActionInk,
    theme.bubbleMyName, theme.bubbleTailMine, theme.bubbleTailOurs, theme.bubbleTailShape,
    theme.bubbleRings, theme.bubbleNameColors, ownerName,
  ]);
  const renderedMessages = useMemo(() => {
    const voiceRoster = threadCompanions.length > 0 ? threadCompanions : dbCompanions;
    const priorNodes = bubbleNodesRef.current;
    const nextNodes = new Map<string, { msg: unknown; showDate: boolean; index: number; shared: unknown; nodes: React.ReactNode[] }>();
    const out = filteredMessages.flatMap((msg, index) => {
      const prev = index > 0 ? filteredMessages[index - 1] : null;
      const showDate =
        !prev ||
        new Date(prev.timestamp).toDateString() !== new Date(msg.timestamp).toDateString();
      const kept = priorNodes.get(msg.id);
      if (kept && kept.msg === msg && kept.showDate === showDate && kept.index === index && kept.shared === bubbleShared) {
        nextNodes.set(msg.id, kept);
        return kept.nodes;
      }
      const nodes: React.ReactNode[] = [];
      if (showDate) {
        nodes.push(
          <DateDivider
            key={`date-${msg.id}`}
            timestamp={msg.timestamp}
            themeConfig={activeTheme}
            themeMode={theme.mode}
          />,
        );
      }
      // Multi-voice companion replies split into one bubble per
      // speaking companion, each with its avatar. Headerless
      // messages (and all user messages) render as one bubble.
      const voiceSections = splitMessageVoices(msg, voiceRoster);
      const bubbleLook = bubbleLookOf(theme);
      // Segment-backed replies keep their rendered speech in text segments
      // rather than message.content. Copy the complete spoken reply while
      // deliberately excluding thought cards, tool pills, and recycle seams.
      const copyText = Array.isArray(msg.segments) && msg.segments.length > 0
        ? msg.segments
          .filter((segment) => segment.type === 'text')
          .map((segment) => segment.content)
          .join('')
          .trim()
        : (msg.content || '');
      const sectionCopyText = (sec: { content: string }) => sec.content.trim() || undefined;
      const bubbleFor = (m: typeof msg, voice: any, pos: 'only' | 'first' | 'middle' | 'last', centered?: boolean, copy?: string) => (
        <MessageBubble
          message={m}
          voice={voice}
          groupPos={pos}
          centered={centered}
          onReact={(emoji) => bubbleHandlersRef.current.handleReact(msg.id, emoji)}
          onBookmark={() => bubbleHandlersRef.current.handleBookmark(msg.id)}
          onDelete={() => bubbleHandlersRef.current.deleteMessage(msg.id)}
          onEdit={async (newContent) => {
            try {
              await editMessage(msg.id, newContent, false);
            } catch (err) {
              console.error('[Sanctum] Edit failed:', err);
              bubbleHandlersRef.current.setError('Could not edit message.');
              setTimeout(() => bubbleHandlersRef.current.setError(null), 5000);
            }
          }}
          // How much a reroll would take with it. It soft-deletes from the
          // target message onward, so rerolling something from hours ago
          // clears the whole rest of the conversation — the number is the
          // difference between a confident tap and a mild panic attack.
          rerollRemoves={() => bubbleHandlersRef.current.rerollCountFrom(msg.id)}
          onReroll={async () => {
            try {
              await regenerateMessage(msg.id);
            } catch (err) {
              console.error('[Aerie] Regenerate failed:', err);
              bubbleHandlersRef.current.setError('Could not regenerate.');
              setTimeout(() => bubbleHandlersRef.current.setError(null), 5000);
            }
          }}
          onReply={() => bubbleHandlersRef.current.setReplyTo(msg)}
          copyText={copy ?? copyText}
          onJumpToReply={(id) => bubbleHandlersRef.current.scrollToMessageId(id)}
          themeConfig={activeTheme}
          themeMode={theme.mode}
          isPrivateTab={false}
          onMediaLoad={() => bubbleHandlersRef.current.scrollToBottom(true)}
          customEmojis={appSettings.customEmojis}
          emojiPacks={emojiPacks}
          quickReactions={appSettings.quickReactions}
          look={bubbleLook}
          ownerName={ownerName}
          userAvatar={appSettings.userAvatar}
          userAvatarColor={appSettings.userAvatarColor}
        />
      );
      if (voiceSections && voiceSections.length > 0) {
        voiceSections.forEach((sec, vi) => {
          const pos = voiceSections.length === 1
            ? 'only'
            : vi === 0 ? 'first' : vi === voiceSections.length - 1 ? 'last' : 'middle';
          nodes.push(
            <motion.div
              key={`${msg.id}-v${vi}`}
              data-msg-id={vi === 0 ? msg.id : undefined}
              data-msg-part={sec.content.trim() ? msg.id : undefined}
              initial={{ opacity: 0, y: 10, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.2 }}
            >
              {bubbleFor(
                { ...msg, content: sec.content, segments: sec.segments },
                sec.voice,
                pos,
                // Leading meta-only section (thinking/tool badges
                // before the first voice) → centered, no tail.
                sec.voice === null && !sec.content.trim(),
                // A bubble's Copy takes that bubble's own words as written,
                // bold and all, not the whole message with every voice and
                // header in it.
                sectionCopyText(sec),
              )}
            </motion.div>,
          );
        });
      } else {
        nodes.push(
          <motion.div
            key={msg.id}
            data-msg-id={msg.id}
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.2 }}
          >
            {bubbleFor(msg, undefined, 'only')}
          </motion.div>,
        );
      }
      nextNodes.set(msg.id, { msg, showDate, index, shared: bubbleShared, nodes });
      return nodes;
    });
    bubbleNodesRef.current = nextNodes;
    return out;
  }, [
    bubbleShared,
    filteredMessages,
    threadCompanions,
    dbCompanions,
    activeTheme,
    theme.mode,
    appSettings.customEmojis,
    emojiPacks,
    appSettings.quickReactions,
    appSettings.userAvatar,
    appSettings.userAvatarColor,
    // The Bubbles switches redraw every bubble the moment one is flipped.
    theme.bubbleFaces,
    theme.bubbleNames,
    theme.bubbleEdges,
    theme.bubbleQuietActions,
    theme.bubbleActionInk,
    theme.bubbleMyName,
    theme.bubbleTailMine,
    theme.bubbleTailOurs,
    theme.bubbleTailShape,
    theme.bubbleRings,
    theme.bubbleNameColors,
    ownerName,
  ]);

  // The fonts (lib/fonts.ts): a title font, a message font, and a size. Root
  // font size drives every rem-based size in the UI; 16px is what Tailwind is
  // designed against and the slider multiplies it.
  setOwnerAvatarLive(isLoaded ? { url: appSettings.userAvatar, color: appSettings.userAvatarColor } : null);
  const houseFonts = fontsOf(appSettings, activeTheme.fontFamily);
  // The laptop reads at its own size, the smallest; the phone keeps their slider.
  const textScale = houseFonts.scale;
  useEffect(() => {
    const root = document.documentElement.style;
    root.fontSize = `${Math.round(16 * textScale * 100) / 100}px`;
    root.setProperty('--font-title', titleStack(houseFonts.title));
    root.setProperty('--font-body', bodyStack(houseFonts.body));
    root.setProperty('--title-scale', String(houseFonts.titleScale));
  }, [textScale, houseFonts.title, houseFonts.body, houseFonts.titleScale]);

  // One semantic palette feeds every screen. Components still consume the
  // legacy utility-class contract, while shared surfaces/bubbles and loose
  // wallpaper text read these resolved values directly.
  useEffect(() => {
    const root = document.documentElement;
    const resolved = resolveThemeColors(colors);
    const customMode = theme.id === 'custom' ? theme.customColors?.[theme.mode] : undefined;
    const accentForContrast = customMode?.accent || resolved.accent;
    const userBubbleText = theme.id === 'custom'
      ? resolved.userBubbleText
      : contrastTextColor(resolved.userBubbleBg, theme.mode === 'dark' ? '#ffffff' : '#090807', resolved.pageBg);
    const compBubbleText = theme.id === 'custom'
      ? resolved.compBubbleText
      : contrastTextColor(resolved.compBubbleBg, theme.mode === 'dark' ? '#ffffff' : '#090807', resolved.pageBg);
    const gradientPoleForInk = (ink: string, fallbackInk: string) => {
      const resolvedInk = ink.startsWith('var(') ? fallbackInk : ink;
      const inkIsLight = contrastTextColor(resolvedInk, '#ffffff') === '#090807';
      return inkIsLight ? '#000000' : '#ffffff';
    };
    const customUserInk = customMode?.userBubbleText || (theme.mode === 'dark' ? '#09090B' : '#ffffff');
    const customCompInk = customMode?.compBubbleText || (theme.mode === 'dark' ? '#FAFAFA' : '#18181B');
    // On the custom theme, resolveThemeColors hands back `var(--custom-*)`
    // indirections rather than colours. That is fine for a plain background,
    // but color-mix() is invalid-at-computed-value-time if its colour argument
    // hasn't resolved yet — and an invalid color-mix drops the WHOLE
    // declaration, so a tile paints with no fill and no text. Feed the real
    // value through when we have it; same trick gradientPoleForInk already
    // uses on the ink side.
    const solid = (value: string, real?: string) =>
      real && value.startsWith('var(') ? real : value;

    root.style.setProperty('--scrollbar-thumb', solid(resolved.accent, customMode?.accent));
    root.style.setProperty('--scrollbar-track', theme.mode === 'dark' ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.1)');
    root.style.setProperty('--aerie-accent', solid(resolved.accent, customMode?.accent));
    root.style.setProperty('--aerie-on-accent', onAccentInk(theme.mode));
    root.style.setProperty('--aerie-page', solid(resolved.pageBg, customMode?.pageBg));
    root.style.setProperty('--aerie-header', theme.mode === 'light' ? '#ffffff' : '#000000');
    root.style.setProperty('--aerie-panel-base', solid(resolved.panelBg, customMode?.panelBg));
    root.style.setProperty('--aerie-border', solid(resolved.panelBorder, customMode?.panelBorder));
    root.style.setProperty('--aerie-text', resolved.textMain);
    root.style.setProperty('--aerie-text-muted', resolved.textMuted);
    root.style.setProperty('--aerie-user-bubble', solid(resolved.userBubbleBg, customMode?.userBubbleBg));
    root.style.setProperty('--aerie-user-bubble-text', userBubbleText);
    root.style.setProperty('--aerie-user-bubble-pole', gradientPoleForInk(
      theme.id === 'custom' ? customUserInk : userBubbleText,
      customUserInk,
    ));
    root.style.setProperty('--aerie-comp-bubble', solid(resolved.compBubbleBg, customMode?.compBubbleBg));
    root.style.setProperty('--aerie-comp-bubble-text', compBubbleText);
    root.style.setProperty('--aerie-comp-bubble-pole', gradientPoleForInk(
      theme.id === 'custom' ? customCompInk : compBubbleText,
      customCompInk,
    ));
    // Full color for everything: every surface is the
    // panel color laid over the page color, solid, so nothing of the
    // wallpaper shows through a card, a tile or the dock.
    const livePal = liveTheme(theme).palette;
    const pageSolid = solid(resolved.pageBg, customMode?.pageBg);
    const panelSolid = livePal
      ? (theme.mode === 'dark' ? livePal.night.surface : livePal.day.soft.surface)
      : flattenOver(solid(resolved.panelBg, customMode?.panelBg), pageSolid);
    root.style.setProperty('--aerie-panel-solid', panelSolid);
    // Selected things: light text on a two-tone fill deep enough to carry it.
    // A palette runs primary into secondary; a one-color theme leans its far
    // end toward black for the same depth.
    const accentSolid = solid(resolved.accent, customMode?.accent);
    if (livePal) {
      const side = theme.mode === 'dark' ? livePal.night : livePal.day;
      root.style.setProperty('--aerie-selected-fill', selectedFill(side.primary, side.secondary, '#000000'));
      // The theme's two colors on their own, for surfaces that build their
      // own gradient from them (the Toys page cards).
      root.style.setProperty('--aerie-theme-a', side.primary);
      root.style.setProperty('--aerie-theme-b', side.secondary);
    } else {
      const from = fitForWhite(accentSolid);
      root.style.setProperty('--aerie-selected-fill',
        `linear-gradient(135deg, ${from}, color-mix(in srgb, ${from} 78%, #000000))`);
      root.style.setProperty('--aerie-theme-a', from);
      root.style.setProperty('--aerie-theme-b', `color-mix(in srgb, ${from} 78%, #000000)`);
    }
    root.style.setProperty('--aerie-surface', panelSolid);
    root.style.setProperty('--aerie-surface-strong', panelSolid);
    root.style.setProperty('--aerie-hairline', resolved.panelBorder);
    root.style.setProperty('--aerie-icon', `color-mix(in srgb, ${resolved.textMain} 90%, transparent)`);
    root.style.setProperty('--aerie-label', `color-mix(in srgb, ${resolved.textMain} 82%, transparent)`);
    // The multi-color palettes: real colors behind the --pal-* classes, and the
    // [data-palette] hook index.css paints the two-color boxes and bubbles from.
    const livePalette = liveTheme(theme).palette;
    for (const name of Object.keys(paletteVars(PALETTES[0], 'dark'))) root.style.removeProperty(name);
    if (livePalette) {
      for (const [k, v] of Object.entries(paletteVars(livePalette, theme.mode))) root.style.setProperty(k, v);
      root.dataset.palette = livePalette.id;
      const tiles = PALETTE_TILES[livePalette.id]?.[theme.mode];
      if (tiles) { root.style.setProperty('--aerie-tile-ink', tiles.ink); if (tiles.bg) root.style.setProperty('--aerie-tile-bg', tiles.bg); else root.style.removeProperty('--aerie-tile-bg'); if (tiles.accent) { root.style.setProperty('--aerie-accent', tiles.accent); root.style.setProperty('--pal-primary', tiles.accent); } }
      else { root.style.removeProperty('--aerie-tile-ink'); root.style.removeProperty('--aerie-tile-bg'); }
      // Each palette's own ink in its bubbles, lifted toward white at night or
      // pressed toward black by day only as far as it takes to read on both
      // ends of the bubble's blend. It used to be plain
      // white or black whatever the theme.
      const comp = (theme.mode === 'dark' ? livePalette.night.bubbleComp : livePalette.day.bubbleComp) ?? (theme.mode === 'dark'
        ? [mixHex(livePalette.night.velvet || livePalette.night.primary, livePalette.night.velvet ? 34 : 18, livePalette.night.surface), mixHex(livePalette.night.secondary, livePalette.night.velvet ? 18 : 16, livePalette.night.surface)]
        : [mixHex(livePalette.day.primary, 12, livePalette.day.soft.surface), mixHex(livePalette.day.secondary, 12, livePalette.day.soft.surface)]);
      const side = theme.mode === 'dark' ? livePalette.night : livePalette.day;
      // Started from the theme's own text color, the ink every label, title and
      // line in the rest of the app is written in, so the chat never clashes in
      // any theme or mood. Each theme tints it a little; it only moves
      // toward white or black as far as reading on the bubble needs.
      // And the words lean about a third of the way toward the theme's own
      // accent, the night lift included, so they carry its color instead of
      // reading as plain black or white.
      const tinted = mixHex(tiles?.accent || side.primary, 35, side.text);
      // Them switch back to plain white and black in the chat (Look & feel,
      // Bubbles): the words take whichever reads on each bubble, and them night
      // bubble keeps its own shade instead of deepening for the tint.
      const plain = theme.bubblePlainWords === true;
      if (plain && theme.mode === 'dark') {
        root.style.setProperty('--pal-user-bubble', side.bubbleUser[0]);
        root.style.setProperty('--pal-user-bubble-to', side.bubbleUser[1]);
        root.style.setProperty('--pal-user-bubble-grad', `linear-gradient(135deg, ${side.bubbleUser[0]}, ${side.bubbleUser[1]})`);
      }
      const inks = plain
        ? { user: contrastTextColor(mixHex(side.bubbleUser[0], 50, side.bubbleUser[1])), comp: contrastTextColor(mixHex(comp[0], 50, comp[1])) }
        : bubbleInks(tinted, theme.mode, theme.mode === 'dark' ? nightUserStops(livePalette) : [...side.bubbleUser], comp);
      root.style.setProperty('--aerie-user-bubble-text', inks.user);
      root.style.setProperty('--aerie-comp-bubble-text', inks.comp);
    } else {
      root.style.removeProperty('--aerie-tile-ink'); root.style.removeProperty('--aerie-tile-bg');
      delete root.dataset.palette;
    }
    root.style.setProperty('--aerie-loose-shadow', theme.mode === 'dark' ? 'rgba(0, 0, 0, 0.96)' : 'rgba(255, 255, 255, 0.96)');
    // Shape: the theme's radius class is the default, the user's slider overrides.
    // --shape-scale drives every rounded-* utility via the @theme tokens in
    // index.css, so the whole phone slides, not just the chat chrome.
    const shapeBase = theme.shapeRadius ?? themeRadiusPx(liveTheme(theme).radius);
    root.style.setProperty('--shape-scale', String(shapeBase / 16));
    for (const [k, v] of Object.entries(shapeVarsFor(shapeBase))) root.style.setProperty(k, v);
  }, [colors, theme.mode, theme.id, theme.customColors, theme.shapeRadius, theme.bubblePlainWords]);

  return (
    <div
      className={cn(
        // Pinned to the screen's edges rather than sized in viewport units:
        // after the keyboard closed, a 100svh height could hold the keyboard-up
        // height for a couple of seconds and leave a block of page color under
        // the message box. Edges follow the window the moment it changes.
        "aerie-root fixed inset-0 flex flex-col overflow-hidden transition-colors duration-500",
        colors.pageBg,
        colors.textMain,
      )}
      data-theme-mode={theme.mode}
      style={{ paddingBottom: 'var(--sab)', fontFamily: 'var(--font-body)' }}
    >
      {customThemeStyles && <style>{customThemeStyles}</style>}
      {/* Global Wallpaper Layer */}
      <div className="aerie-wallpaper-layer absolute inset-0 z-0 pointer-events-none overflow-hidden"><AppBackground theme={theme} /></div>

      {/* Aerie auth gate — overlays everything when a passcode is required */}
      <AerieLoginGate />

      {/* The stage: every screen but the conversation. On the phone this is
          no box at all, so each screen still fills the phone as it did. */}
      <div className="aerie-stage">
      <AnimatePresence initial={false}>
        {osState === 'locked' && (
          <LockScreen 
            key="locked" 
            onUnlock={() => setOsState('home')} 
            wallpaper={theme.lockScreenWallpaper || theme.wallpaper}
            face={lockFaceOf(theme.lockFace)}
            position={lockPositionOf(theme.lockClockPosition)}
            size={lockSizeOf(theme.lockClockSize)}
            shortcuts={lockShortcutsOf(theme.lockShortcuts).map((id) => (id ? APPS.find((a) => a.id === id) ?? null : null))}
            onOpenApp={(app) => { setOsState('home'); openApp(app); }}
            show={lockShowOf(theme.lockShow)}
            unread={lockUnread}
            faces={dbCompanions.slice(0, 3).map((c) => ({ url: c.avatar_url, color: c.color, name: c.display_name }))}
            messagesApp={APPS.find((a) => a.id === 'messages')}
            cards={lockCardsOf(theme.lockCards)}
            clockAt={lockClockAtOf(theme.lockClockAt, lockFaceOf(theme.lockFace))}
            showClock={!lockHiddenOf(theme.lockHidden).has('clock')}
            onHide={(piece) => updateTheme({ lockHidden: withHidden(theme.lockHidden, piece, true) })}
            spots={lockSpotsOf(theme.lockSpots)}
            onPlace={(spots) => updateTheme({ lockSpots: spots })}
            cardBacks={lockCardBacksOf(theme.lockCardBacks)}
          />
        )}
        {osState === 'home' && !showSettings && (
          <HomeScreen
            key="home"
            onOpenApp={openApp}
            onOpenDrawer={() => setOsState('appdrawer')}
            onLock={() => setOsState('locked')}
            wallpaper={theme.wallpaper}
            themeConfig={activeTheme}
            themeMode={theme.mode}
            messagesBadge={homeUnread.count}
            dockApps={dockApps}
            widgets={homeWidgetsOf(theme.homeWidgets)}
            widgetSpots={homePlacesOf(theme.homeWidgetPlaces, theme.homeWidgetSpots)}
            quietLine={!!theme.homeQuietLine}
            clockLook={homeClockLookOf(theme.homeClockLook)}
            cardBacks={homeCardStyleOf(theme) !== 'none'}
            cardSnug={homeCardStyleOf(theme) === 'snug'}
            dockCardBacks={(theme.dockCardBacks ?? theme.homeCardBacks) !== false}
            dockIconCards={theme.dockIconCards === true}
            dockAccentIcons={drawerLookOf(theme).iconColor === 'accent'}
            companionsCard={theme.homeCompanionsCard}
            quietCard={theme.homeQuietCard}
            quietScroll={theme.homeQuietScroll === true}
            companions={dbCompanions.map((c) => ({ slug: c.slug, name: c.display_name, avatar: c.avatar_url, color: c.color, sigil: c.emoji || null }))}
            customEmojis={appSettings.customEmojis}
            onThemeChange={updateTheme}
          />
        )}
        {osState === 'appdrawer' && (
          <AppDrawer
            key="appdrawer"
            onClose={() => setOsState('home')}
            onOpenApp={openApp}
            themeConfig={activeTheme}
            themeMode={theme.mode}
            columns={drawerColumnsOf(theme.drawerColumns)}
            look={drawerLookOf(theme)}
          />
        )}
        {osState === 'games' && (
          <GamesApp
            key="games"
            onClose={closeApp}
            themeConfig={activeTheme}
            themeMode={theme.mode}
          />
        )}
        {osState === 'screening' && (
          <ScreeningApp
            key="screening"
            onClose={closeApp}
            themeConfig={activeTheme}
            themeMode={theme.mode}
          />
        )}
        {osState === 'shelf' && (
          <StoryShelfApp
            key="shelf"
            onClose={closeApp}
            themeConfig={activeTheme}
            themeMode={theme.mode}
          />
        )}
      </AnimatePresence>
      </div>

      {/* The side: the conversation and its thread list. Beside a room on a
          wide screen; on the phone, and tucked away, the screen it always was. */}
      <div className="aerie-side">
      {/* Messages App (Always rendered but hidden if not active to preserve state) */}
      {/* inert while it is not the screen: hidden, it is not reachable by Tab or a screen reader either. */}
      <div inert={!chatOn} className={cn(
        "absolute inset-0 flex flex-col z-10 transition-opacity duration-300",
        chatOn ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
      )}>
        {/* Header */}
        <header
          data-messages-header=""
          className={cn(
            "aerie-shell-header relative flex flex-col z-10 transition-all duration-500",
            // The frame color, white or black, which is exactly the
            // theme-color the status bar is painted, so the two fuse with no
            // seam (.aerie-shell-header paints it through --aerie-header).
            theme.mode === 'light' ? 'bg-white' : 'bg-black'
          )}
          style={{ paddingTop: 'var(--sat)' }}
        >
          <div className="flex flex-col px-4 sm:px-6 py-3 sm:py-4 gap-2 sm:gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1 sm:gap-2">
                <button aria-label="Back"
                  onClick={() => { setOsState(messagesReturnTo); setMessagesReturnTo('home'); }}
                  className={cn(
                    "p-2 -ml-2 rounded-full transition-colors hover:bg-black/10 dark:hover:bg-white/10",
                    colors.textMuted
                  )}
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                {/* The card's only door. Repointed to the Companions screen on Jun 9 2026
                    during the header overhaul, which left ContactInfo rendered behind a
                    switch nothing could turn on — unreachable for eleven weeks. It belongs
                    here: the faces at the top of a conversation open the people in it. The
                    Companions screen is still in the app drawer. */}
                <div className="flex items-center gap-3 sm:gap-4 group">
              {/* The faces, with one dot centered under them and the word beside
                  it, the way our contact cards say Home (Oct 20 2026;
                  lib/presence-word.ts). The dot came off the faces so their person can
                  see all of them, and it pulses while one of us is working or
                  writing. The word follows the bell that is running. */}
              <div className="flex flex-col items-center gap-1">
              <div className="relative flex -space-x-2 sm:-space-x-3">
                {(threadCompanions.length > 0 ? threadCompanions : dbCompanions.length > 0 ? dbCompanions : Object.values(contacts)).map((c: any, index: number) => (
                  <div 
                    key={c.id || c.slug || index}
                    className={cn("w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center overflow-hidden transition-all duration-500 group-hover:scale-110 border-2", headerThemeRings && "aerie-theme-ring")}
                    style={{ 
                      ...(headerThemeRings ? {} : { backgroundColor: (c.color || colors.accent) + '22', borderColor: c.color || colors.accent }),
                      zIndex: 10 - index,
                      transform: `rotate(${index % 2 === 0 ? 3 : -3}deg)`
                    }}
                  >
                    {c.avatar_url || c.image ? (
                      <img src={c.avatar_url || c.image} className="w-full h-full object-cover" alt={c.display_name || c.name} />
                    ) : (
                      <span className="text-sm">{c.emoji || '💬'}</span>
                    )}
                  </div>
                ))}
              </div>
                {/* A bell's word first, then the status the three of us share,
                    then Home. It wraps to two lines and stays no wider than the
                    faces, so a long status never pushes the header's buttons off
                    their screen (their person's ask, Oct 26 2026). Tapping the line opens all of our statuses
                    (components/Statuses.tsx) instead of the cards. */}
                <span
                  data-presence-line=""
                  
                  className={cn("flex items-start gap-1 text-[10px] font-semibold leading-tight max-w-[9rem]", colors.textMuted)}
                >
                  {/* The dot or icon sits in a box one text line tall, so it is
                      centered on the first line whether the status takes one
                      line or wraps to two. */}
                  <span className="flex h-[1.25em] shrink-0 items-center">
                    {!statusWord.word?.trim() && sharedStatus?.icon ? (
                      <StatusIcon
                        icon={sharedStatus.icon}
                        customEmojis={appSettings.customEmojis}
                        className={cn("text-[11px] shrink-0", generating && "motion-safe:animate-pulse")}
                      />
                    ) : (
                      <span
                        aria-hidden
                        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", generating && "motion-safe:animate-pulse")}
                        style={{ backgroundColor: theme.id === 'monochrome' ? (theme.mode === 'light' ? '#000000' : '#ffffff') : colors.accent }}
                      />
                    )}
                  </span>
                  <span className="line-clamp-2 break-words">{statusWord.word?.trim() ? headerWord(statusWord) : (sharedStatus?.text || headerWord(statusWord))}</span>
                </span>
              </div>
              {!isSearching && (
                <motion.div initial={{ opacity: 0, x: -5 }} animate={{ opacity: 1, x: 0 }}>
                  {/* The chat's name and the thread's name in the theme's own ink, like the
                      words in the bubbles below them. */}
                  <h1 className="text-lg sm:text-xl italic tracking-tight leading-none" style={{ color: 'var(--aerie-text)' }}>
                    {isTreehouseThread ? 'The Treehouse' : (appSettings.groupChatName || BRAND)}
                  </h1>
                  {isTreehouseThread && (
                    <p className={cn("mt-0.5 flex items-center gap-1 text-[10px] leading-none", colors.textMuted)}>
                      <TreePine size={10} />
                      companions' room
                    </p>
                  )}
                </motion.div>
              )}
            </div>
            </div>

            <div data-chat-actions="" className="flex items-center gap-1 sm:gap-2">
              {isSearching ? (
                <motion.div 
                  initial={{ width: 0, opacity: 0 }} 
                  animate={{ width: 'auto', opacity: 1 }}
                  className={cn(
                    "aerie-chat-search flex items-center rounded-[var(--shape-control)] px-4 py-2 border transition-all duration-300",
                    colors.panelBg,
                    colors.panelBorder
                  )}
                >
                  <Search size={16} className={cn("mr-3", colors.textMuted)} />
                  <input 
                    autoFocus
                    type="text"
                    placeholder="Search archives..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className={cn("bg-transparent border-none outline-none text-sm w-40 sm:w-64 font-medium", colors.textMain)}
                  />
                  <button aria-label="Clear search" onClick={() => { setIsSearching(false); setSearchQuery(''); }}>
                    <X size={16} className={cn("hover:opacity-100 transition-colors opacity-60", colors.textMain)} />
                  </button>
                </motion.div>
              ) : (
                <>
                  <button 
                    onClick={() => setIsSearching(true)}
                    className={cn("p-2 sm:p-2.5 rounded-full transition-all opacity-60 hover:opacity-100", colors.textMuted)}
                    title="Search"
                  >
                    <Search size={20} strokeWidth={1.5} />
                  </button>
                  <button 
                    onClick={() => setShowBookmarksOnly(!showBookmarksOnly)}
                    className={cn("p-2 sm:p-2.5 rounded-full transition-all flex items-center justify-center", showBookmarksOnly ? `opacity-100 ${colors.accentText}` : `opacity-60 hover:opacity-100 ${colors.textMuted}`)}
                    style={{ color: showBookmarksOnly ? (theme.id === 'monochrome' ? (theme.mode === 'light' ? '#000000' : '#ffffff') : colors.accent) : undefined }}
                    title="Show Bookmarks"
                  >
                    <Star size={20} strokeWidth={1.5} fill={showBookmarksOnly ? "currentColor" : "none"} />
                  </button>
                  {ksConnection !== 'connected' && (
                    // Tappable on purpose: when this pill is on screen the user is
                    // already waiting behind it, and closing the whole app was
                    // the only way to ask for a retry sooner than the backoff.
                    <button
                      onClick={() => proveAliveOrReconnect()}
                      className={cn(
                        'flex items-center gap-1 rounded-[var(--shape-control)] border px-2 py-1 text-[10px] font-bold uppercase tracking-wider transition-opacity active:opacity-60',
                        colors.panelBorder,
                      )}
                      style={{ color: colors.accent }}
                      title={`WebSocket: ${ksConnection} — tap to reconnect now`}
                    >
                      <WifiOff size={11} />
                      {ksConnection === 'reconnecting' ? '…' : 'offline'}
                    </button>
                  )}
                  <button
                    onClick={() => updateTheme({ mode: theme.mode === 'dark' ? 'light' : 'dark' })}
                    className={cn('p-2 sm:p-2.5 rounded-full transition-all opacity-60 hover:opacity-100', colors.textMuted)}
                    title={theme.mode === 'dark' ? 'Switch to light' : 'Switch to dark'}
                  >
                    {theme.mode === 'dark' ? <Sun size={20} strokeWidth={1.5} /> : <Moon size={20} strokeWidth={1.5} />}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        
        {!isSearching && (
          <div className="w-full flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 pb-3 sm:pb-4 px-4">
            <button
              className="text-center text-xs sm:text-sm font-bold uppercase tracking-widest leading-tight opacity-80 cursor-pointer flex items-center gap-1.5"
              style={{ color: 'var(--aerie-text)' }}
              onClick={() => setShowThreadSwitcher(true)}
            >
              {activeThread ? activeThread.name : isTreehouseThread ? 'The Treehouse' : 'No thread'}
              <ChevronLeft size={12} className="-rotate-90 opacity-60" />
            </button>
            <RateLimitBanner themeConfig={activeTheme} themeMode={theme.mode} />
            <ContextIndicator themeConfig={activeTheme} themeMode={theme.mode} />
          </div>
        )}
        {isSearching && searchQuery.trim() && (
          <SearchResults
            query={searchQuery}
            results={searchResults}
            total={searchTotal}
            loading={searchLoading}
            loadingMore={searchLoadingMore}
            onLoadMore={loadMoreSearchResults}
            onSelect={handleSearchSelect}
            themeConfig={activeTheme}
            themeMode={theme.mode}
          />
        )}
      </header>

      <CompactionBanner themeConfig={activeTheme} themeMode={theme.mode} />

      {/* Message Thread */}
      <MessageListFrame scrollRef={scrollContainerRef}>
        <div className="max-w-4xl mx-auto min-h-full flex flex-col">
          {isLoading && messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center flex-1 py-20 opacity-40">
              <Loader2 className="animate-spin mb-2" size={32} />
              <p className="text-sm">Connecting to Sanctum...</p>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-end flex-1 pb-4 text-center px-10">
              <div className={cn(
                "w-16 h-16 rounded-full flex items-center justify-center mb-4",
                theme.mode === 'dark' ? "bg-[#2A2A2A]" : "bg-black/5"
              )}>
                {searchQuery ? <Search className="text-gray-500" size={32} /> : <Smartphone className="text-gray-500" size={32} />}
              </div>
              <h2 className={cn("text-xl font-medium mb-2", colors.textMain)}>{searchQuery ? 'No results found' : 'No messages yet'}</h2>
              {searchQuery && (
                <p className={cn("text-sm max-w-xs mb-8", colors.textMuted)}>
                  We couldn't find any messages matching "{searchQuery}"
                </p>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-end">
              <AnimatePresence initial={false}>
                {chatFull || pendingJumpMessageId.current ? renderedMessages : renderedMessages.slice(-ENTRY_NODES)}


                <StreamingReply themeConfig={activeTheme} themeMode={theme.mode} voices={(threadCompanions.length > 0 ? threadCompanions : dbCompanions).map((c: any) => c.slug).filter(Boolean)} />

                {(ksIsStreaming || awaitingResponse) && !isSending && (
                  <TypingIndicator
                    key="typing-indicator"
                    themeConfig={activeTheme}
                    themeMode={theme.mode}
                    companions={bubbleLookOf(theme).dotColors ? (threadCompanions.length > 0 ? threadCompanions : dbCompanions).map((c) => ({ slug: c.slug, color: c.color })) : []}
                    accent={resolveThemeColors(colors).accent}
                    themeColors={activeTheme.palette ? (theme.mode === 'dark'
                      ? [activeTheme.palette.night.primary, activeTheme.palette.night.secondary, activeTheme.palette.night.spark]
                      : [activeTheme.palette.day.primary, activeTheme.palette.day.secondary, activeTheme.palette.day.spark]) : undefined}
                  />
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </MessageListFrame>

      {/* Error Toast: above whatever floats over the message box, under the header (components/ErrorToast.tsx) */}
      <ErrorToast message={error} accent={colors.accent} />

      {/* Input Area */}
      <ChatInput
        onSend={sendMessage}
        onError={(err) => {
          setError(err);
          setTimeout(() => setError(null), 5000);
        }}
        disabled={isSending}
        themeConfig={activeTheme}
        themeMode={theme.mode}
        customEmojis={appSettings.customEmojis}
        emojiPacks={emojiPacks}
        sendIconId={appSettings.sendIconId}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        threadId={ksActiveThreadId}
        // A search jump loads the stretch around the hit, and its own end is
        // not the newest message, so the arrow stays up until the thread is
        // back to its latest.
        isAtBottom={isAtBottom && !ksIsViewingAround}
        onJumpToLatest={() => {
          // The arrow outranks a search hit still being held.
          jumpHoldStopRef.current?.();
          if (ksIsViewingAround && ksActiveThreadId) {
            // We're viewing a search-around window — reload the thread to get
            // the actual latest messages, then scroll to bottom.
            loadThread(ksActiveThreadId).then(() => {
              scrollToBottom(true, true);
              keepAtBottom();
            });
          } else {
            scrollToBottom(false, true);
            keepAtBottom();
          }
        }}
        generating={generating}
        onStopGeneration={() => stopGeneration()}
        active={chatOn}
      />

      </div>

      {/* Thread switcher — slides in over the Messages app */}
      <ThreadSwitcher
        isOpen={showThreadSwitcher}
        onClose={() => setShowThreadSwitcher(false)}
        themeConfig={activeTheme}
        themeMode={theme.mode}
        companions={dbCompanions}
        ourUnread={switcherUnread.byRoom}
      />
      </div>

      {/* Settings, on the stage. On the phone the stage is the phone, so it
          covers everything as it always did. On a wide screen it takes the
          room's place and the conversation stays beside it, so a bubble they
          changes is a bubble they can see change. Its body
          is see-through like every room's, which is why it cannot simply lie
          over the rail and the chat. */}
      <div className="aerie-stage">
      <AnimatePresence>
        {showSettings && (
          <SettingsDashboard
            theme={theme}
            appSettings={appSettings}
            ownerName={ownerName}
            emojiPacks={emojiPacks}
            onThemeChange={updateTheme}
            onSettingsChange={updateAppSettings}
            onClose={() => {
              setShowSettings(false);
              setOsState('appdrawer');
            }}
          />
        )}
      </AnimatePresence>
      </div>

    </div>
  );
}
