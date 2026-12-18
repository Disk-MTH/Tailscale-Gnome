// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { spawnInDir } from './spawn.js';

/**
 * Whether a password can safely be handed to `zip`.
 *
 * The passphrase travels in ZIPOPT rather than argv, because /proc's
 * cmdline is world-readable while environ is not: a password on the
 * command line would be visible to every local user for as long as the
 * archive takes to build. zip parses ZIPOPT by splitting on whitespace,
 * so a password containing any is the one thing that cannot be carried
 * this way, and silently falling back to argv would trade the user's
 * secret for their convenience without telling them.
 *
 * @param {string} password
 * @returns {boolean}
 */
export function isUsablePassword(password) {
    return password.length > 0 && !/\s/.test(password);
}

function _queryInfo(file, cancellable) {
    return new Promise((resolve) => {
        file.query_info_async(
            'standard::type,standard::size,standard::is-symlink',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_LOW, cancellable,
            (f, res) => {
                try {
                    resolve(f.query_info_finish(res));
                } catch {
                    resolve(null);  // vanished, or not ours to read
                }
            });
    });
}

function _enumerate(dir, cancellable) {
    return new Promise((resolve) => {
        dir.enumerate_children_async(
            'standard::name,standard::type,standard::size,standard::is-symlink',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_LOW, cancellable,
            (d, res) => {
                try {
                    resolve(d.enumerate_children_finish(res));
                } catch {
                    resolve(null);
                }
            });
    });
}

function _nextFiles(enumerator, cancellable) {
    return new Promise((resolve) => {
        enumerator.next_files_async(
            64, GLib.PRIORITY_LOW, cancellable,
            (e, res) => {
                try {
                    resolve(e.next_files_finish(res));
                } catch {
                    resolve([]);
                }
            });
    });
}

/**
 * Weigh one selected path: the bytes it would put on the wire, and whether
 * it holds anything worth sending at all.
 *
 * Both facts come from a single walk because the dialog needs them
 * together: an empty folder must not enable Send, and its size line must
 * not read as if it would. Every step is async at low priority: a deep
 * tree measured synchronously would stall the compositor, and this runs
 * while the user is still looking at the dialog.
 *
 * Symlinks are counted at their own (tiny) size and never followed, so a
 * loop cannot hang the walk and a link into / cannot silently make the
 * selection look enormous.
 *
 * @param {string} path absolute file or directory
 * @param {Gio.Cancellable|null} cancellable
 * @returns {Promise<{isDir: boolean, size: number, fileCount: number}>}
 */
export async function measurePath(path, cancellable = null) {
    const root = Gio.File.new_for_path(path);
    const info = await _queryInfo(root, cancellable);
    if (!info)
        return { isDir: false, size: 0, fileCount: 0 };
    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
        return { isDir: false, size: info.get_size(), fileCount: 1 };

    let size = 0;
    let fileCount = 0;
    // Explicit stack rather than recursion: the depth of a user's folder is
    // not something to trust a JS call stack with.
    const pending = [root];
    while (pending.length > 0 && !cancellable?.is_cancelled()) {
        const dir = pending.pop();
        const enumerator = await _enumerate(dir, cancellable);
        if (!enumerator) continue;
        try {
            for (;;) {
                const batch = await _nextFiles(enumerator, cancellable);
                if (!batch || batch.length === 0) break;
                for (const child of batch) {
                    if (child.get_file_type() === Gio.FileType.DIRECTORY &&
                        !child.get_is_symlink()) {
                        pending.push(dir.get_child(child.get_name()));
                    } else {
                        size += child.get_size();
                        fileCount++;
                    }
                }
            }
        } finally {
            enumerator.close_async(GLib.PRIORITY_LOW, null, (obj, res) => {
                try { obj.close_finish(res); } catch { /* already closed */ }
            });
        }
    }
    return { isDir: true, size, fileCount };
}

// Name for a Taildrop archive: a timestamp, and nothing else. Naming it
// after the first entry made every archive look like that one file, which
// is misleading when it holds four unrelated things and unhelpful on the
// receiving end, where several such sends pile up in one folder. A
// timestamp sorts, never collides within a second, and says what it is.
export function archiveName() {
    const stamp = GLib.DateTime.new_now_local().format('%Y%m%d-%H%M%S');
    return `taildrop-${stamp}.zip`;
}

// Keep unrelated parent paths private. Never silently replace an entry
// from another directory that happens to have the same basename.
export function conflictingNames(paths) {
    return new Set(paths.map(p => GLib.path_get_basename(p))).size !== paths.length;
}

export function removeArchive({ path, dir }) {
    // The directory is private. Delete only our own output, never recurse.
    GLib.unlink(path);
    GLib.rmdir(dir);
}

async function addEntries(archive, cwd, names, password, cancellable) {
    if (cancellable?.is_cancelled()) return false;
    // -MM fails on missing inputs, -y stores links without following
    // them, -nw disables zip's own wildcard expansion. Clear inherited
    // defaults even for unencrypted archives.
    const proc = spawnInDir(
        ['zip', '-q', '-r', '-MM', '-y', '-nw', archive, '--', ...names],
        { cwd, env: { ZIPOPT: password ? `-P${password}` : '', ZIP: '' } });
    const id = cancellable?.connect(() => proc.force_exit());
    try {
        // Wait for actual exit before removing the output on cancellation.
        return await new Promise(resolve => {
            proc.wait_check_async(null, (obj, res) => {
                try { resolve(obj.wait_check_finish(res)); }
                catch { resolve(false); }
            });
        });
    } finally {
        if (id) cancellable.disconnect(id);
    }
}

export async function makeArchive(paths, password, name, cancellable = null) {
    if (!paths.length || conflictingNames(paths) || name !== GLib.path_get_basename(name) ||
        !name.endsWith('.zip') || (password && !isUsablePassword(password)))
        return null;
    const groups = new Map();
    for (const path of paths) {
        const cwd = GLib.path_get_dirname(path);
        if (!groups.has(cwd)) groups.set(cwd, []);
        groups.get(cwd).push(`./${GLib.path_get_basename(path)}`);
    }

    let archive;
    try {
        const dir = GLib.dir_make_tmp('tailscale-taildrop-XXXXXX');
        archive = { dir, path: GLib.build_filenamev([dir, name]) };
        for (const [cwd, names] of groups) {
            if (!await addEntries(archive.path, cwd, names, password, cancellable))
                throw new Error('zip failed');
        }
        return archive;
    } catch {
        if (archive) removeArchive(archive);
        return null;
    }
}
