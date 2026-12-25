# Magnifier Toolbar

**A Windows-Magnifier-style floating toolbar for GNOME's built-in screen magnifier.**

GNOME already ships a good magnifier, but it's buried: you have to dig through the Accessibility menu to turn it on, and there's no way to see or change the zoom level. This extension adds the missing control surface, a small always-on-top toolbar that appears whenever the magnifier is on.

```
┌──────────────────────────────────────────────────────────────┐
│ ⠿  [1:1]  [ − ]   200%   [ + ]   [ Full screen ]   [ ◐ ]  [ ✕ ] │
└──────────────────────────────────────────────────────────────┘
```

| Control | What it does |
|---|---|
| **⠿** grip | Drag to move the toolbar. It remembers where you left it. |
| **1:1** | Toggle between 100 % and your last magnification (highlighted while paused at 100 %), like Windows' magnification toggle. The toolbar stays put so you can click it again to zoom back. Your last magnification is saved, so it survives locking the screen and logging out. |
| **−** / **+** | Zoom out / in through fixed stops: 100, 125, 150, 175, 200, 250, 300, 350, 400, 500, 600 … 3200 %. In and out use the same stops, so **+** then **−** always takes you back where you were; a zoom level set elsewhere snaps to the next stop in the direction you clicked. |
| **200 %** | Live zoom level. |
| **Full screen / Lens / Docked** | Click to cycle the magnifier's view mode. |
| **◐** | Invert colours (lightness). |
| **✕** | Turn the magnifier off (the toolbar disappears with it). |

The toolbar is part of the desktop, like the clock or a window: it's magnified along with everything else and scrolls out of view when you pan elsewhere. If it ever ends up off-screen (e.g. after unplugging a monitor) it snaps back to the nearest screen edge.

## Requirements

- GNOME Shell **48, 49 or 50** (developed on 50 / Ubuntu, Wayland)
- Nothing else: it drives GNOME's own magnifier through its settings.

## Install

### From a release

1. Download `magnifier-toolbar@manor7777.github.io.zip` from the [latest release](https://github.com/manor7777/magnifier-toolbar/releases/latest).
2. Install and enable it:

   ```bash
   gnome-extensions install --force magnifier-toolbar@manor7777.github.io.zip
   gnome-extensions enable magnifier-toolbar@manor7777.github.io
   ```

3. **Log out and back in.** On Wayland, GNOME only discovers new extensions at login.

### From source

```bash
git clone https://github.com/manor7777/magnifier-toolbar
cd magnifier-toolbar
make link          # symlinks this checkout into ~/.local/share/gnome-shell/extensions
gnome-extensions enable magnifier-toolbar@manor7777.github.io
```

Log out and back in once. After that, edits show up on your next login (Wayland can't reload extension code in a running session).

## Turning the magnifier on quickly

The toolbar appears whenever the magnifier is enabled, so all you need is a fast way to enable it.

### Panel icon

Turn on **Show panel icon** in the extension's settings to get a magnifier icon in the panel. Click it to turn the magnifier on or off; it's dimmed while the magnifier is off. The icon is off by default.

```bash
gnome-extensions prefs magnifier-toolbar@manor7777.github.io
```

### Keyboard shortcuts

[`scripts/magnify`](scripts/magnify) is a small helper that does that, plus keyboard zoom. `in` and `out` step through the same zoom stops as the toolbar's **−** / **+**.

```bash
install -Dm755 scripts/magnify ~/.local/bin/magnify

magnify in        # turn on (if off) / zoom in one step
magnify out       # zoom out one step; turns off at 100%
magnify toggle    # on/off
magnify set 3     # jump to 300%
```

Bind it to **Super + `=`**, **Super + `-`** and **Super + Esc** (the same keys as Windows' Win + `+` / `-` / Esc):

```bash
base=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
bind() { # slot  name  command  key
  s="org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:$base/magnify$1/"
  gsettings set "$s" name "$2"; gsettings set "$s" command "$3"; gsettings set "$s" binding "$4"
}
bind 0 "Magnifier zoom in"  "$HOME/.local/bin/magnify in"  "<Super>equal"
bind 1 "Magnifier zoom out" "$HOME/.local/bin/magnify out" "<Super>minus"
bind 2 "Magnifier off"      "$HOME/.local/bin/magnify off" "<Super>Escape"
gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings \
  "['$base/magnify0/','$base/magnify1/','$base/magnify2/']"
```

> That last command **replaces** your list of custom shortcuts. If you already have some, add these paths to your existing list instead (`gsettings get org.gnome.settings-daemon.plugins.media-keys custom-keybindings`).

## Notes and limitations

- **Lens mode** uses a half-screen lens that follows the pointer. GNOME only supports lens mode with a viewport smaller than the screen.
- The toolbar is magnified with the rest of the desktop by design, rather than pinned to the glass of the screen. GNOME's magnifier draws a zoomed copy of the whole shell, and a truly pinned overlay would need its own input handling.
- This is a thin front-end over `org.gnome.desktop.a11y.magnifier`. Everything else (colour effects, cross-hairs, mouse-tracking mode) is still configured in *Settings → Accessibility → Zoom*.

## Development

```bash
make schemas   # compile the GSettings schema
make pack      # build magnifier-toolbar@manor7777.github.io.zip
```

Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml): push a tag matching `version-name` in `metadata.json` (e.g. `v0.1.0`) and the workflow packs the extension and publishes a GitHub release with the zip attached.

Debug output: `journalctl --user -f | grep -i magnifier`.

## License

[MIT](LICENSE)
