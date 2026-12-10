# Third-party material

Sanctum Mobile's own licence is in [LICENSE.md](LICENSE.md); what it builds on is
credited in [NOTICE](NOTICE). This file lists third-party files that are shipped
as files rather than as npm packages.

## Fonts in the phone layout (packages/phone/public/fonts)

Self-hosted, so the page never asks a third party for a font. Each family's
licence text is in `packages/phone/public/fonts/licenses/`.

| Family | Licence | Licence file |
|---|---|---|
| Atkinson Hyperlegible | SIL Open Font License 1.1 | `AtkinsonHyperlegible-OFL.txt` |
| Caveat | SIL Open Font License 1.1 | `Caveat-OFL.txt` |
| Cinzel | SIL Open Font License 1.1 | `Cinzel-OFL.txt` |
| Cormorant Garamond | SIL Open Font License 1.1 | `CormorantGaramond-OFL.txt` |
| Fraunces | SIL Open Font License 1.1 | `Fraunces-OFL.txt` |
| Geist | SIL Open Font License 1.1 | `Geist-OFL.txt` |
| JetBrains Mono | SIL Open Font License 1.1 | `JetBrainsMono-OFL.txt` |
| Lexend | SIL Open Font License 1.1 | `Lexend-OFL.txt` |
| Literata | SIL Open Font License 1.1 | `Literata-OFL.txt` |
| Lora | SIL Open Font License 1.1 | `Lora-OFL.txt` |
| Merriweather | SIL Open Font License 1.1 | `Merriweather-OFL.txt` |
| Noto Serif | SIL Open Font License 1.1 | `NotoSerif-OFL.txt` |
| Nunito | SIL Open Font License 1.1 | `Nunito-OFL.txt` |
| Playfair Display | SIL Open Font License 1.1 | `PlayfairDisplay-OFL.txt` |
| Quicksand | SIL Open Font License 1.1 | `Quicksand-OFL.txt` |
| Roboto Slab | Apache License 2.0 | `RobotoSlab-Apache-2.0.txt` |
| Source Serif 4 | SIL Open Font License 1.1 | `SourceSerif4-OFL.txt` |
| Special Elite | Apache License 2.0 | `SpecialElite-Apache-2.0.txt` |

## Code in the phone layout that Aerie took from Byte-Light

Apache License 2.0, Copyright 2026 the Byte-Light project. It arrived through
Aerie, whose NOTICE credits it (see [NOTICE](NOTICE)), and is carried here as
part of Aerie's code. `packages/phone/src/components/CommandPalette.tsx` says in
its own header comment that it is Byte-Light's slash-command UI. For the
WebSocket stability work Aerie also credits, Aerie does not say where it lives,
so no file is named. The licence text is in [LICENSE-APACHE-2.0](LICENSE-APACHE-2.0).

## Svelte's runtime in the Library page (plugins/library/ui/index.html)

The page is built from `plugins-src/library` by `npm run build:library`, and the built file carries
the parts of two MIT-licensed packages it uses: Svelte's client runtime and `esm-env` (one constant).
Each licence permits this on the condition that its copyright line and permission notice stay with
the copies, so both are given here.

| Package | Licence | Copyright |
|---|---|---|
| Svelte 5 (`svelte`) | MIT | Copyright (c) 2016-2026 Svelte Contributors |
| `esm-env` | MIT | Copyright 2022 Benjamin McCann |

The permission notice is the same in both:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## The Spotify connector (examples/spotify/connector)

The Spotify Local-First Connector 1.1.3, a dependency-free Node.js tool under the MIT licence:

Copyright (c) 2026 Dorina Vale

It has no download address, so the recipe carries the files its local path needs, as they came except for the
changes listed in `examples/spotify/carried.json`; the licence text is in
`examples/spotify/connector/LICENSE`, unchanged. The licence permits this on the condition that its copyright line
and permission notice stay with the copies. A changed file says so on its first line: `src/credential-store.mjs`
(a file store for systems with no Keychain or DPAPI) and `src/oauth.mjs` (prints the sign-in address and keeps
waiting when no browser opens). Files written for Sanctum (`src/file-store.mjs` and two test files) are not part of
the original. The connector's hosted mode is not carried.
