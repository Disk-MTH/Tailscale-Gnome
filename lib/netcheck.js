// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import { runDiagnostic, TAILSCALE_BIN } from './spawn.js';

// netcheck JSON is not a stable API. An absent field or a null opt.Bool
// means unknown. Keep public IPs, port numbers and the raw report out of
// the UI and logs.
export function parseNetcheck(report, map = null) {
    const keys = ['UDP', 'IPv4', 'IPv6', 'MappingVariesByDestIP', 'UPnP',
        'PMP', 'PCP', 'CaptivePortal'];
    const flags = {};
    for (const key of keys)
        flags[key] = typeof report?.[key] === 'boolean' ? report[key] : null;
    if (Object.values(flags).every(value => value === null))
        throw new Error('invalid-result');

    // The local daemon knows the region names, including custom Headscale
    // relays. RegionLatency values are Go time.Duration in nanoseconds.
    const id = report.PreferredDERP;
    const ns = report.RegionLatency?.[id];
    const region = map?.Regions?.[id];
    const nearest = Number.isInteger(id) && id > 0 && Number.isFinite(ns) && ns > 0
        ? { name: region?.RegionName || region?.RegionCode || ('#' + id), ms: ns / 1e6 }
        : null;
    return { flags, nearest };
}

export async function netcheck(cancellable) {
    const report = JSON.parse(await runDiagnostic(
        [TAILSCALE_BIN, 'netcheck', '--format=json'], cancellable, 20000));
    let map = null;
    if (report?.PreferredDERP > 0) {
        try {
            map = JSON.parse(await runDiagnostic(
                [TAILSCALE_BIN, 'debug', 'derp-map'], cancellable, 3000));
        } catch {
            // Access to the map is optional. Still show the region ID.
        }
    }
    return parseNetcheck(report, map);
}
