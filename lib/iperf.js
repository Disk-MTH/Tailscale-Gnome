// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { iperfBin, runDiagnostic } from './spawn.js';
import { connectionPath } from './tailscale-parse.js';

// Use the daemon's addresses at both ends. Never fall back to a public
// hostname, a default source address or a different device after a switch.
export function testTarget(snap, peer) {
    if (!snap.running || !peer.online || peer.isMullvad) return null;
    for (const remote of peer.ips) {
        const family = Gio.InetAddress.new_from_string(remote)?.get_family();
        if (!family) continue;
        const local = snap.selfIps.find(ip =>
            Gio.InetAddress.new_from_string(ip)?.get_family() === family);
        if (local) return { id: peer.id, local, remote };
    }
    return null;
}

export function testPath(status, { id, local, remote }) {
    if (status?.BackendState !== 'Running' ||
        !status.Self?.TailscaleIPs?.includes(local)) return null;

    for (const [key, peer] of Object.entries(status.Peer ?? {})) {
        if ((peer.ID ?? key) !== id) continue;
        if (!peer.Online || peer.ShareeNode || peer.InNetworkMap === false ||
            !peer.TailscaleIPs?.includes(remote)) return null;
        return connectionPath(peer);
    }
    return null;
}

// iperf3 reports both endpoints even in reverse mode. Use bytes actually
// received in both directions. TCP_INFO's mean RTT is in microseconds and
// is only available reliably when this machine is the sender.
export function parseIperf(stdout, reverse) {
    const { error, end } = JSON.parse(stdout);
    const bps = end?.sum_received?.bits_per_second;
    if (error || !Number.isFinite(bps) || bps <= 0)
        throw new Error('invalid-result');
    const us = end.streams?.[0]?.sender?.mean_rtt;
    return {
        mbps: bps / 1e6,
        rtt: !reverse && Number.isFinite(us) && us > 0 ? us / 1000 : null,
    };
}

// One TCP stream for five seconds in each direction, in sequence.
export async function measure(target, reverse, cancellable, readStatus, onPath) {
    const bin = iperfBin();
    if (!bin) throw new Error('missing');
    const livePath = async signal => testPath(await readStatus(signal), target);
    if (!await livePath(cancellable)) throw new Error('peer');
    if (cancellable.is_cancelled()) throw new Error('cancelled');

    const leg = new Gio.Cancellable();
    let sample = 0;
    const stop = () => {
        if (sample) GLib.Source.remove(sample);
        sample = 0;
        leg.cancel();
    };
    const cancelId = cancellable.connect(stop);
    let stopped = false;
    let reading = false;
    let peerLost = false;
    // Keep path sampling independent of the menu's dot preference and
    // normal refresh. Do not queue reads behind a slow daemon.
    sample = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
        if (!reading) {
            reading = true;
            livePath(leg).then(path => {
                if (stopped || cancellable.is_cancelled()) return;
                if (!path) {
                    peerLost = true;
                    leg.cancel();
                } else if (['direct', 'derp', 'peer-relay'].includes(path.kind)) {
                    onPath(path);
                }
            }).catch(() => {}).finally(() => { reading = false; });
        }
        return GLib.SOURCE_CONTINUE;
    });
    try {
        const stdout = await runDiagnostic([
            bin, '-c', target.remote, '-B', target.local, '-J', '-t', '5',
            '--connect-timeout', '3000', ...(reverse ? ['-R'] : []),
        ], leg, 12000);
        return parseIperf(stdout, reverse);
    } catch (e) {
        if (peerLost) throw new Error('peer', { cause: e });
        throw e;
    } finally {
        stopped = true;
        stop();
        cancellable.disconnect(cancelId);
    }
}
