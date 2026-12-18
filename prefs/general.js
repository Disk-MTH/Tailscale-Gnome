// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// The General (landing) page: panel indicators, the Taildrop group, and
// the advanced knobs, plus the global reset that belongs with them.

import Adw from "gi://Adw";
import Gdk from "gi://Gdk";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { iperfBin, spawn, tailscaleBin } from "../lib/spawn.js";
import { makeBackendGroup, resetButton, watchSetting } from "./common.js";
import { makeNetcheckGroup } from "./netcheck.js";
import { makeTaildropGroup } from "./taildrop.js";

const DEFAULT_WARN_COLOR = "#e6b800";

// Only ever shown in the button of a row whose key is empty, to stand in
// for "whatever the panel paints it". Never written to GSettings.
const THEME_COLOR_PLACEHOLDER = "#ffffff";

function _isHexColor(value) {
    return /^#[0-9a-fA-F]{6}$/.test(value);
}

// GSettings stores the warning colour as a #rrggbb string, which is what
// the shell-side inline style needs; Gtk speaks Gdk.RGBA. These two convert
// between the pair, and _parseColor falls back rather than throwing so a
// hand-edited dconf value cannot leave the row unbuilt.
function _parseColor(hex, fallback = DEFAULT_WARN_COLOR) {
    const rgba = new Gdk.RGBA();
    if (!rgba.parse(_isHexColor(hex) ? hex : fallback))
        rgba.parse(DEFAULT_WARN_COLOR);
    return rgba;
}

function _formatColor(rgba) {
    const byte = (v) =>
        Math.round(Math.min(1, Math.max(0, v)) * 255)
            .toString(16)
            .padStart(2, "0");
    return `#${byte(rgba.red)}${byte(rgba.green)}${byte(rgba.blue)}`;
}

// Colour picker bound to a GSettings #rrggbb string.
//
// `fallback` is the colour shown for a value that is not one (the key's
// default; the warning amber when not given), and `tooltip` the button's
// tooltip ("Icon colour" when not given). `themeDefault` marks a key whose default is no colour at all: the value
// is then empty, the shell leaves the icon in the panel's own ink, and it
// follows a light or dark theme without being told to. A colour button has
// no way to draw "none", so it shows white as a stand-in and says which of
// the two is in force in its tooltip: picking a colour opts in, the reset
// beside it opts back out.
function _makeIndicatorColorButton(settings, def) {
    const button = new Gtk.ColorDialogButton({
        // No alpha: the value ends up as a CSS colour on a symbolic icon,
        // where a translucent ink would just look like a rendering fault.
        dialog: new Gtk.ColorDialog({ with_alpha: false }),
        valign: Gtk.Align.CENTER,
    });
    const fallback = def.themeDefault
        ? THEME_COLOR_PLACEHOLDER
        : (def.fallback ?? DEFAULT_WARN_COLOR);
    const read = () => settings.get_string(def.colorKey);
    const syncTooltip = () => {
        button.tooltip_text =
            def.themeDefault && !_isHexColor(read())
                ? _("Follows the panel colour. Pick one to override it.")
                : (def.tooltip ?? _("Icon colour"));
    };

    // Guard against the loop: writing the key re-enters this handler via
    // the `changed::` subscription below. The tooltip is refreshed either
    // way round, so it stays right whichever end the change came from.
    let syncing = false;
    button.connect("notify::rgba", () => {
        if (syncing) return;
        syncing = true;
        settings.set_string(def.colorKey, _formatColor(button.get_rgba()));
        syncing = false;
        syncTooltip();
    });

    watchSetting(button, settings, def.colorKey, () => {
        syncTooltip();
        if (syncing) return;
        syncing = true;
        button.set_rgba(_parseColor(read(), fallback));
        syncing = false;
    });

    // Guarded like every other write to the button: this one is only
    // showing the stored value, and an unguarded set_rgba() emits
    // `notify::rgba` straight back into the handler above, which would
    // write the placeholder to a key whose default is "no colour", turning
    // "follows the theme" into a hard white the moment the window opened.
    syncing = true;
    button.set_rgba(_parseColor(read(), fallback));
    syncing = false;
    syncTooltip();
    return button;
}

// One row per exit-node state: whether the icon is drawn at all, and what
// colour it is drawn in, each with its own reset. The two belong together;
// the colour is meaningless without the icon it paints, and splitting them
// over two rows only made the group read as four unrelated settings.
function _makeExitNodeIndicatorRow(settings, def) {
    const row = new Adw.ActionRow({
        title: def.title,
        subtitle: def.subtitle,
    });

    const toggle = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(
        def.showKey,
        toggle,
        "active",
        Gio.SettingsBindFlags.DEFAULT,
    );
    row.activatable_widget = toggle;

    row.add_suffix(toggle);
    row.add_suffix(resetButton(settings, def.showKey));
    row.add_suffix(
        new Gtk.Separator({
            orientation: Gtk.Orientation.VERTICAL,
            valign: Gtk.Align.CENTER,
            heightRequest: 20,
            marginStart: 6,
            marginEnd: 6,
        }),
    );
    row.add_suffix(_makeIndicatorColorButton(settings, def));
    row.add_suffix(resetButton(settings, def.colorKey));
    return row;
}

