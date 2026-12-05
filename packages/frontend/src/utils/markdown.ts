import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { guardForRender } from './markdownGuard';
import { emphasisWouldBeSlow } from './markdownSlow';

// Configure marked for safety and cleanliness
marked.setOptions({
  breaks: true,
  gfm: true,
});

const SANITIZE_OPTIONS = {
  ALLOWED_TAGS: [
    'p', 'br', 'strong', 'em', 'code', 'pre', 'a', 'ul', 'ol', 'li',
    'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table',
    'thead', 'tbody', 'tr', 'th', 'td', 'del', 'ins', 'span',
  ],
  ALLOWED_ATTR: ['href', 'target', 'rel', 'class'],
  ALLOW_DATA_ATTR: false,
};

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// The message's own text with every HTML-significant character turned into an entity, one <br> per line break.
export function escapeToHtml(text: string): string {
  return text.replace(/&|<|>|"|'/g, (c) => ESCAPES[c]).replace(/\r\n|\r|\n/g, '<br>');
}

// Used only when parsing throws: the text is escaped first, so nothing in it can be live markup, and it then goes
// through the same sanitiser as normal output (a no-op on escaped text; it keeps <br>).
function plainTextFallback(content: string): string {
  const escaped = escapeToHtml(content);
  try {
    return DOMPurify.sanitize(escaped, SANITIZE_OPTIONS);
  } catch {
    return escaped;
  }
}

// marked prints code with every "&" encoded, so a stand-in inside code would show as text: put it back in the tokens.
// Anywhere else marked leaves the reference as it is, and the pass over the finished HTML removes it.
function restoreCode(tokens: unknown, restore: (s: string) => string): void {
  if (!Array.isArray(tokens)) return;
  for (const t of tokens) {
    if (!t || typeof t !== 'object') continue;
    const tok = t as Record<string, unknown>;
    if ((tok.type === 'code' || tok.type === 'codespan') && typeof tok.text === 'string') tok.text = restore(tok.text);
    restoreCode(tok.tokens, restore);
    restoreCode(tok.items, restore);
  }
}

function toHtml(content: string): string {
  const guard = guardForRender(content);
  if (!guard) return marked.parse(content) as string;
  const tokens = marked.lexer(guard.text);
  restoreCode(tokens, guard.restore);
  return guard.restore(marked.parser(tokens));
}

export function renderMarkdown(content: string): string {
  if (!content) return '';
  // A message marked would spend seconds on (see markdownSlow.ts) is shown as the plain text it is, whole and unedited.
  if (emphasisWouldBeSlow(content)) return plainTextFallback(content);
  try {
    return DOMPurify.sanitize(toHtml(content), SANITIZE_OPTIONS);
  } catch {
    return plainTextFallback(content);
  }
}
