// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const PORTAL = 'org.freedesktop.portal.Desktop';
const DESKTOP = '/org/freedesktop/portal/desktop';
const REQUEST = 'org.freedesktop.portal.Request';

function localPaths(params) {
    const [response, results] = params.recursiveUnpack();
    if (response !== 0 || !Array.isArray(results.uris)) return null;
    const paths = [];
    for (const uri of results.uris) {
        try {
            paths.push(GLib.filename_from_uri(uri)[0]);
        } catch {
            // Taildrop only accepts local paths.
        }
    }
    return paths.length ? paths : null;
}

// Subscribe before OpenFile so an instant answer cannot be missed. Cancelling
// the D-Bus call alone would leave the separate desktop chooser on screen.
export async function pickFiles(title, directory, cancellable, bus = Gio.DBus.session) {
    if (cancellable.is_cancelled()) return null;
    const token = `tailscale_gnome_${GLib.random_int()}`;
    const sender = bus.get_unique_name().slice(1).replace(/\./g, '_');
    const path = `${DESKTOP}/request/${sender}/${token}`;
    let subscription = 0;
    let cancelId = 0;
    const unsubscribe = () => {
        if (subscription) bus.signal_unsubscribe(subscription);
        subscription = 0;
    };
    try {
        return await new Promise((resolve, reject) => {
            subscription = bus.signal_subscribe(
                PORTAL, REQUEST, 'Response', path, null, Gio.DBusSignalFlags.NONE,
                (_bus, _name, _path, _iface, _signal, params) => {
                    if (subscription) resolve(localPaths(params));
                });
            cancelId = cancellable.connect(() => {
                unsubscribe();
                resolve(null);
                bus.call(PORTAL, path, REQUEST, 'Close', null, null,
                    Gio.DBusCallFlags.NO_AUTO_START, -1, null, null);
            });
            bus.call(PORTAL, DESKTOP, 'org.freedesktop.portal.FileChooser', 'OpenFile',
                new GLib.Variant('(ssa{sv})', ['', title, {
                    handle_token: new GLib.Variant('s', token),
                    multiple: new GLib.Variant('b', true),
                    directory: new GLib.Variant('b', directory),
                }]),
                new GLib.VariantType('(o)'), Gio.DBusCallFlags.NONE, -1, cancellable,
                (conn, res) => {
                    try {
                        const [handle] = conn.call_finish(res).deep_unpack();
                        if (handle !== path) resolve(null);
                    } catch (error) {
                        reject(error);
                    }
                });
        });
    } finally {
        unsubscribe();
        // disconnect must run outside the cancellable's callback.
        if (cancelId) cancellable.disconnect(cancelId);
    }
}