// The Quick Settings menu's own options: which copy buttons the device and
// peer rows carry, and whether the peer dots show connection types. The
// copy buttons are a combo rather than three switches, because the three
// answers exclude each other and none of them is "none".
const COPY_BUTTON_MODES = ["ip", "dns", "both"];

// One colour row per dot state. The fallbacks repeat the schema defaults,
// for a value edited by hand into something that is not a colour.
function _pathColorRows() {
    return [
        { colorKey: "peer-color-direct", fallback: "#66d68a",
            title: _("Direct connection"),
            subtitle: _("Also the ring of an idle peer.") },
        { colorKey: "peer-color-derp", fallback: "#e6b800",
            title: _("DERP relay"),
            subtitle: _("Through Tailscale's relay servers.") },
        { colorKey: "peer-color-peer-relay", fallback: "#62a0ea",
            title: _("Peer relay"),
            subtitle: _("Through a relay node of your tailnet.") },
        { colorKey: "peer-color-offline", fallback: "#888888",
            title: _("Offline") },
    ];
}

// The switch and its four colours in one expander: the colours mean
// nothing with the switch off, and folding them away with it keeps the
// group as short as it was for everyone who leaves the feature alone.
function _makeConnectionStatusRow(settings) {
    const row = new Adw.ExpanderRow({
        title: _("Show connection types"),
        subtitle: _(
            "Filled while a connection is up, coloured by how it travels; " +
                "a ring while the peer is idle. Hover a dot for details.",
        ),
        show_enable_switch: true,
    });
    settings.bind(
        "peer-connection-status",
        row,
        "enable-expansion",
        Gio.SettingsBindFlags.DEFAULT,
    );
    row.add_suffix(resetButton(settings, "peer-connection-status"));

    for (const def of _pathColorRows()) {
        const colorRow = new Adw.ActionRow({
            title: def.title,
            subtitle: def.subtitle ?? "",
        });
        colorRow.add_suffix(_makeIndicatorColorButton(settings, {
            ...def,
            tooltip: _("Dot colour"),
        }));
        colorRow.add_suffix(resetButton(settings, def.colorKey));
        row.add_row(colorRow);
    }
    return row;
}

function _makeMenuGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _("Quick Settings menu"),
    });

    const row = new Adw.ComboRow({
        title: _("Copy buttons"),
        subtitle: _(
            "What the buttons on the device and peer rows copy. The Magic " +
                "DNS name needs Magic DNS on; without it the IP is offered.",
        ),
        model: Gtk.StringList.new([
            _("IP address"),
            _("Magic DNS name"),
            _("Both"),
        ]),
    });
    const sync = () => {
        const i = COPY_BUTTON_MODES.indexOf(settings.get_string("copy-buttons"));
        if (i >= 0 && row.selected !== i) row.selected = i;
    };
    row.connect("notify::selected", () => {
        const mode = COPY_BUTTON_MODES[row.selected];
        if (mode && settings.get_string("copy-buttons") !== mode)
            settings.set_string("copy-buttons", mode);
    });
    watchSetting(row, settings, "copy-buttons", sync);
    sync();
    row.add_suffix(resetButton(settings, "copy-buttons"));
    group.add(row);
    group.add(_makeConnectionStatusRow(settings));

    const test = new Adw.SwitchRow({
        title: _("Peer speed tests"),
        subtitle: _("Show a speed test button for online peers. The peer must run an iperf3 server."),
    });
    settings.bind("peer-speed-test", test, "active", Gio.SettingsBindFlags.DEFAULT);
    test.add_suffix(resetButton(settings, "peer-speed-test"));
    group.add(test);
    if (!iperfBin()) {
        test.sensitive = false;
        const missing = new Adw.ActionRow({
            title: _("iperf3 is not installed"),
            subtitle: _("Install iperf3 with your package manager, then reopen this window."),
            css_classes: ["warning"],
        });
        missing.add_prefix(new Gtk.Image({
            icon_name: "dialog-warning-symbolic",
            valign: Gtk.Align.CENTER,
        }));
        group.add(missing);
    }
    return group;
}

