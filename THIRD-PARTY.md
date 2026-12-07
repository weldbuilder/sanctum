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
