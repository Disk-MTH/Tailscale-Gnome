// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// Bound the number of Shell actors independently of tailnet size. Filtering
// precedes pagination. A live update can shrink the list under the user.
export function pageOf(items, index, size = 24) {
    const count = Math.ceil(items.length / size);
    const page = Math.max(0, Math.min(index, count - 1));
    const start = page * size;
    return { page, count, items: items.slice(start, start + size) };
}
