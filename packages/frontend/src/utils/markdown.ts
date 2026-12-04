import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { guardMarkdownDepth } from './markdownGuard';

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

export function renderMarkdown(content: string): string {
  if (!content) return '';
  try {
    const raw = marked.parse(guardMarkdownDepth(content)) as string;
    return DOMPurify.sanitize(raw, SANITIZE_OPTIONS);
  } catch {
    return plainTextFallback(content);
  }
}
