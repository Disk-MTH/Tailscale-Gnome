// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { pickFiles } from '../lib/file-picker.js';
import { test, assertEq, assertDeepEq } from './harness.js';

function fixture() {
    const signal = new Gio.Cancellable();
    const bus = {
        calls: [],
        removed: [],
        get_unique_name: () => ':1.23',
        signal_subscribe(_name, _interface, _member, path, _arg, _flags, callback) {
            this.path = path;
            this.reply = uris => callback(this, null, path, null, null,
                new GLib.Variant('(ua{sv})', [0, { uris: new GLib.Variant('as', uris) }]));
            return 7;
        },
        signal_unsubscribe(id) { this.removed.push(id); },
        call(_name, path, _interface, action, args, _type, _flags, _timeout, _cancel, callback) {
            this.calls.push([action, path]);
            if (action === 'OpenFile') {
                this.options = args.recursiveUnpack()[2];
                this.opened = () => callback(this, null);
            }
        },
        call_finish() { return new GLib.Variant('(o)', [this.path]); },
    };
    return { bus, signal };
}

{
    const { bus, signal } = fixture();
    const request = pickFiles('Folders', true, signal, bus);
    bus.reply(['file:///tmp/test%20folder', 'https://example.test/']);
    bus.opened();
    const result = await request;
    signal.cancel();
    test('portal accepts a fast response and returns local paths only', () => {
        assertDeepEq(result, ['/tmp/test folder']);
        assertEq(bus.options.directory, true);
        assertEq(bus.options.multiple, true);
        assertDeepEq(bus.removed, [7]);
        assertEq(bus.calls.length, 1);
    });
}

for (const opened of [true, false]) {
    const { bus, signal } = fixture();
    const request = pickFiles('Files', false, signal, bus);
    if (opened) bus.opened();
    signal.cancel();
    const removed = [...bus.removed];
    if (!opened) bus.opened();
    bus.reply(['file:///tmp/late']);
    const result = await request;
    test('portal cancellation closes the specific request, opened=' + opened, () => {
        assertEq(result, null);
        assertDeepEq(removed, [7]);
        assertDeepEq(bus.removed, [7]);
        assertDeepEq(bus.calls[1], ['Close', bus.path]);
        assertEq(bus.path, '/org/freedesktop/portal/desktop/request/1_23/' + bus.options.handle_token);
    });
}
