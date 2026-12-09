<script>
  let { text = '' } = $props()

  function inline(src) {
    const parts = []
    const re = /(\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>`\])]+|`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_)/g
    let last = 0
    let match
    while ((match = re.exec(String(src))) !== null) {
      if (match.index > last) parts.push({ type: 'text', value: src.slice(last, match.index) })
      const token = match[0]
      if (token.startsWith('[')) {
        const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
        const href = link ? link[2].trim() : ''
        // http(s), mailto, and root-relative only — never javascript:/data:
        if (/^(https?:\/\/|mailto:|\/(?![\/\\]))/i.test(href)) {
          parts.push({ type: 'link', value: link[1], href })
        }
        else parts.push({ type: 'text', value: token })
      }
      // A bare address becomes a tappable link.
      else if (/^https?:\/\//i.test(token)) {
        const trail = token.match(/[.,;:!?'"]+$/)
        const href = trail ? token.slice(0, -trail[0].length) : token
        parts.push({ type: 'url', href })
        if (trail) parts.push({ type: 'text', value: trail[0] })
      }
      else if (token.startsWith('`')) parts.push({ type: 'code', value: token.slice(1, -1) })
      // Emphasis content is parsed again so **[Title](url)** still becomes a link.
      else if (token.startsWith('**') || token.startsWith('__')) parts.push({ type: 'strong', parts: inline(token.slice(2, -2)) })
      else parts.push({ type: 'em', parts: inline(token.slice(1, -1)) })
      last = re.lastIndex
    }
    if (last < src.length) parts.push({ type: 'text', value: src.slice(last) })
    return parts
  }

  function blocks(src) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n')
    const out = []
    let paragraph = []

    const flushParagraph = () => {
      if (!paragraph.length) return
      out.push({ type: 'paragraph', lines: paragraph.map(inline) })
      paragraph = []
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const fence = line.match(/^\s*```([^\s`]*)\s*$/)
      if (fence) {
        flushParagraph()
        const code = []
        i += 1
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          code.push(lines[i])
          i += 1
        }
        out.push({ type: 'code', language: fence[1], value: code.join('\n') })
        continue
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/)
      if (heading) {
        flushParagraph()
        out.push({ type: 'heading', level: heading[1].length, content: inline(heading[2]) })
        continue
      }

      const bullet = line.match(/^\s*[-*+]\s+(.+)$/)
      if (bullet) {
        flushParagraph()
        const items = [inline(bullet[1])]
        while (i + 1 < lines.length) {
          const next = lines[i + 1].match(/^\s*[-*+]\s+(.+)$/)
          if (!next) break
          items.push(inline(next[1]))
          i += 1
        }
        out.push({ type: 'list', ordered: false, items })
        continue
      }

      const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/)
      if (numbered) {
        flushParagraph()
        const items = [inline(numbered[1])]
        while (i + 1 < lines.length) {
          const next = lines[i + 1].match(/^\s*\d+[.)]\s+(.+)$/)
          if (!next) break
          items.push(inline(next[1]))
          i += 1
        }
        out.push({ type: 'list', ordered: true, items })
        continue
      }

      const quote = line.match(/^>\s?(.*)$/)
      if (quote) {
        flushParagraph()
        const quoted = [quote[1]]
        while (i + 1 < lines.length) {
          const next = lines[i + 1].match(/^>\s?(.*)$/)
          if (!next) break
          quoted.push(next[1])
          i += 1
        }
        out.push({ type: 'quote', content: inline(quoted.join('\n')) })
        continue
      }

      if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
        flushParagraph()
        out.push({ type: 'rule' })
        continue
      }

      if (!line.trim()) flushParagraph()
      else paragraph.push(line)
    }
    flushParagraph()
    return out
  }

  const content = $derived(blocks(text))
</script>

