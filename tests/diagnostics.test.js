// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { suite, test, assertDeepEq, assertEq, assertTrue } from './harness.js';
import { measure, parseIperf, testPath, testTarget } from '../lib/iperf.js';
import { parseNetcheck } from '../lib/netcheck.js';
import { iperfBin, runDiagnostic } from '../lib/spawn.js';

const local = '100.64.0.1';
const remote = '100.64.0.2';
const snap = { running: true, selfIps: [local] };
const peer = { online: true, id: 'n1', ips: ['fd7a::2', remote] };
const target = { id: 'n1', local, remote };
const status = {
    BackendState: 'Running', Self: { TailscaleIPs: [local] },
    Peer: { key: {
        ID: 'n1', Online: true, Active: true, TailscaleIPs: [remote], Relay: 'fra',
    } },
};
const output = JSON.stringify({ end: {
    sum_received: { bits_per_second: 12500000 },
    sum_sent: { bits_per_second: 16000000 },
    streams: [{ sender: { mean_rtt: 5321 } }],
} });

function fails(fn, message) {
    try {
        fn();
    } catch (e) {
        if (message) assertEq(e.message, message);
        return;
    }
    throw new Error('expected failure');
}

function settle(promise) {
    let done = false;
    let result, failure;
    promise.then(value => { result = value; }, e => { failure = e; })
        .finally(() => { done = true; });
    while (!done) GLib.MainContext.default().iteration(true);
    if (failure) throw failure;
    return result;
}

suite('peer speed test', () => {
    test('matches address families, including IPv6-only tailnets', () => {
        assertDeepEq(testTarget(snap, peer), target);
        assertDeepEq(testTarget({ ...snap, selfIps: ['fd7a::1'] }, peer),
            { id: 'n1', local: 'fd7a::1', remote: 'fd7a::2' });
        assertEq(testTarget(snap, { ...peer, ips: ['fd7a::2', 'nas', '--help'] }), null);
    });
    test('never offers an offline or Mullvad target', () => {
        assertEq(testTarget({ ...snap, running: false }, peer), null);
        assertEq(testTarget(snap, { ...peer, online: false }), null);
        assertEq(testTarget(snap, { ...peer, isMullvad: true }), null);
    });
    test('rechecks both endpoints and the node ID', () => {
        assertDeepEq(testPath(status, target), { kind: 'derp', region: 'fra' });
        for (const field of ['local', 'remote', 'id'])
            assertEq(testPath(status, { ...target, [field]: 'changed' }), null);
        assertEq(testPath({ ...status, BackendState: 'Stopped' }, target), null);
        assertEq(testPath(null, target), null);
    });
    test('uses the receiver rate in each direction and local sender RTT only', () => {
        assertDeepEq(parseIperf(output, false), { mbps: 12.5, rtt: 5.321 });
        assertDeepEq(parseIperf(output, true), { mbps: 12.5, rtt: null });
    });
    test('rejects errors and incomplete results instead of showing zero', () => {
        for (const json of ['{', '{}', '{"error":"busy"}',
            '{"end":{"sum_received":{"bits_per_second":0}}}'])
            fails(() => parseIperf(json, false));
    });
    test('optional binary, exact client arguments, no server or elevated command', () => {
        const path = GLib.getenv('PATH');
        const dir = GLib.dir_make_tmp('tailscale-iperf-test-XXXXXX');
        const stub = dir + '/iperf3';
        const run = reverse => settle(measure(target, reverse, new Gio.Cancellable(),
            async () => status, () => {}));
        GLib.setenv('PATH', dir, true);
        try {
            assertEq(iperfBin(), null);
            fails(() => run(false), 'missing');
            const args = `-c ${remote} -B ${local} -J -t 5 --connect-timeout 3000`;
            for (const reverse of [false, true]) {
                GLib.file_set_contents(stub, `#!/bin/sh
[ "$*" = "${args}${reverse ? ' -R' : ''}" ] || exit 1
echo '${output}'
`);
                GLib.chmod(stub, 0o755);
                assertEq(run(reverse).mbps, 12.5);
            }
        } finally {
            GLib.setenv('PATH', path, true);
            GLib.unlink(stub);
            GLib.rmdir(dir);
        }
    });
    test('bounds a stalled command and honours cancellation', () => {
        const c = new Gio.Cancellable();
        fails(() => settle(runDiagnostic(['sleep', '5'], c, 50)), 'timeout');
        c.cancel();
        fails(() => settle(runDiagnostic(['sleep', '5'], c, 50)), 'cancelled');
    });
});

suite('netcheck', () => {
    test('preserves unknown flags and omits addresses', () => {
        const { flags, nearest } = parseNetcheck({
            UDP: true, IPv4: true, IPv6: false, UPnP: null, GlobalV4: '192.0.2.1:42',
            MappingVariesByDestIP: false, PCP: true, CaptivePortal: null,
        });
        assertDeepEq(flags, {
            UDP: true, IPv4: true, IPv6: false, MappingVariesByDestIP: false,
            UPnP: null, PMP: null, PCP: true, CaptivePortal: null,
        });
        assertEq(nearest, null);
    });
    test('resolves custom DERP names and converts nanoseconds to ms', () => {
        const report = { UDP: false, PreferredDERP: 77, RegionLatency: { 77: 15430000 } };
        const map = { Regions: { 77: { RegionName: 'Private relay' } } };
        assertDeepEq(parseNetcheck(report, map).nearest, { name: 'Private relay', ms: 15.43 });
        assertEq(parseNetcheck(report).nearest.name, '#77');
        assertEq(parseNetcheck({ ...report, RegionLatency: {} }).nearest, null);
    });
    test('fails cleanly on unsupported reports', () => {
        fails(() => parseNetcheck({}), 'invalid-result');
        fails(() => parseNetcheck(null), 'invalid-result');
        assertTrue(parseNetcheck({ UDP: false }).flags.IPv6 === null);
    });
});
