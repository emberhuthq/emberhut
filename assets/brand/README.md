# The OpenSecond mark

The mark is two open Cs, flat and offset side by side: a cream C in front and a copper C behind it,
on near-black `#0B0B0D`. Its companion is the presence orb, a dark glass sphere with an amber glow,
used wherever the apps show the assistant itself (an avatar, a presence or tray icon).

| File | Use |
| --- | --- |
| `opensecond-mark.svg` | The mark on dark grounds. |
| `opensecond-mark-on-light.svg` | The mark on light grounds: an ink C in front of a deeper copper. |
| `opensecond-lockup-on-dark.svg`, `opensecond-lockup-on-light.svg` | The mark beside the wordmark (Inter Tight SemiBold, as outlines). |
| `opensecond-avatar.png` | The mark on `#0B0B0D`, 1024 px: avatars and profile pictures. |
| `opensecond-orb.png` | The presence orb, cut out on transparency, 512 px. |
| `social-preview.png` | The repository's social preview, 1280 × 640. |

Colours: cream `#F4EFE6`; copper `#EB9862` → `#C25A28` (on light, `#DE773F` → `#B85322`); ink
`#141210`; ground `#0B0B0D`.

Where the exports live: the iOS and Android icons in `apps/mobile/assets/`, the desktop icons in
`apps/desktop/build/` (`AppIcon-1024.png`, `icon.png`, `AppIcon.ico`), the Mac helper's in
`apps/hands/assets/AppIcon.icns`, and the Chrome extension's in `apps/extension/icons/`.

Keep clear space of a quarter of the mark's width around it, and don't recolour, stretch or rotate it.

## The orb's tints

The one recolouring allowed is the assistant's tint, which a person picks (Settings › Your ember ›
Look): Amber, Coral and Blue beside the default, Ember. A tint is the orb with its hue turned
toward the tint's colour (`TINTS` in `crates/opensecond-core/src/theme.rs`). The exports are
`apps/desktop/build/face.png` and `face-<tint>.png` (128 px), and
`apps/mobile/assets/opensecond-face.png` and `opensecond-face-<tint>.png` (512 px);
`opensecond-face-off.png` (128 px) is the orb in grey at half opacity.
