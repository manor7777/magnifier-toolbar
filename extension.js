import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Atk from 'gi://Atk';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const MIN = 1.0, MAX = 32.0;
const VIEWS = [
    {label: 'Full screen', lens: false, pos: 'full-screen'},
    {label: 'Lens',        lens: true,  pos: 'top-half'},   // lens only works with a sub-screen viewport
    {label: 'Docked',      lens: false, pos: 'top-half'},
];

// Zoom stops: finer when low, coarser when high (like Windows' 25% -> 100%).
// Zooming in and out walk the same ladder, so + then − always returns to where you were.
// Keep in sync with STOPS in scripts/magnify.
const STOPS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5];
for (let s = 4; s <= MAX; s++) STOPS.push(s);
const EPS = 1e-6;

// Next stop strictly above (dir > 0) or below (dir < 0) f; a factor set elsewhere
// (e.g. 2.2 from Settings) snaps to the neighbouring stop in the requested direction.
function stepFor(f, dir) {
    if (dir > 0) return STOPS.find(s => s > f + EPS) ?? MAX;
    return STOPS.findLast(s => s < f - EPS) ?? MIN;
}

// Optional panel icon: click (or Enter/Space) turns the magnifier on and off.
// Dimmed while the magnifier is off.
const PanelIcon = GObject.registerClass(
class MagnifierPanelIcon extends PanelMenu.Button {
    _init(onToggle) {
        super._init(0.5, 'Magnifier', true);   // true = no menu
        this.accessible_role = Atk.Role.TOGGLE_BUTTON;
        this._icon = new St.Icon({icon_name: 'zoom-in-symbolic', style_class: 'system-status-icon'});
        this.add_child(this._icon);
        this.connect('button-press-event', (_a, ev) => {
            if (ev.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
            onToggle();
            return Clutter.EVENT_STOP;
        });
        this.connect('touch-event', (_a, ev) => {
            if (ev.type() !== Clutter.EventType.TOUCH_BEGIN) return Clutter.EVENT_PROPAGATE;
            onToggle();
            return Clutter.EVENT_STOP;
        });
        this.connect('key-press-event', (_a, ev) => {
            if (![Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(ev.get_key_symbol()))
                return Clutter.EVENT_PROPAGATE;
            onToggle();
            return Clutter.EVENT_STOP;
        });
    }

    setOn(on) {
        this._icon.opacity = on ? 255 : 110;
        if (on) this.add_accessible_state(Atk.StateType.CHECKED);
        else this.remove_accessible_state(Atk.StateType.CHECKED);
    }
});

export default class MagnifierToolbar extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._app = new Gio.Settings({schema_id: 'org.gnome.desktop.a11y.applications'});
        this._mag = new Gio.Settings({schema_id: 'org.gnome.desktop.a11y.magnifier'});

        const mkBtn = (text, cls, cb) => {
            const b = new St.Button({style_class: `mag-btn ${cls ?? ''}`, label: text, reactive: true, can_focus: true,
                track_hover: true});
            b.connect('clicked', cb);
            return b;
        };

        // Starts hidden and transparent: it is only shown at full opacity once _place() has
        // positioned it, so it never flashes at (0, 0).
        this._actor = new St.BoxLayout({style_class: 'mag-toolbar', reactive: true, visible: false, opacity: 0});
        this._grip = new St.Label({text: '⠿', style_class: 'mag-grip', reactive: true, track_hover: true,
            y_align: Clutter.ActorAlign.CENTER});
        this._actor.add_child(this._grip);
        // Windows-style magnification toggle: 100% <-> last magnification
        this._toggleBtn = mkBtn('1:1', 'mag-toggle', () => this._toggleZoom());
        this._actor.add_child(this._toggleBtn);
        this._actor.add_child(mkBtn('−', '', () => this._zoom(-1)));
        this._zoomLabel = new St.Label({style_class: 'mag-zoom', y_align: Clutter.ActorAlign.CENTER});
        this._actor.add_child(this._zoomLabel);
        this._actor.add_child(mkBtn('+', '', () => this._zoom(+1)));
        this._viewBtn = mkBtn('', 'mag-view', () => this._cycleView());
        this._actor.add_child(this._viewBtn);
        this._invertBtn = mkBtn('◐', '', () =>
            this._mag.set_boolean('invert-lightness', !this._mag.get_boolean('invert-lightness')));
        this._actor.add_child(this._invertBtn);
        this._actor.add_child(mkBtn('✕', 'mag-close', () => this._app.set_boolean('screen-magnifier-enabled', false)));

        // Drag by the grip
        this._grip.connect('button-press-event', (_a, ev) => this._dragBegin(ev));

        // A normal always-on-top shell actor: it lives on the desktop, so it is magnified
        // and scrolls in and out of view with everything else.
        Main.layoutManager.addTopChrome(this._actor);

        this._positioned = false;
        this._ids = [];
        this._ids.push([this._app, this._app.connect('changed::screen-magnifier-enabled', () => this._sync())]);
        for (const k of ['mag-factor', 'lens-mode', 'screen-position', 'invert-lightness'])
            this._ids.push([this._mag, this._mag.connect(`changed::${k}`, () => this._refresh())]);
        this._ids.push([Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => {
            if (this._positioned && this._actor) this._place();
        })]);
        // Persisted, because extensions are disabled/re-enabled on every screen lock.
        this._lastFactor = this._settings.get_double('last-factor');
        this._ids.push([this._settings, this._settings.connect('changed::show-panel-icon', () => this._syncPanelIcon())]);
        this._syncPanelIcon();
        this._sync();
    }

    disable() {
        for (const [obj, id] of this._ids ?? []) obj.disconnect(id);
        this._ids = null;
        if (this._idle) { GLib.source_remove(this._idle); this._idle = 0; }
        this._dragEnd();
        this._panelIcon?.destroy();
        this._panelIcon = null;
        if (this._actor) {
            Main.layoutManager.removeChrome(this._actor);
            this._actor.destroy();
            this._actor = null;
        }
        this._app = this._mag = this._settings = null;
    }

    _syncPanelIcon() {
        const show = this._settings.get_boolean('show-panel-icon');
        if (show && !this._panelIcon) {
            this._panelIcon = new PanelIcon(() => this._toggleMagnifier());
            this._panelIcon.setOn(this._app.get_boolean('screen-magnifier-enabled'));
            // Sit just after GNOME's accessibility icon: that one appears when the magnifier turns
            // on, and would otherwise push ours out from under the pointer.
            const a11y = Main.panel.statusArea.a11y?.container;
            const index = Main.panel._rightBox.get_children().indexOf(a11y) + 1;
            Main.panel.addToStatusArea(this.uuid, this._panelIcon, index, 'right');
        } else if (!show && this._panelIcon) {
            this._panelIcon.destroy();
            this._panelIcon = null;
        }
    }

    _toggleMagnifier() {
        const on = !this._app.get_boolean('screen-magnifier-enabled');
        // At 100% turning it on would look like nothing happened
        if (on && this._mag.get_double('mag-factor') <= MIN)
            this._mag.set_double('mag-factor', this._lastFactor > MIN ? this._lastFactor : 2.0);
        this._app.set_boolean('screen-magnifier-enabled', on);
    }

    _dragBegin(ev) {
        if (ev.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
        const [px, py] = ev.get_coords();
        const [ax, ay] = this._actor.get_position();
        this._dragOff = [px - ax, py - ay];
        this._grab = global.stage.grab(this._actor);
        this._dragIds = [
            this._actor.connect('motion-event', (_a, e) => {
                const [x, y] = e.get_coords();
                this._actor.set_position(Math.round(x - this._dragOff[0]), Math.round(y - this._dragOff[1]));
                return Clutter.EVENT_STOP;
            }),
            this._actor.connect('button-release-event', () => {
                this._dragEnd();
                return Clutter.EVENT_STOP;
            }),
        ];
        return Clutter.EVENT_STOP;
    }

    _dragEnd() {
        const wasDragging = !!this._dragIds;
        for (const id of this._dragIds ?? []) this._actor?.disconnect(id);
        this._dragIds = null;
        this._grab?.dismiss();
        this._grab = null;
        if (wasDragging && this._actor) this._savePosition();
    }

    _sync() {
        const on = this._app.get_boolean('screen-magnifier-enabled');
        this._actor.visible = on;
        this._panelIcon?.setOn(on);
        if (!on) return;
        this._refresh();
        if (!this._positioned) {
            // Visible (so it is mapped and styled and has a real preferred size) but still
            // at opacity 0 until the idle callback has placed it.
            if (this._idle) GLib.source_remove(this._idle);
            this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._idle = 0;
                if (!this._actor) return GLib.SOURCE_REMOVE;
                this._place();
                this._positioned = true;
                this._actor.opacity = 255;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    // Put the toolbar at its saved position (or top-centre the first time), and make sure
    // it is fully on a monitor: if not, snap it to the nearest screen edge.
    _place() {
        const [w] = this._actor.get_preferred_width(-1);
        const [h] = this._actor.get_preferred_height(w);
        let [x, y] = this._settings.get_value('position').deepUnpack();
        if (x < 0 || y < 0) {
            const m = Main.layoutManager.primaryMonitor;
            x = m.x + (m.width - w) / 2;
            y = m.y + 48;
        }
        [x, y] = this._clampToScreen(x, y, w, h);
        this._actor.set_position(x, y);
    }

    _clampToScreen(x, y, w, h) {
        const mons = Main.layoutManager.monitors;
        if (!mons.length) return [Math.round(x), Math.round(y)];
        // monitor containing the toolbar's centre, else the closest one
        const cx = x + w / 2, cy = y + h / 2;
        let best = mons[0], bestD = Infinity;
        for (const m of mons) {
            const dx = Math.max(m.x - cx, 0, cx - (m.x + m.width));
            const dy = Math.max(m.y - cy, 0, cy - (m.y + m.height));
            const d = dx * dx + dy * dy;
            if (d < bestD) { bestD = d; best = m; }
        }
        return [
            Math.round(Math.min(Math.max(x, best.x), Math.max(best.x, best.x + best.width - w))),
            Math.round(Math.min(Math.max(y, best.y), Math.max(best.y, best.y + best.height - h))),
        ];
    }

    _savePosition() {
        const [w, h] = this._actor.get_size();
        const [x, y] = this._clampToScreen(...this._actor.get_position(), w, h);
        this._actor.set_position(x, y);
        this._settings.set_value('position', new GLib.Variant('(ii)', [x, y]));
    }

    _currentView() {
        if (this._mag.get_boolean('lens-mode')) return 1;
        return this._mag.get_string('screen-position') === 'full-screen' ? 0 : 2;
    }

    _refresh() {
        if (!this._actor) return;
        const f = this._mag.get_double('mag-factor');
        if (f > MIN && Math.abs(f - this._lastFactor) > EPS) {   // remember the last real magnification
            this._lastFactor = f;
            this._settings.set_double('last-factor', f);
        }
        if (f > MIN) this._toggleBtn.remove_style_class_name('mag-on');
        else this._toggleBtn.add_style_class_name('mag-on');   // highlighted = paused at 100%
        this._zoomLabel.text = `${Math.round(f * 100)}%`;
        this._viewBtn.label = VIEWS[this._currentView()].label;
        if (this._mag.get_boolean('invert-lightness')) this._invertBtn.add_style_class_name('mag-on');
        else this._invertBtn.remove_style_class_name('mag-on');
    }

    _toggleZoom() {
        const f = this._mag.get_double('mag-factor');
        if (f > MIN) this._mag.set_double('mag-factor', MIN);
        else this._mag.set_double('mag-factor', this._lastFactor > MIN ? this._lastFactor : 2.0);
    }

    _zoom(dir) {
        const f = this._mag.get_double('mag-factor');
        this._mag.set_double('mag-factor', Math.min(MAX, Math.max(MIN, stepFor(f, dir))));
    }

    _cycleView() {
        const v = VIEWS[(this._currentView() + 1) % VIEWS.length];
        this._mag.set_string('screen-position', v.pos);   // position first: lens needs a non-fullscreen viewport
        this._mag.set_boolean('lens-mode', v.lens);
    }
}
