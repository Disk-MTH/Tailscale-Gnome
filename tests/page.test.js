// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import { pageOf } from '../lib/menu/page.js';
import { filterExitNodes, peerEqual } from '../lib/tailscale-parse.js';
import { assertDeepEq, assertEq, test } from './harness.js';

const nodes = Array.from({ length: 538 }, (_, id) => ({
    id, hostname: `exit-${id}`, ips: [], online: true,
}));

test('paging reaches every node exactly once and bounds row count', () => {
    const { count } = pageOf(nodes, 0);
    const pages = Array.from({ length: count }, (_, i) => pageOf(nodes, i).items);
    assertEq(count, 23);
    assertEq(pages.at(-1).length, 10);
    assertDeepEq(pages.flat(), nodes);
});

test('filtering includes the final page and clamps an obsolete cursor', () => {
    const result = pageOf(filterExitNodes(nodes, 'exit-537'), 21);
    assertDeepEq(result, { page: 0, count: 1, items: [nodes[537]] });
    assertDeepEq(pageOf([], 1), { page: 0, count: 0, items: [] });
});

test('visible row inputs include path, endpoint and location, ignoring traffic alone', () => {
    const p = nodes[0];
    assertEq(peerEqual(p, { ...p, active: true }), true);
    for (const change of [{ path: { kind: 'direct' } }, { online: false },
        { location: { city: 'Paris' } }, { ips: ['100.64.0.2'] }])
        assertEq(peerEqual(p, { ...p, ...change }), false);
});

test('search index follows the snapshot even if a node keeps the same id', () => {
    const index = new WeakMap();
    const before = { ...nodes[0], location: { city: 'Montréal' } };
    const after = { ...nodes[0], location: { city: 'Paris' } };
    assertEq(filterExitNodes([before], 'montreal', index)[0], before);
    assertEq(filterExitNodes([before], 'MONT exit', index)[0], before);
    assertEq(filterExitNodes([after], 'montreal', index).length, 0);
    assertEq(filterExitNodes([after], 'paris', index)[0], after);
});
