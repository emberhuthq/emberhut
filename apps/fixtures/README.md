Test fixtures shared across apps. `settings-entries.json` lists Settings' groups and every setting's id in order; the
mobile app's (`apps/mobile/src/features/settings/entries.ts`) checks it in tests, and `apps/desktop-electron` mirrors the
same Settings groups and panes.
