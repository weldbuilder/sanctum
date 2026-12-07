// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: dictation, no GIF or PDF.
import { createPortal } from 'react-dom';
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Sticker, Camera, ImagePlus, Square, X, FileText, Smile, Loader2, ChevronDown, RotateCw } from 'lucide-react';
import { getSendIcon } from '../lib/sendIcons';
import { EmojiPicker } from './EmojiPicker';
import { StickerPicker } from './StickerPicker';
import { CommandPalette } from './CommandPalette';
import { ShortcodePalette, type ShortcodeMatch } from './ShortcodePalette';
import { ModelPalette, type ModelOption } from './ModelPalette';
import { DictationMic } from './DictationMic';
import { ReadAloudBar } from './ReadAloudBar';
import { loadStickers, getStickerPacks, subscribeStickers } from '../aerie/stickers';
import { matchShortcodeToken, applyShortcode } from '../lib/shortcodes';
import { matchModelArgToken, applyModelArg } from '../lib/model-arg';
import { AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import { useBackHandler } from '../lib/use-back-handler';
import { ThemeConfig } from '../lib/theme';
import { ThemeMode, CustomEmoji, EmojiPack, Message } from '../types';
import {
  apiFetch,
  sendCommand,
  stopGeneration,
  useCommandRegistry,
  type CommandRegistryEntry,
  useAerie,
  sendWatch,
  retryFailedSend,
  dismissFailedSend,
} from '../aerie';
import { useFailedSends, failedSendPreview } from '../lib/send-receipts';
import { onDraftChange, readDraft, writeDraft } from '../lib/thread-drafts';

const MAX_IMAGES = 8;
const MAX_DOCS = 8;

// A picked image: uploaded to /api/files the moment it is selected, the same
// way Resonant does it. previewUrl is a blob: URL for the thumbnail.
interface ImageAttachment {
  id: string;
  previewUrl: string;
  status: 'uploading' | 'ready' | 'error';
  meta?: unknown;
}

// A picked document — the file's text (PDFs extracted via pdf.js) is held in
// memory and embedded into the message at send-time as [FILE:name]:<content>,
// the same shape MessageBubble's parser strips out of the visible bubble.
interface DocumentAttachment {
  id: string;
  name: string;
  data: string;
}

function newId(): string {
  // Not crypto.randomUUID() — that needs a secure context, and the phone is
  // served over plain HTTP on the LAN.
  return `img-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Resize/compress a picked image to a JPEG blob for upload. Animated GIFs are
// returned untouched so the canvas does not flatten the animation.
async function processImage(file: File): Promise<Blob> {
  if (file.type === 'image/gif' || file.name.toLowerCase().endsWith('.gif')) {
    return file;
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
  if (!/^data:image\//i.test(dataUrl)) throw new Error('That file is not an image');
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not load the image'));
    el.src = dataUrl;
  });
  const max = 1280;
  let width = img.width;
  let height = img.height;
  if (width > max || height > max) {
    if (width >= height) {
      height = Math.round((height * max) / width);
      width = max;
    } else {
      width = Math.round((width * max) / height);
      height = max;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.82),
  );
  if (!blob) throw new Error('Could not compress the image');
  return blob;
}

// The send icon sits on the accent fill, so it takes the one ink the house
// uses on the accent everywhere (onAccentInk in lib/theme.ts), instead of its
// own copy of the same rule.
function getSendIconColor(_mode: 'light' | 'dark') {
  return 'text-[var(--aerie-on-accent)]';
}

interface ChatInputProps {
  onSend: (content: string | any, type: 'text') => void;
  onError?: (error: string) => void;
  disabled?: boolean;
  themeConfig: ThemeConfig;
  themeMode: ThemeMode;
  customEmojis?: CustomEmoji[];
  emojiPacks?: EmojiPack[];
  replyTo?: Message | null;
  onCancelReply?: () => void;
  threadId?: string | null;
  // Optional override for the send-button icon; defaults to a paper plane.
  sendIconId?: string;
  isAtBottom?: boolean;
  onJumpToLatest?: () => void;
  generating?: boolean;
  onStopGeneration?: () => void;
  /** Messages is the screen in front. When it stops being, a recording is cancelled and the mic is let go. */
  active?: boolean;
}


export function ChatInput({ onSend, onError, disabled, themeConfig, themeMode, customEmojis, emojiPacks, replyTo, onCancelReply, threadId, sendIconId, isAtBottom = true, onJumpToLatest, generating = false, onStopGeneration, active = true }: ChatInputProps) {
  // Resolve once per render; falls back to the paper plane.
  const SendIcon = getSendIcon(sendIconId);
  const [content, setContent] = useState('');
  // Track the threadId we last loaded a draft for so the load-on-switch
  // effect doesn't fight the user's typing on the same thread.
  const loadedThreadRef = useRef<string | null>(null);

  // Load any saved draft when the active thread changes; persist the draft
  // back to localStorage whenever the composer text changes.
  useEffect(() => {
    if (!threadId) return;
    if (loadedThreadRef.current === threadId) return;
    loadedThreadRef.current = threadId;
    try {
      setContent(readDraft(threadId));
    } catch {
      setContent('');
    }
  }, [threadId]);

  useEffect(() => {
    if (!threadId) return;
    if (loadedThreadRef.current !== threadId) return;
    if (content === readDraft(threadId)) return;
    writeDraft(threadId, content, 'chat');
  }, [content, threadId]);

  // The companions widget on the home screen writes the same draft (lib/thread-
  // drafts.ts), and this box stays mounted behind it, so take its words.
  useEffect(() => onDraftChange((change) => {
    if (change.from === 'chat' || change.threadId !== threadId) return;
    setContent(change.text);
  }), [threadId]);

  // Images and documents are multi-attach sets. Documents stay client-side
  // until send because their text rides inline in the message body.
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [documents, setDocuments] = useState<DocumentAttachment[]>([]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  // Back closes a picker or the image preview before it closes the chat.
  useBackHandler(showEmojiPicker, () => setShowEmojiPicker(false));
  useBackHandler(showStickerPicker, () => setShowStickerPicker(false));
  useBackHandler(previewImage !== null, () => setPreviewImage(null));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeThreadId = useAerie((s) => s.activeThreadId);
  const failedSends = useFailedSends(sendWatch).filter((f) => f.threadId === activeThreadId);

  const colors = themeConfig[themeMode];

  // Slash-command palette — open while content is "/name-token" with no
  // whitespace yet. Once the user types a space, they're in args territory
  // and the palette closes (they can still send via the Send button, which
  // dispatches via sendCommand below if the name matches a registered entry).
  const commandRegistry = useCommandRegistry();
  const paletteOpen = !!content.match(/^\/[a-zA-Z0-9_-]*$/) && commandRegistry.length > 0;
  const paletteFilter = paletteOpen ? content.slice(1) : '';
  const filteredCommands = useMemo<CommandRegistryEntry[]>(() => {
    if (!paletteOpen) return [];
    const q = paletteFilter.toLowerCase();
    return commandRegistry.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q),
    );
  }, [commandRegistry, paletteOpen, paletteFilter]);
  const [paletteIndex, setPaletteIndex] = useState(0);
  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteFilter, paletteOpen]);

  // ---- Shortcode palette -------------------------------------------------
  // The command palette's sibling, pointed at `:` instead of `/`. It can open
  // mid-message, so the token is matched at the CARET rather than at the start
  // of the box.
  //
  // One colon searches emoji, two searches stickers, and they do NOT share a
  // list. That looks like something to smooth over, but the syntaxes differ
  // for a reason: the two namespaces are separate ON PURPOSE, so a sticker
  // and an emoji can carry the same name. Merging the search would be undoing
  // a deliberate distinction.
  const [stickerTick, setStickerTick] = useState(0);
  useEffect(() => {
    // Warm the shared cache; the picker uses the same one. And SUBSCRIBE, because
    // warming it once is what left this tray showing yesterday's list: the sheet
    // refreshes the shared cache when it opens and nothing here ever heard about
    // it, so a newly uploaded sticker was findable in the sheet and invisible to
    // `::` until the whole app was reloaded.
    const unsubscribe = subscribeStickers(() => setStickerTick((n) => n + 1));
    void loadStickers().then(() => setStickerTick((n) => n + 1));
    return unsubscribe;
  }, []);

  const [caret, setCaret] = useState(0);

  // ---- Model-argument tray ----------------------------------------------
  // The third sibling. The command palette hands over the moment a space is
  // typed; this picks the argument up. Computed BEFORE the shortcode token
  // because it suppresses it: an Ollama id looks like `llama3.1:8b`, so a
  // model id can contain a colon and would otherwise be read as a shortcode
  // being typed.
  const modelArgToken = useMemo(() => matchModelArgToken(content, caret), [content, caret]);
  const modelArgOpen = !!modelArgToken;

  // The `:`-token immediately before the caret, if the caret is inside one.
  // Requires at least one character after the colons, so a bare ":" — which
  // is most of the smileys anyone types — opens nothing.
  const shortcodeToken = useMemo(
    () => (modelArgOpen ? null : matchShortcodeToken(content, caret)),
    [content, caret, modelArgOpen],
  );

  // Opening the `::` tray is a refresh, the same way opening the sticker sheet is.
  // Subscribing alone only helps if something ELSE went and looked; if the user uploads
  // a sticker in Packs and comes straight back to the composer, nothing has. Fires
  // on the transition into a sticker token rather than on every keystroke.
  const stickerTrayOpen = shortcodeToken?.colons === '::';
  useEffect(() => {
    if (stickerTrayOpen) void loadStickers(true);
  }, [stickerTrayOpen]);

  const shortcodeMatches = useMemo<ShortcodeMatch[]>(() => {
    if (!shortcodeToken) return [];
    void stickerTick; // recompute once the sticker cache lands
    const q = shortcodeToken.query.toLowerCase();
    const out: ShortcodeMatch[] = [];

    if (shortcodeToken.colons === ':') {
      for (const e of customEmojis || []) {
        if (e.shortcode.toLowerCase().includes(q)) {
          out.push({ code: `:${e.shortcode}:`, label: e.shortcode, kind: 'emoji', url: e.url });
        }
      }
    } else {
      for (const pack of getStickerPacks()) {
        for (const st of pack.stickers || []) {
          const ref = `${pack.name}_${st.name}`;
          // Match the sticker's own name as well as the qualified ref, so
          // "::bearonesie" finds it without knowing whose pack it is in.
          if (ref.toLowerCase().includes(q) || st.name.toLowerCase().includes(q)) {
            out.push({ code: `::${ref}::`, label: ref, kind: 'sticker', url: st.url });
          }
        }
      }
    }
    // Whole-word hits first, then alphabetical, then capped — a two-letter
    // query can otherwise match most of a pack.
    return out
      .sort((a, b) => {
        const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.label.localeCompare(b.label);
      })
      .slice(0, 30);
  }, [shortcodeToken, customEmojis, stickerTick]);

  const shortcodeOpen = shortcodeMatches.length > 0;
  const [shortcodeIndex, setShortcodeIndex] = useState(0);
  useEffect(() => {
    setShortcodeIndex(0);
  }, [shortcodeToken?.query, shortcodeToken?.colons]);

  const handleShortcodeSelect = (m: ShortcodeMatch) => {
    if (!shortcodeToken) return;
    const { content: next, caret: pos } = applyShortcode(content, shortcodeToken, caret, m.code);
    setContent(next);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  // The model list, fetched the first time the tray opens rather than on
  // mount — every composer would otherwise pay for a list almost nobody asks
  // for.
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  useEffect(() => {
    if (!modelArgOpen || models || modelsLoading) return;
    setModelsLoading(true);
    void (async () => {
      try {
        const res = await apiFetch('/api/models');
        const list = await res.json();
        // Sanctum answers {models: [{id, label, tier}], current}; the palette wants id, name, provider.
        const rows: Array<{ id?: unknown; label?: unknown; tier?: unknown }> = Array.isArray(list?.models) ? list.models : [];
        setModels(rows
          .filter((m) => typeof m.id === 'string')
          .map((m) => ({ id: m.id as string, name: typeof m.label === 'string' ? m.label : (m.id as string), provider: typeof m.tier === 'string' ? m.tier : '' })));
      } catch {
        setModels([]);
      } finally {
        setModelsLoading(false);
      }
    })();
  }, [modelArgOpen, models, modelsLoading]);

  const modelMatches = useMemo<ModelOption[]>(() => {
    if (!modelArgToken || !models) return [];
    const q = modelArgToken.query.toLowerCase();
    // Deliberately NOT re-sorted by best match: the API returns them already
    // grouped by provider and the palette groups adjacent runs, so sorting
    // would interleave providers and repeat every heading. The user is typing a
    // prefix anyway, which does the narrowing on its own.
    return models
      .filter((m) => !q || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q))
      .slice(0, 60);
  }, [modelArgToken, models]);

  const [modelIndex, setModelIndex] = useState(0);
  useEffect(() => {
    setModelIndex(0);
  }, [modelArgToken?.query]);

  const handleModelSelect = (m: ModelOption) => {
    if (!modelArgToken) return;
    const { content: next, caret: pos } = applyModelArg(content, modelArgToken, caret, m.id);
    setContent(next);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  const findCommand = (name: string): CommandRegistryEntry | undefined =>
    commandRegistry.find((c) => c.name.toLowerCase() === name.toLowerCase());

  const handleCommandSelect = (cmd: CommandRegistryEntry) => {
    if (cmd.clientOnly) {
      if (cmd.name === 'stop') {
        stopGeneration();
        setContent('');
        return;
      }
      if (cmd.name === 'help') {
        setContent('/');
        textareaRef.current?.focus();
        return;
      }
    }
    if (cmd.args) {
      // Pre-fill the textarea with `/name ` so the user can type arguments.
      setContent(`/${cmd.name} `);
      textareaRef.current?.focus();
      return;
    }
    sendCommand(cmd.name);
    setContent('');
  };

  const handleSend = async () => {
    let finalContent: string | any = (content || '').trim();
    const type = 'text' as const;

    // Slash-command shortcut: if the message is `/name [args...]` and `name`
    // matches a registered command, dispatch via the command frame instead
    // of sending plain text. Falls through if the name isn't recognized so
    // the user can still post a literal "/word" message.
    if (
      finalContent.startsWith('/') &&
      !finalContent.includes('\n') &&
      images.length === 0 &&
      documents.length === 0
    ) {
      const rest = finalContent.slice(1);
      const spaceIdx = rest.indexOf(' ');
      const name = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
      const args = spaceIdx === -1 ? undefined : rest.slice(spaceIdx + 1).trim() || undefined;
      const cmd = findCommand(name);
      if (cmd) {
        if (cmd.clientOnly && cmd.name === 'stop') {
          stopGeneration();
        } else if (cmd.clientOnly && cmd.name === 'help') {
          setContent('/');
          textareaRef.current?.focus();
          return;
        } else {
          sendCommand(cmd.name, args);
        }
        setContent('');
        return;
      }
    }

    // Custom-emoji shortcodes (:name:) stay in the text. The recipient
    // MessageBubble substitutes them for the inline image visually, and the
    // backend's emojiRefsToImageBlocks resolves them to image content blocks
    // for AI vision (see services/visual-blocks.ts). No client-side upload
    // needed — inlining the base64 URL would blow the 10KB text limit, and
    // uploading via /api/files turns each one into a separate image bubble.

    // Documents: each picked file's text is appended to the message body as
    // [FILE:name]:<content>. MessageBubble strips these blocks out of the
    // visible bubble (just shows a file card) but the agent sees them in
    // the prompt — same shape as the old phone worker.
    if (documents.length > 0) {
      const docBlocks = documents.map((d) => `[FILE:${d.name}]:\n${d.data}`).join('\n\n');
      finalContent = finalContent ? `${finalContent}\n\n${docBlocks}` : docBlocks;
    }

    // Images: already uploaded to /api/files — send their references so the
    // backend turns them into content blocks. Up to MAX_IMAGES of them.
    if (images.length > 0) {
      if (disabled) return;
      if (images.some((i) => i.status === 'uploading')) {
        onError?.('Images are still uploading — give it a second.');
        return;
      }
      const ready = images.filter((i) => i.status === 'ready' && i.meta).map((i) => i.meta);
      if (ready.length === 0) {
        onError?.('No images uploaded successfully — try re-adding them.');
        return;
      }
      onSend({ text: finalContent, attachments: ready }, 'text');
      images.forEach((i) => URL.revokeObjectURL(i.previewUrl));
      setImages([]);
      setDocuments([]);
      setContent('');
      return;
    }

    if (finalContent && !disabled) {
      onSend(finalContent, type);
      setContent('');
      setDocuments([]);
    }
  };

  // EmojiPicker now sends the literal text to insert — Unicode glyph for
  // the Standard tab, `:shortcode:` for the Custom tab — so we just append
  // it without wrapping.
  const handleSelectEmoji = (text: string) => {
    setContent(prev => prev + text);
    setShowEmojiPicker(false);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 0);
  };

  const handleCameraClick = () => {
    cameraInputRef.current?.click();
  };

  const handleUploadClick = () => {
    uploadInputRef.current?.click();
  };

  const readDocument = async (file: File): Promise<string> => {
    return file.text();
  };

  const handleFileTextChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const room = MAX_DOCS - documents.length;
    if (room <= 0) {
      onError?.(`You can attach up to ${MAX_DOCS} documents.`);
      return;
    }
    if (files.length > room) {
      onError?.(`Only ${room} more document${room === 1 ? '' : 's'} can be added.`);
    }

    for (const file of files.slice(0, room)) {
      try {
        const text = await readDocument(file);
        setDocuments((prev) => [...prev, { id: newId(), name: file.name, data: text }]);
      } catch (err) {
        console.error('[Aerie] Failed to read file:', err);
        onError?.(`Failed to read ${file.name}: ${err instanceof Error ? err.message : 'Unknown error'}`);
      }
    }
  };

  const removeDocument = (id: string) => {
    setDocuments((prev) => prev.filter((d) => d.id !== id));
  };

  // Upload one already-processed image blob to /api/files.
  const uploadImage = async (id: string, blob: Blob) => {
    try {
      const ext = blob.type === 'image/gif' ? 'gif' : 'jpg';
      const form = new FormData();
      form.append('file', new File([blob], `image.${ext}`, { type: blob.type || 'image/jpeg' }));
      const res = await apiFetch('/api/files', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      const meta = await res.json();
      setImages((prev) => prev.map((it) => (it.id === id ? { ...it, status: 'ready', meta } : it)));
    } catch (err) {
      setImages((prev) => prev.map((it) => (it.id === id ? { ...it, status: 'error' } : it)));
      onError?.(err instanceof Error ? err.message : 'Image upload failed.');
    }
  };

  // Process + upload a batch of File objects. Shared by the file-picker,
  // drag-and-drop, and clipboard-paste entry points.
  const addImageFiles = async (incoming: File[]) => {
    const onlyImages = incoming.filter((f) => f.type.startsWith('image/'));
    if (onlyImages.length === 0) return;

    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      onError?.(`You can attach up to ${MAX_IMAGES} images.`);
      return;
    }
    if (onlyImages.length > room) {
      onError?.(`Only ${room} more image${room === 1 ? '' : 's'} can be added.`);
    }

    for (const file of onlyImages.slice(0, room)) {
      let blob: Blob;
      try {
        blob = await processImage(file);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'Could not process that image.');
        continue;
      }
      const id = newId();
      const previewUrl = URL.createObjectURL(blob);
      setImages((prev) => [...prev, { id, previewUrl, status: 'uploading' }]);
      void uploadImage(id, blob);
    }
  };

  // Picked one or more images — process + upload each immediately.
  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    await addImageFiles(files);
  };

  // Drag-and-drop + clipboard paste — both hand a FileList off to the same
  // pipeline as the file picker.
  const [isDragOver, setIsDragOver] = useState(false);
  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsDragOver(false);
  };
  const handleDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    await addImageFiles(files);
  };
  const handlePaste = async (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length === 0) return;
    e.preventDefault();
    await addImageFiles(files);
  };

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Checked before both of the others: while `/model <id>` is being typed
    // the box belongs to this tray, and the shortcode matcher is already
    // suppressed for the same reason.
    if (modelArgOpen && modelMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setModelIndex((i) => (i + 1) % modelMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setModelIndex((i) => (i - 1 + modelMatches.length) % modelMatches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const m = modelMatches[modelIndex];
        if (m) handleModelSelect(m);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        // Same as the shortcode tray: close it without eating what the user typed.
        // Clearing the box is right for a bare command and wrong here, where
        // the user may have a half-typed id they still want.
        setCaret(-1);
        return;
      }
    }
    // Same contract as the command palette, and checked first because a
    // shortcode can be typed inside a message that also starts with a slash.
    if (shortcodeOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setShortcodeIndex((i) => (i + 1) % shortcodeMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setShortcodeIndex((i) => (i - 1 + shortcodeMatches.length) % shortcodeMatches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const m = shortcodeMatches[shortcodeIndex];
        if (m) handleShortcodeSelect(m);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        // Close the tray without eating what the user typed — Escape on the
        // command palette clears the box, which is right for a command and
        // wrong for a word in the middle of a sentence.
        setCaret(-1);
        return;
      }
    }
    // Palette navigation owns these keys while it's open.
    if (paletteOpen && filteredCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPaletteIndex((i) => (i + 1) % filteredCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPaletteIndex((i) => (i - 1 + filteredCommands.length) % filteredCommands.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const cmd = filteredCommands[paletteIndex];
        if (cmd) handleCommandSelect(cmd);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setContent('');
        return;
      }
    }
    // Otherwise Enter defaults to a new line.
  };

  const fitComposer = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    // Floor at 48 to match the send button's h-12; inline style.height
    // otherwise wins over the min-h-[48px] CSS class and lets the pill
    // collapse to ~36-40px for a single-line empty textarea, which
    // leaves the bottom of the pill sitting above the button's bottom.
    ta.style.height = `${Math.max(48, Math.min(ta.scrollHeight, 120))}px`;
  }, []);

  useEffect(() => { fitComposer(); }, [content, fitComposer]);

  // The box was measured once, when it first drew, and on the laptop it can
  // first draw narrower than it ends up (the conversation side settling, the
  // house font arriving), so the placeholder wrapped onto several lines and the
  // box stayed tall until the first keystroke measured it again. Measure again
  // whenever its width changes or the fonts finish loading.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let lastWidth = ta.clientWidth;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (ta.clientWidth === lastWidth) return;
      lastWidth = ta.clientWidth;
      fitComposer();
    });
    ro?.observe(ta);
    let live = true;
    document.fonts?.ready.then(() => { if (live) fitComposer(); }).catch(() => {});
    return () => { live = false; ro?.disconnect(); };
  }, [fitComposer]);

  const canSend = (!!content.trim() || images.length > 0 || documents.length > 0) && !disabled;

  return (
    <div
      className={cn(
        "aerie-composer-wrap px-4 py-2 sm:px-6 sm:py-3 border-t relative z-10 transition-all duration-500",
        // The frame: white in Daylight, black in Midnight, matching the
        // header and the strip Android draws under it;
        // the theme's color lives in the page behind the messages.
        themeMode === 'light' ? 'bg-white' : 'bg-black',
        colors.panelBorder
      )}
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px), var(--sab, 0px))' }}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && (
        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed text-xs font-semibold uppercase tracking-wider"
          style={{
            borderColor: colors.accent,
            color: colors.accent,
            background: 'rgba(0,0,0,0.05)',
          }}
        >
          Drop image to attach
        </div>
      )}
      {/* Float against the whole composer, including the icon toolbar. The
          outer wrap grows upward with drafts, replies, and attachments, so
          these controls always ride its live top edge without covering tools. */}
      {!isAtBottom && onJumpToLatest && (
        <button
          type="button"
          data-float-above=""
          onClick={onJumpToLatest}
          className={cn(
            'absolute bottom-full right-4 mb-2 z-40 flex h-9 w-9 items-center justify-center rounded-full border shadow-md',
            colors.panelBg, colors.panelBorder, colors.textMain,
          )}
          aria-label="Jump to latest message"
        >
          <ChevronDown size={18} />
        </button>
      )}
      {generating && onStopGeneration && (
        <button
          type="button"
          data-float-above=""
          onClick={onStopGeneration}
          className={cn(
            'absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 flex items-center gap-1.5 whitespace-nowrap rounded-[var(--shape-control)] border px-4 py-2 text-xs font-semibold backdrop-blur-md shadow-lg',
            colors.panelBg, colors.panelBorder, colors.textMain,
          )}
        >
          <Square size={11} fill="currentColor" />
          Stop generating
        </button>
      )}
      {/* A message the house never sent back (lib/send-receipts.ts): it did
          not land, so it is offered again exactly as it was. */}
      {failedSends.map((f) => (
        <div
          key={f.nonce}
          role="alert"
          className={cn(
            'mb-2 flex items-center gap-2 rounded-[var(--shape-control)] border px-3 py-2 text-xs',
            colors.panelBg, colors.textMain,
          )}
          style={{ borderColor: colors.accent }}
        >
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold" style={{ color: colors.accent }}>Didn't send</span>
            <span className={cn('ml-1.5', colors.textMuted)}>{failedSendPreview(f)}</span>
          </span>
          <button
            type="button"
            onClick={() => retryFailedSend(f.nonce)}
            className="aerie-on-accent flex shrink-0 items-center gap-1 rounded-[var(--shape-chip)] px-2.5 py-1 font-semibold"
            style={{ background: colors.accent }}
          >
            <RotateCw size={12} /> Try again
          </button>
          <button
            type="button"
            onClick={() => dismissFailedSend(f.nonce)}
            className={cn('shrink-0 p-1', colors.textMuted)}
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <AnimatePresence>
        {showEmojiPicker && (
          <EmojiPicker
            onSelect={handleSelectEmoji}
            onClose={() => setShowEmojiPicker(false)}
            themeConfig={themeConfig}
            themeMode={themeMode}
            customEmojis={customEmojis}
            emojiPacks={emojiPacks}
          />
        )}
        {showStickerPicker && (
          <StickerPicker
            onSelect={(insertText) => {
              setContent((prev) => prev + insertText);
              setShowStickerPicker(false);
              textareaRef.current?.focus();
            }}
            onClose={() => setShowStickerPicker(false)}
            themeConfig={themeConfig}
            themeMode={themeMode}
          />
        )}
      </AnimatePresence>

      <input
        type="file"
        id="camera-input"
        name="camera-input"
        accept="image/*"
        capture="environment"
        ref={cameraInputRef}
        onChange={handleImageSelect}
        className="hidden"
      />

      <input
        type="file"
        id="upload-input"
        name="upload-input"
        accept="image/*"
        multiple
        ref={uploadInputRef}
        onChange={handleImageSelect}
        className="hidden"
      />

      <input
        type="file"
        id="file-text-input"
        name="file-text-input"
        accept=".txt,.md,.csv,.json,.log"
        multiple
        ref={fileInputRef}
        onChange={handleFileTextChange}
        className="hidden"
      />

      <div className="flex flex-col gap-1 max-w-4xl mx-auto">
        {modelArgOpen && (
          <ModelPalette
            matches={modelMatches}
            query={modelArgToken?.query || ''}
            selectedIndex={modelIndex}
            onSelect={handleModelSelect}
            onHoverIndex={setModelIndex}
            themeConfig={themeConfig}
            themeMode={themeMode}
            loading={modelsLoading}
          />
        )}
        {shortcodeOpen && (
          <ShortcodePalette
            matches={shortcodeMatches}
            query={shortcodeToken?.query || ''}
            prefix={shortcodeToken?.colons || ':'}
            selectedIndex={shortcodeIndex}
            onSelect={handleShortcodeSelect}
            onHoverIndex={setShortcodeIndex}
            themeConfig={themeConfig}
            themeMode={themeMode}
          />
        )}
        {paletteOpen && (
          <CommandPalette
            registry={commandRegistry}
            filter={paletteFilter}
            selectedIndex={paletteIndex}
            onSelect={handleCommandSelect}
            onHoverIndex={setPaletteIndex}
            themeConfig={themeConfig}
            themeMode={themeMode}
          />
        )}
        <ReadAloudBar colors={colors} />
        {replyTo && (
          <div
            className={cn(
              "flex items-center gap-2 mb-1 px-3 py-1.5 rounded-lg border-l-2",
              colors.panelBg,
            )}
            style={{ borderLeftColor: colors.accent }}
          >
            <div className="flex-1 min-w-0">
              <div className={cn("text-[10px] uppercase tracking-wider opacity-70", colors.textMuted)}>
                Replying to {replyTo.direction === 'inbound' ? 'yourself' : 'companion'}
              </div>
              <div className={cn("text-xs truncate opacity-80", colors.textMain)}>
                {(replyTo.content || '').slice(0, 100)}
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              className="opacity-60 hover:opacity-100 p-1"
              aria-label="Cancel reply"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="aerie-toolbar flex items-center gap-1 px-1">
          <button
            onClick={() => {
              setShowEmojiPicker(!showEmojiPicker);
            }}
            disabled={disabled}
            className={cn("flex-shrink-0 p-2 rounded-[var(--shape-control)] transition-all duration-300 disabled:opacity-50", colors.textMuted, "hover:bg-white/5")}
            style={{ color: showEmojiPicker ? colors.accent : undefined }}
            onMouseEnter={(e) => e.currentTarget.style.color = colors.accent}
            onMouseLeave={(e) => e.currentTarget.style.color = showEmojiPicker ? colors.accent : ''}
            title="Custom Emotes"
          >
            <Smile size={18} strokeWidth={1.5} />
          </button>

          {stickerTick >= 0 && getStickerPacks().length > 0 && (
          <button
            onClick={() => {
              setShowStickerPicker(!showStickerPicker);
              setShowEmojiPicker(false);
            }}
            disabled={disabled}
            className={cn("flex-shrink-0 p-2 rounded-full transition-all duration-300 disabled:opacity-50", colors.textMuted, "hover:bg-white/5")}
            style={{ color: showStickerPicker ? colors.accent : undefined }}
            onMouseEnter={(e) => e.currentTarget.style.color = colors.accent}
            onMouseLeave={(e) => e.currentTarget.style.color = showStickerPicker ? colors.accent : ''}
            title="Stickers"
          >
            <Sticker size={18} strokeWidth={1.5} />
          </button>
          )}

          <button
            onClick={handleUploadClick}
            disabled={disabled}
            className={cn("flex-shrink-0 p-2 rounded-full transition-all duration-300 disabled:opacity-50", colors.textMuted, "hover:bg-white/5")}
            onMouseEnter={(e) => e.currentTarget.style.color = colors.accent}
            onMouseLeave={(e) => e.currentTarget.style.color = ''}
            title="Upload images"
          >
            <ImagePlus size={18} strokeWidth={1.5} />
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            className={cn("flex-shrink-0 p-2 rounded-full transition-all duration-300 disabled:opacity-50", colors.textMuted, "hover:bg-white/5")}
            onMouseEnter={(e) => e.currentTarget.style.color = colors.accent}
            onMouseLeave={(e) => e.currentTarget.style.color = ''}
            title="Upload documents"
          >
            <FileText size={18} strokeWidth={1.5} />
          </button>

          <button
            onClick={handleCameraClick}
            disabled={disabled}
            className={cn("flex-shrink-0 p-2 rounded-full transition-all duration-300 disabled:opacity-50", colors.textMuted, "hover:bg-white/5")}
            onMouseEnter={(e) => e.currentTarget.style.color = colors.accent}
            onMouseLeave={(e) => e.currentTarget.style.color = ''}
            title="Take a photo"
          >
            <Camera size={18} strokeWidth={1.5} />
          </button>

          <DictationMic
            active={active}
            disabled={disabled}
            generating={generating}
            colors={colors}
            onWords={(words) => {
              setContent((prev) => (prev ? `${prev} ${words}` : words));
              setTimeout(() => textareaRef.current?.focus(), 0);
            }}
          />
        </div>

        {(images.length > 0 || documents.length > 0) && (
          <div className="flex flex-wrap gap-2 px-1 pb-1">
            {images.map((img) => (
              <div key={img.id} className="relative">
                <button
                  onClick={() => setPreviewImage(img.previewUrl)}
                  className="block"
                  aria-label="Preview image"
                >
                  <img
                    src={img.previewUrl}
                    alt="Attachment"
                    className={cn("h-16 w-16 rounded-lg object-cover border cursor-pointer hover:opacity-90 transition-opacity", colors.panelBorder)}
                  />
                </button>
                {img.status === 'uploading' && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/50 pointer-events-none">
                    <Loader2 size={16} className="animate-spin text-white" />
                  </div>
                )}
                {img.status === 'error' && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/60 text-[9px] font-bold tracking-wide pointer-events-none" style={{ color: '#fca5a5' }}>
                    FAILED
                  </div>
                )}
                <button
                  onClick={() => removeImage(img.id)}
                  className="absolute -top-1.5 -right-1.5 p-0.5 rounded-full transition-colors opacity-90 hover:opacity-100"
                  style={{ background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }}
                  aria-label="Remove image"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {documents.map((doc) => (
              <div key={doc.id} className="relative">
                <div className={cn("flex items-center gap-2 h-16 px-3 rounded-lg border", colors.panelBorder, colors.panelBg)}>
                  <FileText size={16} style={{ color: colors.accent }} />
                  <span className={cn("text-xs font-medium truncate max-w-[160px]", colors.textMain)}>{doc.name}</span>
                </div>
                <button
                  onClick={() => removeDocument(doc.id)}
                  className="absolute -top-1.5 -right-1.5 p-0.5 rounded-full transition-colors opacity-90 hover:opacity-100"
                  style={{ background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }}
                  aria-label="Remove document"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="relative">
          {/* Textarea + absolutely-positioned send button. The button's
              top/bottom anchors are exactly mirrored, so it stays
              perfectly centred against the pill regardless of how the
              pill auto-grows. Pill gets pr-16 to make space for it. */}
          <div className="relative group">
            <textarea
              ref={textareaRef}
              id="message-input"
              name="message-input"
              value={content}
              onChange={(e) => { setContent(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); }}
              // The tray follows the caret rather than the end of the text, so
              // every way of moving it has to report: typing, arrow keys, and
              // a tap somewhere in the middle of what is already written.
              onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Write a message..."
              className={cn(
                "aerie-composer w-full pl-4 pr-16 py-3 focus:outline-none resize-none min-h-[48px] max-h-[150px] text-[15px] font-medium transition-all duration-300 scrollbar-hide overflow-y-auto rounded-[var(--shape-control)]",
              )}
              // What they type follows the same rule as the bubbles (theirs, Oct
              // 13 2026), and the bubbles now write in the theme's own ink
              // (Nov 8 2026), so the box does too.
              style={{ caretColor: colors.accent, color: 'var(--aerie-text)' }}
              rows={1}
              disabled={disabled}
              maxLength={50000}
            />
            <button aria-label="Send"
              onClick={handleSend}
              disabled={!canSend}
              className={cn(
                "aerie-send-button absolute right-2 bottom-3 flex items-center justify-center w-9 h-9 rounded-full disabled:opacity-50 transition-all duration-300 hover:scale-105 active:scale-95",
                getSendIconColor(themeMode)
              )}
            >
              <SendIcon size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>

      {/* Image preview modal. Portaled to the body: inside the typing bar a
          fixed box is placed against the bar's own box, not the screen, so
          with the chat scrolling the page it opened as a narrow strip under
          the header with the top of their picture cut off (their screenshot,
          Nov 14 2026). */}
      {previewImage && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <button
            onClick={() => setPreviewImage(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-black/50 hover:bg-black/70 transition-colors"
            aria-label="Close preview"
          >
            <X size={24} className="text-white" />
          </button>
          <img
            src={previewImage}
            alt="Preview"
            className="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
