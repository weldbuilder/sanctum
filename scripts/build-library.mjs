// build-library.mjs — compiles the Library page (plugins-src/library) into ONE file, script and style inlined.
// `npm run build:library` writes plugins/library/ui/index.html; with a path argument it writes there instead (the test does, and compares).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';

process.env.NODE_ENV = 'production';
const root = fileURLToPath(new URL('../plugins-src/library/', import.meta.url));
const { output } = await build({
  root,
  configFile: false,
  logLevel: 'error',
  // rootDir: the class-name hashes come from paths relative to it, so they do not depend on the working directory.
  plugins: [svelte({ compilerOptions: { rootDir: root } })],
  build: {
    write: false,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rollupOptions: { input: `${root}main.js`, output: { format: 'iife' } },
  },
});
const js = output.find((o) => o.type === 'chunk').code.replaceAll('</script', '<\\/script');
const css = output.find((o) => o.fileName.endsWith('.css')).source;
const html = readFileSync(`${root}index.html`, 'utf8')
  .replace('<!--style-->', () => `<style>\n${css}</style>`)
  .replace('<!--script-->', () => `<script>\n${js}</script>`);
writeFileSync(process.argv[2] ?? fileURLToPath(new URL('../plugins/library/ui/index.html', import.meta.url)), html);
