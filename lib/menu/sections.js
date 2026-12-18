// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// The four sub-menus the toggle rebuilds from every snapshot: routes, exit
// nodes, peers and tailnets. They live here rather than on TailscaleToggle
// so the toggle keeps to wiring the menu together and reacting to the
// client, which is the part a reviewer has to follow to check the cleanup.
//
// Each one is handed the widgets it fills and the callbacks it needs, never
// the toggle itself: the state they read (which copy buttons to offer,
// say) stays owned by the toggle, and nothing here reaches into it.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { NodeList } from './node-list.js';
import { testTarget } from '../iperf.js';
import { Notifier, Category } from '../notify.js';
import { fmt as _fmt } from '../util.js';
import {
    ICON_COPY, InfoRow, PeerRow, ToggleRow, clearSubmenuRows, copyTargetsFor,
} from './rows.js';
import { verticalBox } from '../compat.js';
import { displayName, dnsLeaf, exitNodeDisplayName, filterExitNodes, peerEqual, sortByName } from '../tailscale-parse.js';

/**
 * The dot of a peer or exit-node row while the menu shows connection
 * types: its colour, its shape and the words that go with it. null, for
 * the plain online/offline dot, while the setting is off (`view` is null)
 * or the snapshot does not carry paths yet (the read that does is on its
 * way).
 *
 * Filled means a connection is up right now, coloured by how it travels;
 * a ring means the peer is online with none up. The ring takes the direct
 * colour, idle or not yet used alike: either way the peer is reachable and
 * nothing is going on, and the hover text tells the two apart, in as few
 * words as will do.
 *
 * @param {import('../tailscale-parse.js').Path|null} path
 * @param {{colors: Object<string, string>, tip: object}|null} view
 * @returns {{color: string, hollow: boolean, label: string, tip: object}|null}
 */
function _pathDot(path, view) {
    if (!view || !path) return null;
    const dot = (color, label, hollow = false) => ({ color, hollow, label, tip: view.tip });
    switch (path.kind) {
    case 'direct':
        return dot(view.colors.direct, _('Direct'));
    case 'derp':
        return dot(view.colors.derp, _fmt(_('DERP relay (%s)'), path.region));
    case 'peer-relay':
        return dot(view.colors.peerRelay, _('Peer relay'));
    case 'idle':
        return dot(view.colors.direct, _('Idle'), true);
    case 'unused':
        return dot(view.colors.direct, _('No traffic yet'), true);
    default:
        return dot(view.colors.offline, _('Offline'));
    }
}

/**
 * How the signed-in account relates to a tailnet, read off the two names
 * the daemon already reports rather than guessed: the API exposes no role
 * field, but the shape of the tailnet name settles it.
 *
 *   - same string as the account  -> the user's own personal tailnet
 *   - another e-mail address      -> someone else's personal tailnet
 *   - a bare domain, no "@"       -> an organisation's tailnet
 *
 * One word, because it is read inside a row already headed by the account
 * it belongs to: what the reader is missing there is the membership, not
 * the word "account", which is what made the old wording ("Guest account")
 * sound like a kind of account rather than a standing on this tailnet.
 *
 * @param {{tailnet: string, account: string}} acc
 * @returns {string} e.g. "Guest"
 */
function _membership(acc) {
    const account = acc.account || '';
    const tailnet = acc.tailnet || '';
    if (!tailnet || tailnet === account) return _('Personal');
    if (tailnet.includes('@')) return _('Guest');
    return _('Organisation');
}

