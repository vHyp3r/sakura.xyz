# Work Status

## Profile theme backgrounds and theme switching

Equipped profile themes now paint the page background on `/profile` and on the
public profile page `/u/:username`. Users can switch themes from quick buttons
in the profile hero, from clickable tiles in the cosmetic locker, and from the
existing dropdown.

### Fixed

- `html/profile.html` no longer contains raw EJS tags (the page is served as a
  static file). It links the theme stylesheet at its real path
  `/admin-assets/profile-theme-bg.css`.
- Removed the unused `profile-theme-bg.js` copies.
- Reverted EJS template tags that were added to static HTML pages and the
  web manifest.
- Restored `README.md` after it was replaced by work notes.

### Theme background

- `css/profile-theme-bg.css` paints a soft theme gradient on
  `body.has-theme-background`, using `--accent-rgb` and `--soft-rgb`.
- `js/profile.js` sets the theme colour variables, the body class, the hero
  cover tint and the `theme-color` meta from the equipped theme.
- `views/profile/public.ejs` adds the same class and CSS variables from the
  account appearance.

### Switching themes

- Quick theme buttons (`#themeSwitcher`) in the profile hero show Default and
  every owned theme with a colour dot. One click equips it.
- Locker tiles (`#lockerGrid`) are now buttons that equip an owned cosmetic.
- The dropdowns still work. All three controls use `equipCosmetic`.

### Verified

- `node scripts/render-many-ejs.js` reports `passed=54 failed=0`
- `node --test test/views.test.js` reports 6 passed, 0 failed
- `node --check js/profile.js` passes
- Server start check: `/admin-assets/profile-theme-bg.css`,
  `/profile-assets/profile.js` and `/manifest.webmanifest` answer 200
- Public profile EJS render with a theme outputs `has-theme-background`,
  `--accent-rgb`, `--soft-rgb`, theme CSS link and theme `theme-color`

### Not verified

- No MongoDB in this environment, so the signed-in `/profile` page was not
  viewed in a browser. Check it on a real device.
- Earlier iOS Swift changes (global_resource_packs.json update and Minecraft
  open check) are reviewed only; no Swift toolchain here.