export function makeGeneralPage(settings) {
    const page = new Adw.PreferencesPage({
        title: _("General"),
        iconName: "preferences-system-symbolic",
    });

    // Only ever seen when the mirror is stale: this page is not in the
    // window at all while the backend is down. That is exactly when it
    // earns its place: with the extension disabled nothing is polling, and
    // the PATH walk behind the group is the only thing still telling the
    // truth about a `tailscale` that has gone.
    page.add(makeBackendGroup(settings));

    /* --------------------------- Indicators ------------------------- */
    // Three independent switches rather than one: the disconnected
    // exit-node icon is the only sign that the device has no internet, so
    // someone who hides the connection icon to keep the panel quiet must
    // still be able to keep that warning.
    const indicators = new Adw.PreferencesGroup({
        title: _("Indicators"),
        description: _("Icons shown in the top bar, next to Wi-Fi."),
    });
    page.add(indicators);

    const showRow = new Adw.SwitchRow({
        title: _("Show Tailscale panel indicator"),
        subtitle: _("Small Tailscale icon shown while connected."),
    });
    settings.bind(
        "show-indicator",
        showRow,
        "active",
        Gio.SettingsBindFlags.DEFAULT,
    );
    showRow.add_suffix(resetButton(settings, "show-indicator"));
    indicators.add(showRow);

    indicators.add(
        _makeExitNodeIndicatorRow(settings, {
            showKey: "show-exit-node-active-indicator",
            colorKey: "exit-node-active-indicator-color",
            themeDefault: true,
            title: _("Show exit node panel indicator: connected"),
            subtitle: _(
                "Icon shown while the exit node is routing your traffic.",
            ),
        }),
    );

    indicators.add(
        _makeExitNodeIndicatorRow(settings, {
            showKey: "show-exit-node-indicator",
            colorKey: "exit-node-indicator-color",
            title: _("Show exit node panel indicator: disconnected"),
            subtitle: _(
                "Icon shown when the exit node cannot route your traffic, " +
                    "leaving this device without internet.",
            ),
        }),
    );

    /* ------------------------------- Menu --------------------------- */
    page.add(_makeMenuGroup(settings));
    page.add(makeNetcheckGroup());

    /* ----------------------------- Taildrop ------------------------- */
    page.add(makeTaildropGroup(settings));

    /* ---------------------------- Advanced -------------------------- */
    const advanced = new Adw.PreferencesGroup({
        title: _("Advanced"),
    });
    page.add(advanced);

    const pollRow = new Adw.SpinRow({
        title: _("Poll interval"),
        subtitle: _(
            "How often to check when the daemon cannot push its updates, " +
                "and while the menu shows connection types, in seconds (1 to 60).",
        ),
        adjustment: new Gtk.Adjustment({
            lower: 1,
            upper: 60,
            step_increment: 1,
            page_increment: 5,
        }),
    });
    settings.bind(
        "poll-interval",
        pollRow,
        "value",
        Gio.SettingsBindFlags.DEFAULT,
    );
    pollRow.add_suffix(resetButton(settings, "poll-interval"));
    advanced.add(pollRow);

    /* ----------------------------- Reset all ------------------------ */
    const resetAllRow = new Adw.ActionRow({
        title: _("Reset all settings"),
        subtitle: _("Restore every setting to its default, on all pages."),
    });
    const resetAllBtn = new Gtk.Button({
        label: _("Reset all"),
        valign: Gtk.Align.CENTER,
        css_classes: ["destructive-action"],
    });
    resetAllBtn.connect("clicked", async () => {
        // Reset all GSettings keys to their schema defaults.
        for (const k of settings.list_keys()) settings.reset(k);

        // Also apply the corresponding defaults to the Tailscale daemon
        // so the Quick Settings menu reflects the reset state:
        //   Magic DNS off, accept routes off, shields up off,
        //   SSH server off, exit node cleared, any active funnels
        //   torn down.
        // Same lookup the shell process uses, so both talk to the same
        // Tailscale. Null means there is none on this machine, and the
        // daemon half of the reset is skipped: the GSettings half above
        // already happened, which is the half this window owns.
        const tailscale = tailscaleBin();
        try {
            if (tailscale) await spawn([
                tailscale,
                "set",
                "--accept-dns=false",
                "--accept-routes=false",
                "--shields-up=false",
                "--ssh=false",
                "--exit-node=",
            ]);
        } catch {
            // Non-fatal: GSettings were reset regardless.
        }
        // `funnel reset` is its own subcommand; ignore failures (most
        // likely "no funnels to reset", which is exactly what we want).
        try {
            if (tailscale) await spawn([tailscale, "funnel", "reset"]);
        } catch {}

        // The two availability keys were reset along with everything
        // else, and nothing here puts them back: the shell rewrites
        // them from its next poll, a second or two out. Probing them
        // here would only race that.

        resetAllRow
            .get_root()
            .add_toast(
                new Adw.Toast({
                    title: _("All settings reset to defaults"),
                    timeout: 3,
                }),
            );
    });
    resetAllRow.add_suffix(resetAllBtn);
    advanced.add(resetAllRow);

    return page;
}