// The account a group of tailnets is signed in as. Nothing reactive and no
// checkmark column, like the exit node header above, but at the ordinary
// label size rather than the small one that section uses: this is the
// heading the tailnets under it are read against, not an aside.
function _accountHeader(account) {
    const header = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
    });
    header.add_child(new St.Label({
        text: account,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    return header;
}

export function renderRoutes(toggle, snap) {
    const sub = toggle.menu;
    sub.removeAll();

    // The catch-alls (0.0.0.0/0, ::/0) are dropped. Every peer that offers
    // itself as an exit node advertises them, which is technically true and
    // says nothing: the Exit node submenu already lists those peers, and
    // which one is in use. Listed here they buried the real subnets under
    // two identical lines per exit node.
    const isDefault = (cidr) => cidr === '0.0.0.0/0' || cidr === '::/0';
    const subnetRoutes = snap.advertisedRoutes.filter(
        (r) => !isDefault(r.cidr),
    );

    toggle.setChecked(snap.acceptRoutes);
    toggle.setSensitive(!!snap.canControl);
    toggle.setHasRoutes(subnetRoutes.length > 0);

    if (subnetRoutes.length > 0) {
        toggle.setPill(
            subnetRoutes.length === 1
                ? _('1 route')
                : _fmt(_('%d routes'), subnetRoutes.length),
        );
    } else {
        toggle.setPill('');
    }

    for (const route of subnetRoutes) {
        const peer = displayName(route);
        const row = new PeerRow({
            title: route.cidr,
            subtitle: peer ? _fmt(_('via %s'), peer) : '',
        });
        row.reactive = false;
        sub.addMenuItem(row);
    }
}

export function createExitNodeMenu({ submenu, pill, client, syncScrollbar }) {
    const sub = submenu.menu;
    const controls = new PopupMenu.PopupBaseMenuItem({
        style_class: 'tailscale-exit-controls',
        reactive: false,
        can_focus: false,
    });
    const fields = verticalBox({ style_class: 'tailscale-exit-fields', x_expand: true });
    const types = new St.BoxLayout({ style_class: 'tailscale-exit-types', x_expand: true });
    const tailnet = new St.Button({
        label: _('Tailnet'),
        style_class: 'button',
        can_focus: true,
        toggle_mode: true,
        x_expand: true,
    });
    const mullvad = new St.Button({
        label: 'Mullvad',
        style_class: 'button',
        can_focus: true,
        toggle_mode: true,
        x_expand: true,
    });
    types.add_child(tailnet);
    types.add_child(mullvad);
    const search = new St.Entry({
        hint_text: _('Search exit nodes'),
        accessible_name: _('Search exit nodes'),
        primary_icon: new St.Icon({ icon_name: 'system-search-symbolic', icon_size: 16 }),
        can_focus: true,
        x_expand: true,
    });
    const clear = new St.Icon({ icon_name: 'edit-clear-symbolic', icon_size: 16 });
    fields.add_child(types);
    fields.add_child(search);
    controls.add_child(fields);
    sub.addMenuItem(controls);

    // Keep the search entry and type controls alive across daemon updates.
    const results = new PopupMenu.PopupMenuSection();
    sub.addMenuItem(results);
    let snap;
    let nodes = [];
    let showMullvad;
    let updateResults;
    let context;
    let dirty = false;
    let page = 0;
    const render = () => {
        const hasMullvad = nodes.some((node) => node.isMullvad);
        const showingMullvad = hasMullvad && (showMullvad ?? nodes.every((node) => node.isMullvad));

        types.visible = hasMullvad;
        controls.visible = nodes.length > 0;
        mullvad.checked = showingMullvad;
        tailnet.checked = !showingMullvad;

        const group = nodes.filter((node) => node.isMullvad === showingMullvad);
        updateResults(group, search.text, page);
        syncScrollbar();
    };
    const filterChanged = () => {
        sub.actor.vadjustment.value = 0;
        page = 0;
        if (updateResults) render();
    };
    tailnet.connect('clicked', () => {
        showMullvad = false;
        filterChanged();
    });
    mullvad.connect('clicked', () => {
        showMullvad = true;
        filterChanged();
    });
    search.clutter_text.connect('text-changed', () => {
        search.secondary_icon = search.text ? clear : null;
        filterChanged();
    });
    search.connect('secondary-icon-clicked', () => search.set_text(''));
    sub.connect('open-state-changed', (_menu, open) => {
        if (!open) sub.actor.vadjustment.value = 0;
        else if (dirty) rebuild();
    });

    let view;
    function rebuild() {
        dirty = false;
        updateResults = createExitNodeRows(results, client, view, snap, value => {
            page = value;
            sub.actor.vadjustment.value = 0;
            syncScrollbar();
        });
        render();
    }

    return (nextSnap, nextPaths) => {
        const key = JSON.stringify([nextSnap.accountName, nextSnap.selfIps,
            nextSnap.canControl, nextSnap.autoExitNode, nextSnap.exitNodeID,
            nextSnap.allowLanAccess, nextPaths?.colors]);
        if (context === key && peerEqual(snap.currentExitNode, nextSnap.currentExitNode) &&
            snap.exitNodes.length === nextSnap.exitNodes.length &&
            snap.exitNodes.every((peer, i) => peerEqual(peer, nextSnap.exitNodes[i])))
            return;
        context = key;
        view = nextPaths;
        // Include a pinned exit that has stopped advertising its route.
        nodes = nextSnap.exitNodes;
        const node = nextSnap.currentExitNode;
        if (node && !nextSnap.autoExitNode && !nodes.some((peer) => peer.id === node.id))
            nodes = sortByName([...nodes, node]);

        const accountChanged = snap && (snap.accountName !== nextSnap.accountName ||
            snap.selfIps[0] !== nextSnap.selfIps[0]);
        snap = nextSnap;
        updateResults = null;
        dirty = true;
        updateExitPill(pill, snap);
        if (accountChanged) {
            showMullvad = undefined;
            page = 0;
            if (search.text) search.set_text('');
        }
        if (sub.isOpen) rebuild();
    };
}

function updateExitPill(pillLabel, snap) {
    const isAuto = snap.autoExitNode;
    const node = snap.currentExitNode;
    // Pill reflects the EFFECTIVE routing state, not just the
    // pref. Three failure modes to surface:
    //   - peer offline (unreachable from the tailnet)
    //   - peer online but stopped advertising itself as exit node
    //   - in auto mode, both of the above
    let pill;
    if (isAuto) {
        if (node && node.online && node.exitNodeOption)
            pill = _fmt(_('Auto (%s)'), exitNodeDisplayName(node));
        else pill = _('Auto (None)');
    } else if (node) {
        const name = exitNodeDisplayName(node);
        if (!node.online) pill = _fmt(_('Offline (%s)'), name);
        else if (!node.exitNodeOption)
            pill = _fmt(_('Disabled (%s)'), name);
        else pill = name;
    } else {
        pill = _('None');
    }
    pillLabel.text = pill;
    pillLabel.visible = true;
}

function createExitNodeRows(sub, client, paths, snap, onPage) {
    clearSubmenuRows(sub);

    const routing = new PopupMenu.PopupMenuSection();
    const divider = new PopupMenu.PopupSeparatorMenuItem();
    const list = new PopupMenu.PopupMenuSection();
    const empty = new InfoRow(_('No approved exit nodes'));
    const noMatches = new InfoRow(_('No matching exit nodes'));
    list.addMenuItem(empty);
    list.addMenuItem(noMatches);
    sub.addMenuItem(routing);
    sub.addMenuItem(divider);
    sub.addMenuItem(list);

    // Every row below drives `tailscale set --exit-node=…`, which the daemon
    // refuses without the operator. The list itself is read out of
    // `status --json`, which any local user may call, so it is still worth
    // showing: the rows are dimmed rather than dropped, and the checkmark
    // still says which node is in use. Same treatment as the LAN toggle at
    // the bottom of this submenu.
    const addNode = (menu, options) => {
        // A row moving under a stationary pointer must leave key focus on
        // the row that the user just scrolled to with the keyboard.
        const row = new PeerRow({ ...options, hover: false });
        row.setSensitive(!!snap.canControl);
        menu?.addMenuItem(row);
        return row;
    };

    const isAuto = snap.autoExitNode;
    addNode(routing, {
        title: _('None'),
        checked: !snap.exitNodeID && !isAuto,
        onClick: () => Notifier.withFeedback(
            Category.EXIT_NODE,
            _('Clearing exit node'),
            _('Exit node cleared'),
            () => client.setExitNode(''),
        ),
    });
    addNode(routing, {
        title: _('Auto'),
        checked: isAuto,
        onClick: () => Notifier.withFeedback(
            Category.EXIT_NODE,
            _('Selecting an exit node'),
            _('Exit node: auto'),
            () => client.setExitNode('auto:any'),
        ),
    });

    // Allow LAN access only matters when an exit node is active.
    if (snap.exitNodeID) {
        sub.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const lanRow = new ToggleRow(_('Allow LAN access'), (v) =>
            Notifier.withFeedback(
                Category.NETWORK,
                v ? _('Enabling LAN access') : _('Disabling LAN access'),
                v ? _('LAN access: on') : _('LAN access: off'),
                () => client.setAllowLanAccess(v),
            ),
            { hover: false },
        );
        lanRow.setChecked(snap.allowLanAccess);
        lanRow.setSensitive(!!snap.canControl);
        sub.addMenuItem(lanRow);
    }

    const exitOptions = (peer) => {
        // Use the Tailscale IP for --exit-node: hostnames can contain spaces.
        const target = peer.ips[0] || peer.dnsName;
        const isSelected = !isAuto && peer.exitNode;
        const peerName = displayName(peer);
        const location = [peer.location?.city, peer.location?.country]
            .filter(Boolean).join(', ');
        return {
            title: exitNodeDisplayName(peer),
            subtitle: [location, peer.ips[0]].filter(Boolean).join(' • '),
            online: peer.online,
            dot: _pathDot(peer.path, paths),
            checked: isSelected,
            styleClass: isSelected ? 'tailscale-exit-node-active' : '',
            onClick: () => Notifier.withFeedback(
                Category.EXIT_NODE,
                _fmt(_('Routing through %s'), peerName),
                _fmt(_('Exit node: %s'), peerName),
                () => client.setExitNode(target),
            ),
        };
    };

    const addPeer = peer => addNode(null, exitOptions(peer));
    const rows = new NodeList(list, onPage,
        (row, peer) => row.updateExit(exitOptions(peer)));
    const index = new WeakMap();
    let listFirst = false;
    return (group, query, page) => {
        const matches = filterExitNodes(group, query, index);
        rows.update(matches, addPeer, null, page);

        const filtering = !!query.trim();
        // Keep the first match just under the search box on short displays.
        if (filtering !== listFirst) {
            sub.moveMenuItem(list, filtering ? 0 : 2);
            listFirst = filtering;
        }
        empty.visible = group.length === 0;
        noMatches.visible = group.length > 0 && matches.length === 0;
        divider.visible = filtering || matches.length > 0;
    };
}

export function createPeerMenu(submenu, pill, syncScrollbar) {
    const sub = submenu.menu;
    const empty = new InfoRow(_('No peers'));
    sub.addMenuItem(empty);
    const list = new NodeList(sub, () => {
        sub.actor.vadjustment.value = 0;
        syncScrollbar();
    });
    let pending;
    const flush = () => {
        if (!pending || !sub.isOpen) return;
        pending();
        pending = null;
        syncScrollbar();
    };
    sub.connect('open-state-changed', flush);

    return (options, snap) => {
        const peers = snap.peers.filter(peer => !peer.isMullvad);
        const online = peers.filter(peer => peer.online).length;
        pill.text = peers.length ? `${online}/${peers.length}` : '';
        pill.visible = peers.length > 0;
        const key = JSON.stringify([snap.accountName, snap.running, snap.selfIps,
            snap.acceptDNS, options.copyMode, options.paths?.colors, !!options.tests]);
        pending = () => {
            empty.visible = peers.length === 0;
            list.update(peers, peer => peerRow(peer, options, snap), key);
        };
        flush();
    };
}

function peerRow(peer, { copyMode, onCopy, paths, tests }, snap) {
    const ip = peer.ips[0] ?? '';
    const name = displayName(peer);
    const target = tests && testTarget(snap, peer);
    return new PeerRow({
        title: name,
        speedTest: target ? { tip: tests.tip, start: () => tests.open(name, target) } : null,
        hover: false,
        // The IP is left out when it is already the title (a node
        // with no name), and the separator when the OS is unknown.
        subtitle: [name === ip ? '' : ip, peer.os]
            .filter(Boolean).join(' • '),
        online: peer.online,
        dot: _pathDot(peer.path, paths),
        // No onClick: copying is the copy button's job. A
        // whole row that silently copies on contact fires
        // on every stray click, including the ones aimed
        // at scrolling the list.
        onCopy: (value) => onCopy(value),
        copyIconName: ICON_COPY,
        copyTargets: copyTargetsFor({
            ip,
            name: dnsLeaf(peer),
            magicDNS: snap.acceptDNS,
            mode: copyMode,
        }),
    });
}

export function renderAccounts(
    { submenu, client, closeMenus, openHeadscaleLogin, makeOperatorRow }, snap,
) {
    const sub = submenu.menu;
    sub.removeAll();

    // What the user switches between is tailnets, not logins. One
    // account can reach several tailnets (being a guest in someone
    // else's tailnet is the ordinary case), so the tailnet is the
    // identity that distinguishes the profiles, and the account is
    // usually the same string repeated.
    const tailnetTitle = (a) => a.tailnet || a.account || '';

    const currentFromList = snap.accounts.find((a) => a.current);
    const currentLabel =
        tailnetTitle(currentFromList || {}) ||
        snap.accountName ||
        _('No tailnet');
    submenu.label.text = _fmt(
        _('Tailnet: %s'),
        currentLabel,
    );

    // Without operator (typically right after a logout, where the
    // pref went away with the discarded profile) offer the one-click
    // re-grant up front. The account rows below still work in that
    // state (the client elevates the switch itself), so this is a
    // shortcut to full control, not a prerequisite.
    //
    // Null when the menu is already showing the row at its top level,
    // which is every render except the logged-out one.
    if (!snap.canControl && makeOperatorRow)
        sub.addMenuItem(makeOperatorRow());

    if (snap.accounts.length === 0) {
        if (snap.accountName) {
            const row = new PeerRow({
                title: snap.accountName,
                checked: true,
            });
            row.reactive = false;
            sub.addMenuItem(row);
        }
    } else {
        // Grouped by the account each profile is signed in as, rather than
        // one flat list of tailnets carrying their account underneath.
        // `switch --list` returns one entry per (account, tailnet) pair, so
        // the same address shows up once per tailnet it belongs to; reading
        // that as "who am I here" is the question the rows answer, and it
        // reads far better with the account said once above its tailnets.
        //
        // The header is shown even when there is only one account, which is
        // the usual case. Leaving it out to save a line was the first cut
        // and the wrong one: the header is the only place the signed-in
        // address appears at all, so the submenu ended up naming tailnets
        // and never saying whose they were.
        const byAccount = new Map();
        for (const acc of snap.accounts) {
            const key = acc.account || '';
            if (!byAccount.has(key)) byAccount.set(key, []);
            byAccount.get(key).push(acc);
        }
        // Alphabetical at both levels, so the order holds still across
        // refreshes (`switch --list` output order is not guaranteed).
        const accounts = [...byAccount.keys()].sort((a, b) =>
            a.localeCompare(b),
        );
        for (const account of accounts) {
            // Except when the daemon reported no address to head them with,
            // where an empty line would be worse than none.
            if (account)
                sub.addMenuItem(_accountHeader(account));

            const tailnets = byAccount.get(account).sort((a, b) =>
                tailnetTitle(a).localeCompare(tailnetTitle(b)),
            );
            for (const acc of tailnets) {
                // The bare tailnet for the notifications, which are read
                // away from this menu and have no header above them.
                const label = tailnetTitle(acc);
                sub.addMenuItem(
                    new PeerRow({
                        title: _fmt(_('%s (%s)'), label, _membership(acc)),
                        checked: acc.current,
                        onClick: () => {
                            if (acc.current) return;
                            Notifier.withFeedback(
                                Category.PROFILE_SWITCH,
                                _fmt(_('Switching to %s'), label),
                                _fmt(_('Active tailnet: %s'), label),
                                () => client.switchAccount(acc.id),
                            );
                        },
                    }),
                );
            }
        }
    }

    const addActionRow = (...actions) => {
        const row = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'tailscale-bottom-row',
        });
        const box = new St.BoxLayout({
            x_expand: true,
            style_class: 'tailscale-bottom-buttons',
        });
        row.add_child(box);

        for (const [label, action] of actions) {
            const button = new St.Button({
                label,
                can_focus: true,
                x_expand: true,
                style_class: 'button',
            });
            button.connect('clicked', action);
            box.add_child(button);
        }
        sub.addMenuItem(row);
    };

    sub.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    addActionRow(['Tailscale', () => {
        closeMenus();
        Notifier.withFeedback(
            Category.ACCOUNT,
            _('Opening Tailscale login'),
            _('Login flow started'),
            () => client.login(),
        );
    }], ['Headscale', openHeadscaleLogin]);

    if (snap.loggedOut) return;
    sub.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    addActionRow([_('Logout'), () => {
        closeMenus();
        Notifier.withFeedback(
            Category.ACCOUNT,
            _('Logging out'),
            _('Logged out'),
            () => client.logout(),
        );
    }]);
}
