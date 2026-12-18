// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import { readLines, spawnStreaming, tailscaleBin } from './spawn.js';
import { funnelMount, serveClash } from './tailscale-parse.js';

const PUBLISH_TIMEOUT_SECONDS = 10;

/**
 * The arguments, after `tailscale`, that share one service: on the
 * internet with Funnel, within the tailnet with Serve. Exported for the
 * tests.
 *
 * One line per kind, so each command reads as it runs. `--bg` returns as
 * soon as the entry is in the serve config, `--yes` answers the CLI's own
 * confirmation prompt. A web entry takes a mount (`--set-path`, left out
 * for the root, which is the CLI's default); a TCP one an optional PROXY
 * protocol version instead.
 *
 * @param {{kind?: string, httpsPort: number, target: string|number,
 *          path?: string, proxyProtocol?: number}} spec
 * @param {{funnel?: boolean}} [opts]
 * @returns {string[]}
 */
export function serveArgs(spec, { funnel = false } = {}) {
    const command = funnel ? 'funnel' : 'serve';
    const port = spec.httpsPort;
    const target = String(spec.target);
    const mount = funnelMount(spec.path);
    const setPath = mount === '/' ? [] : [`--set-path=${mount}`];
    const proxy = spec.proxyProtocol
        ? [`--proxy-protocol=${spec.proxyProtocol}`] : [];
    switch (spec.kind ?? 'https') {
    case 'https':
        return [command, '--bg', '--yes', `--https=${port}`, ...setPath, target];
    case 'http':
        return [command, '--bg', '--yes', `--http=${port}`, ...setPath, target];
    case 'tcp':
        return [command, '--bg', '--yes', `--tcp=${port}`, ...proxy, target];
    case 'tls-tcp':
        return [command, '--bg', '--yes', `--tls-terminated-tcp=${port}`, ...proxy, target];
    default:
        throw new Error(`unknown ${command} kind: ${spec.kind}`);
    }
}

/**
 * The arguments, after `tailscale`, that take exactly one entry down.
 * Exported for the tests.
 *
 * A web entry is named by its mount as well as its port: without
 * --set-path the CLI removes every mount on the port at once. An entry of
 * a kind this file does not know is taken for HTTPS, the CLI's default.
 *
 * @param {{kind?: string, httpsPort: number, path?: string}} entry a
 *   snapshot entry
 * @param {{funnel?: boolean}} [opts]
 * @returns {string[]}
 */
export function serveOffArgs(entry, { funnel = false } = {}) {
    const command = funnel ? 'funnel' : 'serve';
    const port = entry.httpsPort;
    const mount = funnelMount(entry.path);
    switch (entry.kind) {
    case 'http':
        return [command, `--http=${port}`, `--set-path=${mount}`, 'off'];
    case 'tcp':
        return [command, `--tcp=${port}`, 'off'];
    case 'tls-tcp':
        return [command, `--tls-terminated-tcp=${port}`, 'off'];
    default:
        return [command, `--https=${port}`, `--set-path=${mount}`, 'off'];
    }
}

// Both output streams must drain before interpreting a quick exit.
// A blocked command, however, must resolve as soon as the approval URL
// arrives. All exit paths share the same teardown, including disable().
export async function publish(spec, { funnel }, entries, cancellable) {
    if (cancellable.is_cancelled()) return { ok: false, cancelled: true };
    const clash = serveClash(entries, { ...spec, public: funnel });
    if (clash) {
        const port = spec.httpsPort;
        let message = `Port ${port} is already in use.`;
        if (!!clash.public !== funnel) {
            message = clash.public
                ? `Port ${port} is published with Funnel, remove it first.`
                : `Port ${port} is shared with Serve, remove it first.`;
        } else if (spec.kind === 'https' || spec.kind === 'http') {
            message = `Port ${port} already serves this path, remove it first.`;
        }
        return { ok: false, message };
    }
    const bin = tailscaleBin();
    if (!bin) return { ok: false, message: 'tailscale: not found in PATH' };
    let proc;
    try {
        proc = spawnStreaming([bin, ...serveArgs(spec, { funnel })]);
    } catch (e) {
        return { ok: false, message: e.message };
    }

    let id;
    try {
        return await new Promise(resolve => {
            let finished = false;
            let timer = 0;
            const finish = result => {
                if (finished) return;
                finished = true;
                if (timer) GLib.Source.remove(timer);
                proc.force_exit();
                resolve(result);
            };
            id = cancellable.connect(() => finish({ ok: false, cancelled: true }));
            timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, PUBLISH_TIMEOUT_SECONDS, () => {
                timer = 0;
                finish({ ok: false, message: `${funnel ? 'Funnel' : 'Serve'} command timed out.` });
                return GLib.SOURCE_REMOVE;
            });
            let needsApproval = false;
            let denied = false;
            let code = null;
            let streams = 2;
            const first = ['', ''];
            const check = () => {
                if (finished || code === null || streams) return;
                if (denied)
                    finish({ ok: false, message: 'Access denied. Operator may not be set.' });
                else if (code !== 0)
                    finish({ ok: false, message: first[0] || first[1] || `exit ${code}` });
                else
                    finish({ ok: true });
            };
            const collect = index => line => {
                if (finished) return false;
                first[index] ||= line.trim().slice(0, 512);
                denied ||= /access denied/i.test(line);
                needsApproval ||= /is not enabled/i.test(line);
                if (needsApproval) {
                    const url = line.match(/https?:\/\/\S+/)?.[0];
                    if (url) finish({ notEnabled: true, url });
                }
                return !finished;
            };
            const done = () => {
                streams--;
                check();
            };
            readLines(proc.get_stderr_pipe(), cancellable, collect(0), done);
            readLines(proc.get_stdout_pipe(), cancellable, collect(1), done);
            proc.wait_async(cancellable, (child, res) => {
                try {
                    child.wait_finish(res);
                    code = child.get_if_exited() ? child.get_exit_status() : -1;
                } catch {
                    code = -1;
                }
                check();
            });
        });
    } finally {
        if (id) cancellable.disconnect(id);
    }
}
