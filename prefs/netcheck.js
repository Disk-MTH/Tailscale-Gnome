// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { netcheck } from "../lib/netcheck.js";
import { fmt } from "../lib/util.js";

export function makeNetcheckGroup() {
    const group = new Adw.PreferencesGroup({ title: _("Local network") });
    const check = new Adw.ActionRow({
        title: _("Network diagnostic"),
        subtitle: _("Run tailscale netcheck from this device to check connectivity and relay latency."),
    });
    const button = new Gtk.Button({
        label: _("Run check"),
        valign: Gtk.Align.CENTER,
    });
    check.add_suffix(button);
    check.activatable_widget = button;
    group.add(check);

    const results = new Adw.ExpanderRow({
        title: _("Connectivity"),
        visible: false,
        use_markup: false,
    });
    group.add(results);
    const fields = [
        ["UDP", "UDP"], ["IPv4", "IPv4"], ["IPv6", "IPv6"],
        ["MappingVariesByDestIP", _("NAT mapping varies by destination")],
        ["UPnP", "UPnP"], ["PMP", "NAT-PMP"], ["PCP", "PCP"],
        ["CaptivePortal", _("Captive portal detected")],
    ];
    const labels = new Map();
    for (const [key, title] of fields) {
        const row = new Adw.ActionRow({ title });
        const label = new Gtk.Label();
        row.add_suffix(label);
        labels.set(key, label);
        results.add_row(row);
    }

    let current = null;
    const initial = check.subtitle;
    function cancel() {
        current?.cancel();
        current = null;
        button.label = _("Run check");
        check.subtitle = initial;
    }
    group.connect("unmap", () => {
        if (current) cancel();
    });
    button.connect("clicked", async () => {
        if (current) {
            cancel();
            return;
        }
        const run = new Gio.Cancellable();
        current = run;
        button.label = _("Cancel");
        check.subtitle = _("Checking connectivity…");
        results.visible = false;
        try {
            const { flags, nearest } = await netcheck(run);
            if (run.is_cancelled()) return;
            for (const [key, label] of labels) {
                const value = flags[key];
                label.label = value === null ? _("Unknown") : value ? _("Yes") : _("No");
            }
            const latency = nearest
                ? fmt(_("%s ms"), nearest.ms.toLocaleString(undefined, { maximumFractionDigits: 1 }))
                : "";
            results.subtitle = nearest
                ? fmt(_("Nearest DERP: %s (%s)"), nearest.name, latency)
                : _("Nearest DERP unknown");
            results.visible = true;
            results.expanded = true;
            check.subtitle = initial;
        } catch {
            if (!run.is_cancelled())
                check.subtitle = _("Network check failed. Try running tailscale netcheck in a terminal.");
        } finally {
            if (!run.is_cancelled()) {
                current = null;
                button.label = _("Run check");
            }
        }
    });
    return group;
}
