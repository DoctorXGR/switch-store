# Action Man v2.9.17

**The storefront is now Action Man — new name, new look, same engine.**

## Branding
- Renamed from "Switch Store" to **Action Man** everywhere the app shows a name:
  the PS5 home-screen tile (`sce_sys/param.json` `titleName`), the native app
  top bar and window title, the web storefront page title/header, the launch
  script (`SwitchStore.bat` is now `ActionMan.bat`) and the docs.
- New icon: Action Man from the 1995 cartoon replaces the Switch-logo icon on
  the PS5 tile (`sce_sys/icon0.png`), the web header and favicon, and
  `docs/icon.png`.
- The native top bar draws the Action Man mark instead of the two-panel
  Switch-style mark, and the Switch red accent (`#e60012`) is replaced by a
  fire-orange accent (`#ff7a1a`) in the native UI and the web storefront.
- The web storefront subtitle no longer says "Switch games" /
  "catalogue for EglantinePS5" — it reads "games · N on disk".

## Compatibility
- Title id (`PPSA99422`), contentId (`...SWITCHSTORE00001`), install paths
  (`/data/switchstore`, `/data/eglantineps5`) and the release asset name
  (`SwitchStore-PPSA99422-*.zip`) are unchanged, so existing installs update
  in place and legacy PPSA99420 cleanup still works.
- Diagnostics report header, upload notification and User-Agent strings now
  say Action Man.
- Version 2.9.17 (`contentVersion` `02.009.017`).
