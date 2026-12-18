// SPDX-License-Identifier: GPL-2.0-or-later

import St from 'gi://St';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { TailscaleClient } from '../tailscale-gnome@diskmth.fr/lib/tailscale.js';
import { PeerRow } from '../tailscale-gnome@diskmth.fr/lib/menu/rows.js';

const uuid = 'tailscale-gnome@diskmth.fr';

function delay(ms) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

function assert(condition, message) {
    if (!condition) throw new Error(message);
    print('PASS ' + message);
}

function actors(root) {
    return [root, ...root.get_children().flatMap(actors)];
}

function rows(menu) {
    return actors(menu.box).filter(actor => actor instanceof PeerRow && actor.visible);
}

function click(menu, label) {
    const button = actors(menu.box).find(actor => actor instanceof St.Button && actor.label === label);
    if (!button?.reactive) throw new Error('Unavailable button ' + label);
    button.emit('clicked', 1);
}

function network() {
    const Peer = {};
    for (let i = 0; i < 588; i++) {
        const exit = i >= 50;
        const name = exit ? 'exit-' + i : 'device-' + i;
        Peer[name] = {
            ID: name, HostName: name, OS: 'linux', Online: true,
            DNSName: name + (exit ? '.mullvad.ts.net.' : '.lab.ts.net.'),
            TailscaleIPs: [`100.81.${Math.floor(i / 250)}.${i % 250 + 1}`],
            ExitNodeOption: exit,
            Location: exit ? { CountryCode: 'FR', Country: 'France', City: 'Paris' } : undefined,
        };
    }
    return {
        BackendState: 'Running', Self: { ID: 'self', TailscaleIPs: ['100.64.0.1'] },
        CurrentTailnet: { Name: 'Lab' }, Peer,
    };
}

async function checkMenus(extension) {
    const client = extension._client;
    const toggle = extension._indicator._toggle;
    const state = network();
    client._stopWatch();
    client._stopTimer();
    client._localApiJson = async path => {
        let json = {};
        if (path === '/localapi/v0/status') json = state;
        if (path === '/localapi/v0/profiles/') json = [];
        return { status: 200, json };
    };
    await client.refresh();
    extension._indicator.openMenu();
    await delay(350);

    const peers = toggle._peersSubMenu.menu;
    peers.open();
    await delay(200);
    const original = rows(peers);
    assert(original.length === 24 && toggle._peersPill.text === '50/50', 'Mullvad excluded from peers');
    state.Peer['device-0'].Online = false;
    await client.refresh();
    assert(rows(peers).filter(row => original.includes(row)).length === 23, 'single peer update');
    click(peers, 'Next');
    click(peers, 'Next');
    assert(rows(peers).length === 2, 'last peer page');
    peers.close();
    await delay(250);

    const exits = toggle._exitNodeSubMenu.menu;
    exits.open();
    await delay(200);
    // Two routing actions precede the device rows.
    const first = rows(exits).slice(2);
    assert(first.length === 24, 'bounded first exit page');
    for (let i = 0; i < 22; i++) click(exits, 'Next');
    assert(rows(exits).length === 12, 'last exit page');
    const search = actors(exits.box).find(actor => actor instanceof St.Entry);
    search.grab_key_focus();
    await delay(100);
    search.set_text('missing');
    assert(rows(exits).length === 2, 'no search matches');
    search.set_text('paris exit-587');
    const match = rows(exits)[0];
    assert(rows(exits).length === 3 && match === first[0], 'search reuses the visible page');
    let target;
    client.setExitNode = async ip => {
        target = ip;
        return { ok: true };
    };
    match.activate();
    assert(target === state.Peer['exit-587'].TailscaleIPs[0], 'filtered action uses the displayed IP');
    search.set_text('');
    assert(rows(exits).length === 26, 'clearing search resets the page');
    toggle._closeAllMenus();
    await delay(350);
}

async function checkDialogs(extension) {
    const client = extension._client;
    const toggle = extension._indicator._toggle;
    toggle.openServe();
    await delay(250);
    const dialogServe = toggle._openDialog;
    assert(!!dialogServe, 'Serve opens with current profile');
    const changed = await dialogServe._onRemove({
        kind: 'https', httpsPort: 443, path: '/', target: '8080', public: false,
    });
    assert(!changed.ok && changed.message.includes('changed'), 'stale service produces feedback');
    dialogServe.close();
    await delay(300);
    const targets = [{ ip: '100.81.0.1', host: 'device-0' }];
    client.fileTargets = async () => ({ targets });
    await toggle.runSendFlow([]);
    await delay(250);
    const dialog = toggle._openDialog;
    await toggle.runSendFlow([]);
    assert(dialog && dialog === toggle._openDialog, 'single Taildrop dialog');
    const paths = Array.from({ length: 100 }, (_, i) =>
        GLib.build_filenamev([GLib.get_home_dir(), 'files', String(i)]));
    let created = 0;
    const make = dialog._makeFileRow.bind(dialog);
    dialog._makeFileRow = entry => {
        created++;
        return make(entry);
    };
    dialog._addPaths(paths);
    for (let i = 0; i < 100 && dialog._pending; i++) await delay(50);
    assert(!dialog._pending && created === 100 && dialog._files === 100, 'measure 100 files once');
    let destroyed = false;
    dialog.connect('destroy', () => { destroyed = true; });
    Main.extensionManager.disableExtension(uuid);
    await delay(300);
    assert(destroyed && !toggle._openDialog && client._cancellable.is_cancelled(),
        'disable closes the dialog and cancels client work');
}

async function enableTarget() {
    Main.extensionManager.enableExtension(uuid);
    for (let i = 0; i < 100; i++) {
        const extension = Main.extensionManager.lookup(uuid);
        if (extension?.error) throw new Error(extension.error);
        if (extension?.stateObj?._client?.snapshot.running) return extension.stateObj;
        await delay(50);
    }
    throw new Error('Extension did not reach running state');
}

async function run() {
    await delay(1800);
    Main.overview.hide();
    // Even in a local test session the real system Unix socket may be
    // accessible. Route the initial read to the stub CLI, then use fixtures.
    TailscaleClient.prototype._startWatch = () => {};
    TailscaleClient.prototype._localApiJson = async () => null;
    const extension = await enableTarget();
    await checkMenus(extension);
    await checkDialogs(extension);

    const second = await enableTarget();
    const toggle = second._indicator._toggle;
    let finish;
    second._client.fileTargets = () => new Promise(resolve => { finish = resolve; });
    const waiting = toggle.runSendFlow([]);
    Main.extensionManager.disableExtension(uuid);
    finish({ targets: [{ ip: '100.81.0.1', host: 'device-0' }] });
    await waiting;
    assert(!toggle._openDialog, 'late Taildrop targets cannot reopen a dialog');
    await delay(250);
}

export default class ShellTest extends Extension {
    enable() {
        run().then(() => print('PASS shell suite'))
            .catch(error => printerr('FAIL ' + error + '\n' + error.stack))
            .finally(() => global.context.terminate());
    }

    disable() {}
}
