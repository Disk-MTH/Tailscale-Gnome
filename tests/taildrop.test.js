// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import { archiveName, conflictingNames, makeArchive, measurePath, removeArchive } from '../lib/taildrop.js';
import { spawn } from '../lib/spawn.js';
import { assertEq, assertTrue, test } from './harness.js';

test('archives reject duplicate basenames across directories', () => {
    assertTrue(conflictingNames(['/a/test', '/b/test']));
});

const dir = GLib.dir_make_tmp('taildrop-test-XXXXXX');
const file = dir + '/-test [1]';
const link = dir + '/loop';
GLib.file_set_contents(file, 'data');
Gio.File.new_for_path(link).make_symbolic_link(dir, null);
try {
    const stats = await measurePath(dir);
    test('a directory link counts once and does not recurse', () => {
        assertEq(stats.fileCount, 2);
        assertTrue(stats.isDir);
    });

    const cancelled = new Gio.Cancellable();
    cancelled.cancel();
    const skipped = await makeArchive([file], '', archiveName(), cancelled);
    const invalid = await makeArchive([file], 'invalid password', archiveName());
    test('no plaintext fallback for invalid passwords or cancelled requests', () => {
        assertEq(invalid, null);
        assertEq(skipped, null);
    });

    if (GLib.find_program_in_path('zip') && GLib.find_program_in_path('unzip')) {
        const archive = await makeArchive([file, link], 'test123', archiveName());
        test('ZIP accepts literal names', () => assertTrue(!!archive));
        if (archive) {
            try {
                const list = await spawn(['unzip', '-Z1', archive.path]);
                const wrong = await spawn(['unzip', '-P', 'wrong', '-t', archive.path]);
                const right = await spawn(['unzip', '-P', 'test123', '-t', archive.path]);
                test('ZIP stores relative paths and requires the supplied password', () => {
                    assertEq(list.stdout.trim(), '-test [1]\nloop');
                    assertEq(wrong.ok, false);
                    assertTrue(right.ok);
                });
            } finally {
                removeArchive(archive);
            }
            test('no temporary archive left after transfer', () => {
                assertEq(GLib.file_test(archive.dir, GLib.FileTest.EXISTS), false);
            });
        }
    }
} finally {
    GLib.unlink(file);
    GLib.unlink(link);
    GLib.rmdir(dir);
}