{#snippet inlineParts(parts)}
  {#each parts as part}
    {#if part.type === 'strong'}<strong>{@render inlineParts(part.parts)}</strong>
    {:else if part.type === 'em'}<em>{@render inlineParts(part.parts)}</em>
    {:else if part.type === 'link'}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.value}</a>
    {:else if part.type === 'url'}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.href}</a>
    {:else if part.type === 'code'}<code>{part.value}</code>
    {:else}{part.value}{/if}
  {/each}
{/snippet}

<div class="markdown-text">
  {#each content as block}
    {#if block.type === 'heading'}
      <svelte:element this={`h${block.level}`}>{@render inlineParts(block.content)}</svelte:element>
    {:else if block.type === 'paragraph'}
      <p>{#each block.lines as line, index}{#if index}<br />{/if}{@render inlineParts(line)}{/each}</p>
    {:else if block.type === 'list' && block.ordered}
      <ol>{#each block.items as item}<li>{@render inlineParts(item)}</li>{/each}</ol>
    {:else if block.type === 'list'}
      <ul>{#each block.items as item}<li>{@render inlineParts(item)}</li>{/each}</ul>
    {:else if block.type === 'code'}
      <pre data-language={block.language || undefined}><code>{block.value}</code></pre>
    {:else if block.type === 'quote'}
      <blockquote>{@render inlineParts(block.content)}</blockquote>
    {:else if block.type === 'rule'}
      <hr />
    {/if}
  {/each}
</div>

<style>
  .markdown-text { min-width: 0; }
  .markdown-text :is(h1, h2, h3, h4) {
    margin: .8em 0 .35em;
    color: var(--gold-glow);
    font-family: var(--font-sans);
    line-height: 1.2;
  }
  .markdown-text :is(h1, h2):first-child,
  .markdown-text :is(h3, h4):first-child { margin-top: 0; }
  .markdown-text h1 { font-size: 1.28em; }
  .markdown-text h2 { font-size: 1.16em; }
  .markdown-text h3 { font-size: 1.06em; }
  .markdown-text h4 { font-size: 1em; }
  .markdown-text p { margin: 0 0 .72em; }
  .markdown-text p:last-child { margin-bottom: 0; }
  .markdown-text :is(ul, ol) { margin: .2em 0 .8em; padding-left: 1.35em; }
  .markdown-text li { margin: .22em 0; padding-left: .12em; }
  .markdown-text li::marker { color: var(--gold); }
  .markdown-text strong { color: var(--fg); font-weight: 700; }
  .markdown-text a {
    color: var(--gold-glow);
    text-decoration: underline;
    text-decoration-color: color-mix(in oklab, var(--gold) 45%, transparent);
    text-underline-offset: 3px;
  }
  .markdown-text a:hover { text-decoration-color: var(--gold-glow); }
  .markdown-text em { color: var(--fg-2); }
  .markdown-text :not(pre) > code {
    padding: .08em .34em;
    border-radius: 5px;
    background: color-mix(in oklab, var(--violet) 16%, transparent);
    color: var(--violet-glow);
    font-family: var(--font-mono);
    font-size: .88em;
  }
  .markdown-text a { overflow-wrap: anywhere; }
  .markdown-text pre {
    max-width: 100%;
    overflow-x: auto;
    margin: .45em 0 .85em;
    padding: 11px 13px;
    border: 1px solid color-mix(in oklab, var(--violet) 24%, transparent);
    border-radius: 9px;
    background: color-mix(in oklab, var(--ink-3) 82%, transparent);
    white-space: pre;
  }
  @media (max-width: 700px) {
    .markdown-text pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  }
  .markdown-text pre code { font-family: var(--font-mono); font-size: .86em; color: var(--fg-2); }
  .markdown-text blockquote {
    margin: .4em 0 .8em;
    padding: .2em 0 .2em .85em;
    border-left: 2px solid var(--violet);
    color: var(--fg-2);
    white-space: pre-wrap;
  }
  .markdown-text hr { border: 0; border-top: 1px solid color-mix(in oklab, var(--gold) 18%, transparent); margin: .9em 0; }
</style>
