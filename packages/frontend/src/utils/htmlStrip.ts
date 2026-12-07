// Linear replacement for the two regex passes the notes list used to turn an HTML note into plain text:
//   raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')
// Both retried from every "<" and re-read to the end of the text when nothing closed, so 100,000 "<" cost seconds.
// Here an open that finds no closer ends that kind of search for good (a later open could not find one either), and
// every other step moves forward, so each character is read a bounded number of times.

const BLOCK_OPEN = /<(style|script)/gi;
const CLOSERS: Record<string, RegExp> = { style: /<\/style>/gi, script: /<\/script>/gi };

function stripBlocks(text: string): string {
  let out = '';
  let copied = 0;
  const dead: Record<string, boolean> = { style: false, script: false };
  BLOCK_OPEN.lastIndex = 0;
  for (;;) {
    const open = BLOCK_OPEN.exec(text);
    if (!open) break;
    const kind = open[1].toLowerCase();
    if (dead[kind]) {
      BLOCK_OPEN.lastIndex = open.index + 1;
      continue;
    }
    const closer = CLOSERS[kind];
    closer.lastIndex = open.index + open[0].length;
    const close = closer.exec(text);
    if (!close) {
      dead[kind] = true;
      BLOCK_OPEN.lastIndex = open.index + 1;
      continue;
    }
    out += text.slice(copied, open.index) + ' ';
    copied = close.index + close[0].length;
    BLOCK_OPEN.lastIndex = copied;
  }
  return copied === 0 ? text : out + text.slice(copied);
}

function stripTags(text: string): string {
  let out = '';
  let copied = 0;
  let i = text.indexOf('<');
  while (i >= 0) {
    const gt = text.indexOf('>', i + 1);
    if (gt < 0) break; // no ">" anywhere after: nothing later can match either
    if (gt === i + 1) {
      i = text.indexOf('<', i + 1); // "<>": the tag needs at least one character inside
      continue;
    }
    out += text.slice(copied, i) + ' ';
    copied = gt + 1;
    i = text.indexOf('<', copied);
  }
  return copied === 0 ? text : out + text.slice(copied);
}

export function htmlToPlainText(html: string): string {
  return stripTags(stripBlocks(html));
}
