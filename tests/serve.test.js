// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { publish } from '../lib/serve.js';
import { assertEq, assertTrue, test } from './harness.js';

const dir = GLib.dir_make_tmp('tailscale-serve-test-XXXXXX');
const original = GLib.getenv('PATH');
const bin = dir + '/tailscale';
const run = (script, signal = new Gio.Cancellable()) => {
    GLib.file_set_contents(bin, '#!/bin/sh\n' + script);
    GLib.chmod(bin, 0o755);
    return publish({ httpsPort: 443, target: '3000' }, { funnel: true }, [], signal);
};
try {
    GLib.setenv('PATH', dir, true);
    const denied = await run('echo "Access denied" >&2\nexit 0');
    test('publish drains stderr before declaring success', () => assertEq(denied.ok, false));

    const approval = await run('echo "Funnel is not enabled" >&2\n' +
        'echo "https://example.test/approve" >&2\nexec /bin/sleep 15');
    test('a waiting approval yields a URL without claiming a successful publish', () => {
        assertTrue(approval.notEnabled);
        assertEq(approval.url, 'https://example.test/approve');
        assertEq(approval.ok, undefined);
    });

    const signal = new Gio.Cancellable();
    const waiting = run('exec /bin/sleep 15', signal);
    signal.cancel();
    const cancelled = await waiting;
    test('disable settles an in-flight publish', () => assertTrue(cancelled.cancelled));

    const success = await run('exit 0');
    test('successful publish', () => assertTrue(success.ok));
} finally {
    GLib.setenv('PATH', original, true);
    GLib.unlink(bin);
    GLib.rmdir(dir);
}
