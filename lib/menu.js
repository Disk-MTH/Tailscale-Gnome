// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// QuickMenuToggle for Tailscale. The whole menu is rebuilt from the
// client's snapshot on every 'state-changed'. The body toggle uses
// toggleMode: true so `this.checked` flips synchronously on click; the
// next poll snaps it back if the action couldn't actually run.
//
// The rows it is built from live in ./menu/rows.js, and the dialogs it
// opens own their whole feature in ./menu/send-dialog.js (Taildrop) and
// ./menu/publish-dialog.js (Funnel and Serve).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Notifier, Category } from './notify.js';
import { backendStatus, displayName, dnsLeaf } from './tailscale-parse.js';
import {
    fmt as _fmt, gicon as _gicon, showInFileManager as _showInFileManager,
} from './util.js';
import {
    HoverTip, ICON_ACTIVE, ICON_COPY, ICON_DISABLED, RoutesSubToggle, SelfRow,
    ToggleRow, copyTargetsFor, decorateWithPill, scrollWhenLong,
} from './menu/rows.js';
import { SendFileDialog } from './menu/send-dialog.js';
import { archiveName, conflictingNames, makeArchive, removeArchive } from './taildrop.js';
import { PublishDialog, entryPorts } from './menu/publish-dialog.js';
import { iperfBin } from './spawn.js';
import { SpeedTestDialog } from './menu/speed-test-dialog.js';
import { HeadscaleLoginDialog } from './menu/login-dialog.js';
import {
    createExitNodeMenu, renderAccounts, renderPeers, renderRoutes,
} from './menu/sections.js';

const TAILSCALE_ADMIN_URL = 'https://login.tailscale.com/admin/machines';

// The dot colours of `peer-connection-status`, one key per colour, with the
// schema's defaults. Checked against a #rrggbb literal before they reach an
// inline style, as the panel icon's colours are: a value edited by hand in
// dconf is otherwise free to carry arbitrary CSS into the menu.
const PATH_COLORS = {
    direct:    ['peer-color-direct', '#66d68a'],
    derp:      ['peer-color-derp', '#e6b800'],
    peerRelay: ['peer-color-peer-relay', '#62a0ea'],
    offline:   ['peer-color-offline', '#888888'],
};

function _pathColors(settings) {
    const colors = {};
    for (const [state, [key, fallback]] of Object.entries(PATH_COLORS)) {
        const value = settings.get_string(key);
        colors[state] = /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
    }
    return colors;
}


export function openAdminPanel() {
    try {
        Gio.AppInfo.launch_default_for_uri(TAILSCALE_ADMIN_URL, null);
    } catch {
        Notifier.notify({
            category: Category.ERRORS,
            level: 'error',
            message: _fmt(_('Could not open %s'), TAILSCALE_ADMIN_URL),
        });
    }
}

// The user-facing half of backendStatus(). Two states, two sentences, and
// nowhere else that gets to word them.
function backendMessage(status) {
    return status === 'not-installed'
        ? _('Tailscale is not installed')
        : _('Tailscale is not running');
}

/**
 * The gate for everything that reaches past the menu: the keybindings and
 * the Nautilus D-Bus method. A hidden arrow stops nothing that does not go
 * through the arrow.
 *
 * @param {object} snap the client's current snapshot
 * @param {string} category one of Category, for the refusal
 * @returns {boolean} true when the caller may proceed
 */
export function requireBackend(snap, category) {
    const status = backendStatus(snap);
    if (status === 'ready') return true;
    Notifier.notify({
        category,
        level: 'error',
        message: backendMessage(status),
    });
    return false;
}

// This project's status vocabulary: what the Quick Settings pill shows for
// a snapshot that isn't cleanly "running". Exported so extension.js's
// watcher-messages table can reuse it for the connection-ended notification
// (a Starting phase that resolved to something other than Running) instead
// of duplicating these five lines and letting the two drift apart.
export function statusText(snap) {
    // Ahead of everything else: neither of these two is a thing you wait
    // out, and neither resolves itself.
    const status = backendStatus(snap);
    if (status !== 'ready') return backendMessage(status);
    if (snap.loggedOut) return _('Logged out');
    if (snap.backendState === 'NeedsLogin') return _('Login required');
    if (snap.running) return snap.accountName || _('Connected');
    return _('Disconnected');
}

/**
 * Why the connection cannot be switched right now, or null when it can.
 *
 * On/off only makes sense once there is BOTH an operator (canControl) and an
 * authenticated account: without the operator every CLI call hits "access
 * denied", and without an account "up" starts an unwanted login flow that
 * wipes prefs.
 *
 * The Quick Settings switch and the keybinding both ask this and answer it
 * differently, since the switch can put itself back and open the menu it
 * lives in while the keybinding has neither. What they must not do is
 * disagree on the diagnosis, which is why the order lives here rather than
 * twice. Logged out outranks operator-missing: login restores the operator
 * pref by itself, so prompting first would only add an elevation.
 *
 * @param {object} snap the client's current snapshot
 * @returns {'needs-login'|'needs-operator'|'not-settled'|null}
 */
export function connectionBlocker(snap) {
    if (snap.loggedOut || snap.backendState === 'NeedsLogin') return 'needs-login';
    if (!snap.canControl) return 'needs-operator';
    if (snap.backendState === 'NoState') return 'not-settled';
    return null;
}

/**
 * Connect or disconnect, with the feedback notification that names it.
 *
 * @param {object} client the TailscaleClient to drive
 * @param {boolean} wanted the state the user just asked for
 */
export function setConnection(client, wanted) {
    if (wanted) {
        Notifier.withFeedback(
            Category.CONNECTION,
            _('Connecting Tailscale'),
            _('Tailscale connected'),
            () => client.up(),
        );
    } else {
        Notifier.withFeedback(
            Category.CONNECTION,
            _('Disconnecting Tailscale'),
            _('Tailscale disconnected'),
            () => client.down(),
        );
    }
}

export const TailscaleToggle = GObject.registerClass(
    class TailscaleToggle extends QuickSettings.QuickMenuToggle {
        _init({ extension, client }) {
            super._init({
                title: 'Tailscale',
                subtitle: _('Loading…'),
                gicon: _gicon(extension, ICON_DISABLED),
                toggleMode: true,
            });

            this._extension = extension;
            this._client = client;
            this._settings = extension.getSettings();
            this._lifetime = new Gio.Cancellable();
            this._portalSubId = 0;
            this._openDialog = null;
            // The Funnels dialog stays up across adds and removes, so it
            // is held separately from _openDialog: _render feeds it every
            // snapshot for as long as it is on screen.
            this._funnelsDialog = null;
            // The same for Serve, which is the same dialog in its other mode.
            this._serveDialog = null;
            // Submenus whose rebuild is owed but was put off, by name, each
            // with the render that would bring it up to date; see
            // _renderSection(). And the ones that have been built at all.
            this._staleSections = new Map();
            this._builtSections = new Set();
            // The hover text of the connection-type dots, one for the
            // whole menu; see HoverTip.
            this._hoverTip = new HoverTip();

            this.connectObject('clicked', () => this._onUserClick(), this);

            // Two things ride on the menu opening. The submenus a closed
            // menu put off rebuilding catch up (see _renderSection), and a
            // full refresh is asked for: the poll behind the panel
            // icon skips the profile list and the serve config, since
            // neither is visible with the menu shut. This is the moment
            // they become visible, and the rows render from the last
            // snapshot meanwhile, so the answer lands under an already
            // populated menu rather than an empty one.
            //
            // A third rides on it both ways: connection types are only
            // kept current while someone can see them (see
            // _syncPathWatch()).
            this._menuStateId = this.menu.connect(
                'open-state-changed', (_m, isOpen) => {
                    this._syncPathWatch();
                    if (!isOpen) {
                        this._hoverTip.hide();
                        return;
                    }
                    // Package changes do not emit a Tailscale or settings
                    // event. Update stale buttons on the next open.
                    if (this._settings.get_boolean('peer-speed-test') &&
                        this._hasIperf !== !!iperfBin())
                        this._render(this._client.snapshot);
                    this._flushSections();
                    this._client.refresh().catch(() => {});
                });

            // Re-render when the Taildrop accept toggle is changed elsewhere
            // (prefs dialog, dconf-editor). Availability is not watched here
            // any more: it rides on the snapshot, so a grant or a revocation
            // arrives through 'state-changed' like everything else.
            this._settings.connectObject(
                'changed::taildrop-accept',
                () => this._render(this._client.snapshot),
                // Optional actions on peer and device rows.
                'changed::peer-speed-test',
                () => this._render(this._client.snapshot),
                'changed::copy-buttons',
                () => this._render(this._client.snapshot),
                // Connection types on the peer dots, and their colours.
                'changed::peer-connection-status', () => {
                    this._syncPathWatch();
                    this._render(this._client.snapshot);
                },
                ...Object.values(PATH_COLORS).flatMap(([key]) => [
                    `changed::${key}`,
                    () => this._render(this._client.snapshot),
                ]),
                this,
            );
            // Before the client's first read, so that one already carries
            // the paths when the setting is on.
            this._syncPathWatch();

            this._client.connectObject(
                'state-changed', (_c, snap) => this._render(snap),
                'error', (_c, msg) => Notifier.notify({
                    category: Category.ERRORS,
                    level: 'error',
                    message: msg,
                    spontaneous: true,
                }),
                // Category travels with the signal now (see tailscale.js):
                // notify-info carries heterogeneous messages (login, funnel,
                // Taildrop transfers, …) and each must be governed by the
                // switch its Preferences wording actually promises, not by
                // one hardcoded category for all of them.
                'notify-info', (_c, msg, category) => Notifier.notify({
                    category,
                    level: 'success',
                    message: msg,
                    spontaneous: true,
                }),
                'file-received', (_c, path, size) =>
                    this._notifyFileReceived(path, size),
                this,
            );

            this.menu.setHeader(_gicon(extension, ICON_DISABLED), 'Tailscale');

            this._buildMenu();
            this._render(this._client.snapshot);
        }

        /* --------------------------- menu skeleton ------------------------ */

        _buildMenu() {
            // Operator-not-set row: label + one-click "Set operator" button
            // that runs `pkexec tailscale set --operator=$USER`. The user
            // gets a polkit password prompt instead of having to copy a
            // command into a terminal.
            this._operatorRow = this._makeOperatorRow();
            this._operatorRow.visible = false;
            this.menu.addMenuItem(this._operatorRow);

            this._selfRow = new SelfRow();
            this.menu.addMenuItem(this._selfRow);

            this._accountsSubMenu = new PopupMenu.PopupSubMenuMenuItem(
                _('Tailnet'),
                true,
            );
            this.menu.addMenuItem(this._accountsSubMenu);

            this._sep1 = new PopupMenu.PopupSeparatorMenuItem();
            this.menu.addMenuItem(this._sep1);

            this._peersSubMenu = new PopupMenu.PopupSubMenuMenuItem(
                _('Peers'),
                true,
            );
            this._peersPill = decorateWithPill(this._peersSubMenu);
            this._syncPeersScroll = scrollWhenLong(this._peersSubMenu);
            this.menu.addMenuItem(this._peersSubMenu);

            this._exitNodeSubMenu = new PopupMenu.PopupSubMenuMenuItem(
                _('Exit node'),
                true,
            );
            // No warning glyph here: the pill already spells the state out
            // in words ("Auto (None)", "Offline (…)"), and the panel
            // indicator carries the same signal for anyone not looking at
            // the menu. Two glyphs for one fact was one too many.
            this._exitNodePill = decorateWithPill(this._exitNodeSubMenu);
            this._renderExitNodes = createExitNodeMenu({
                submenu: this._exitNodeSubMenu,
                pill: this._exitNodePill,
                client: this._client,
                syncScrollbar: scrollWhenLong(this._exitNodeSubMenu),
            });
            this.menu.addMenuItem(this._exitNodeSubMenu);

            this._sep2 = new PopupMenu.PopupSeparatorMenuItem();
            this.menu.addMenuItem(this._sep2);

            // DNS first (more commonly toggled than routes).
            this._acceptDNSRow = new ToggleRow(_('Magic DNS'), (v) =>
                Notifier.withFeedback(
                    Category.NETWORK,
                    v ? _('Enabling Magic DNS') : _('Disabling Magic DNS'),
                    v ? _('Magic DNS: on') : _('Magic DNS: off'),
                    () => this._client.setAcceptDNS(v),
                ),
            );
            this.menu.addMenuItem(this._acceptDNSRow);

            // Combined toggle + read-only submenu for routes.
            this._routesToggle = new RoutesSubToggle((v) =>
                Notifier.withFeedback(
                    Category.NETWORK,
                    v ? _('Enabling Accept routes') : _('Disabling Accept routes'),
                    v ? _('Accept routes: on') : _('Accept routes: off'),
                    () => this._client.setAcceptRoutes(v),
                ),
            );
            this.menu.addMenuItem(this._routesToggle);

            // Taildrop accept toggle sits right below Accept routes.
            this._acceptFilesRow = new ToggleRow(_('Accept files'),
                (v) => this._setAcceptFiles(v));
            this.menu.addMenuItem(this._acceptFilesRow);

            this._shieldsUpRow = new ToggleRow(_('Shields up'), (v) =>
                Notifier.withFeedback(
                    Category.NETWORK,
                    v ? _('Enabling Shields up') : _('Disabling Shields up'),
                    v ? _('Shields up: on') : _('Shields up: off'),
                    () => this._client.setShieldsUp(v),
                ),
            );
            this.menu.addMenuItem(this._shieldsUpRow);

            this._runSSHRow = new ToggleRow(_('Run SSH server'), (v) =>
                Notifier.withFeedback(
                    Category.NETWORK,
                    v ? _('Enabling SSH server') : _('Disabling SSH server'),
                    v ? _('SSH server: on') : _('SSH server: off'),
                    () => this._client.setRunSSH(v),
                ),
            );
            this.menu.addMenuItem(this._runSSHRow);

            // Single separator before the file-transfer / funnel block.
            this._funnelSeparator = new PopupMenu.PopupSeparatorMenuItem();
            this.menu.addMenuItem(this._funnelSeparator);

            // Three doors, one line. Each opens a dialog that owns its whole
            // feature (the picker and the recipients for Taildrop, the
            // shared list and the add form for Serve and for Funnel), so
            // none has anything left to show in the menu itself. That is
            // what let the Funnel submenu, its pill and its inline "+" go:
            // a list you can only read is worth less here than the room it
            // took, and the same list is one click away with a remove
            // button beside every entry.
            //
            // The keybindings reach the very same calls through
            // Indicator.sendFiles(), openServe() and openFunnels().
            this._transferRow = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
                style_class: 'tailscale-bottom-row',
            });
            const transferBox = new St.BoxLayout({
                x_expand: true,
                style_class: 'tailscale-bottom-buttons tailscale-transfer-buttons',
            });
            this._transferRow.add_child(transferBox);

            this._sendFileBtn = new St.Button({
                label: _('Taildrop'),
                x_expand: true,
                style_class: 'button',
            });
            this._sendFileBtn.connect('clicked', () => {
                this._closeAllMenus();
                this.runSendFlow();
            });
            transferBox.add_child(this._sendFileBtn);

            this._serveBtn = new St.Button({
                label: _('Serve'),
                x_expand: true,
                style_class: 'button',
            });
            this._serveBtn.connect('clicked', () => {
                this._closeAllMenus();
                this._runServeFlow();
            });
            transferBox.add_child(this._serveBtn);

            this._funnelBtn = new St.Button({
                label: _('Funnels'),
                x_expand: true,
                style_class: 'button',
            });
            this._funnelBtn.connect('clicked', () => {
                this._closeAllMenus();
                this._runFunnelsFlow();
            });
            transferBox.add_child(this._funnelBtn);

            this.menu.addMenuItem(this._transferRow);

            this._sep3 = new PopupMenu.PopupSeparatorMenuItem();
            this.menu.addMenuItem(this._sep3);

            // Paired action row: Extension settings | Admin panel on one line.
            this._bottomRow = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
                style_class: 'tailscale-bottom-row',
            });
            const buttonBox = new St.BoxLayout({
                x_expand: true,
                style_class: 'tailscale-bottom-buttons',
            });
            this._bottomRow.add_child(buttonBox);

            const settingsBtn = new St.Button({
                label: _('Extension settings'),
                x_expand: true,
                style_class: 'button',
            });
            settingsBtn.connect('clicked', () => {
                // Close BOTH the toggle menu and the parent QuickSettings
                // panel before opening prefs so the new window receives
                // focus instead of the shell stealing it back.
                const id = this.menu.connect('open-state-changed', (_m, isOpen) => {
                    if (isOpen) return;
                    this.menu.disconnect(id);
                    this._extension.openPreferences();
                });
                this._closeAllMenus();
            });
            buttonBox.add_child(settingsBtn);

            this._adminBtn = new St.Button({
                label: _('Admin panel'),
                x_expand: true,
                style_class: 'button',
            });
            this._adminBtn.connect('clicked', () => {
                this._closeAllMenus();
                openAdminPanel();
            });
            buttonBox.add_child(this._adminBtn);

            this.menu.addMenuItem(this._bottomRow);

            settingsBtn.visible = Main.sessionMode.allowSettings;
            this.menu._settingsActions = this.menu._settingsActions ?? {};
            this.menu._settingsActions[this._extension.uuid] = settingsBtn;

            // All items that are hidden when the operator is not set.
            this._mainItems = [
                this._selfRow,
                this._accountsSubMenu,
                this._sep1,
                this._peersSubMenu,
                this._exitNodeSubMenu,
                this._sep2,
                this._acceptDNSRow,
                this._routesToggle,
                this._acceptFilesRow,
                this._shieldsUpRow,
                this._runSSHRow,
                this._funnelSeparator,
                this._transferRow,
                this._sep3,
            ];
        }

        // "Operator not set" + [Set operator] button. Used as the
        // persistent top-level gate row AND rebuilt inside the Account
        // submenu on every render while control is denied (the submenu is
        // wiped by removeAll(), so it needs a fresh instance each pass).
        _makeOperatorRow() {
            const row = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
            });
            const box = new St.BoxLayout({ x_expand: true });
            box.add_child(
                new St.Label({
                    text: _('Operator not set'),
                    x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            );
            const btn = new St.Button({
                label: _('Set operator'),
                style_class: 'button',
            });
            btn.connect('clicked', () => {
                Notifier.withFeedback(
                    Category.ACCOUNT,
                    _('Granting operator privilege'),
                    _('Operator set'),
                    () => this._client.setOperator(),
                );
            });
            box.add_child(btn);
            row.add_child(box);
            return row;
        }

        /* ----------------------------- actions ---------------------------- */

        // Where a click goes when there is no backend behind the button.
        // The preferences window is reduced to its Help page in this state,
        // and that page names which of the two it is and what to do about
        // it, more than a notification could carry, and it stays on screen
        // while the user acts on it.
        //
        // Falls back to the notification in a session mode that forbids
        // opening settings, which is also the one where the menu hides its
        // own Extension settings button: a click that did nothing at all
        // would read as a broken toggle.
        //
        // Public because the show-menu keybinding lands here too, through
        // the indicator, the way it already reaches runSendFlow and
        // openFunnels.
        reportUnusableBackend(snap) {
            if (!Main.sessionMode.allowSettings) {
                requireBackend(snap, Category.CONNECTION);
                return;
            }
            this._closeAllMenus();
            this._extension.openPreferences();
        }

        _onUserClick() {
            const snap = this._client.snapshot;
            // Nothing to switch on, and no menu left to explain it: the
            // arrow is gone in this state. Put the switch back where it was
            // and hand the user the page that can explain it.
            if (backendStatus(snap) !== 'ready') {
                this.checked = false;
                this.reportUnusableBackend(snap);
                return;
            }
            // Revert the toggle visual and steer the user toward the action
            // that would actually unblock them.
            const blocker = connectionBlocker(snap);
            if (blocker) {
                this.checked = !!snap.running;
                if (blocker === 'needs-login') {
                    Notifier.notify({
                        category: Category.CONNECTION,
                        level: 'info',
                        message: _('Login required (see Account menu)'),
                    });
                    this.menu.open();
                } else if (blocker === 'needs-operator') {
                    // Fire the pkexec prompt directly so the user doesn't
                    // have to dig into the menu for "Set operator".
                    this._client.setOperator();
                } else {
                    // NoState: daemon still starting or unreachable.
                    Notifier.notify({
                        category: Category.CONNECTION,
                        level: 'info',
                        message: statusText(snap),
                    });
                }
                return;
            }
            setConnection(this._client, this.checked);
        }

        /* ------------------------------ render ---------------------------- */

        _render(snap) {
            if (!snap) return;

            this.checked = snap.running;
            this.gicon = _gicon(
                this._extension,
                snap.running ? ICON_ACTIVE : ICON_DISABLED,
            );

            // No subtitle on either surface. The toggle already says whether
            // it is on, and the menu below spells out the detail; a second
            // status string only competed with the title for attention.
            // Leaving it null is what lets the shell centre the title
            // against the icon instead of stacking two lines.
            this.subtitle = null;

            this.menu.setHeader(
                _gicon(
                    this._extension,
                    snap.running ? ICON_ACTIVE : ICON_DISABLED,
                ),
                'Tailscale',
            );

            // No CLI on PATH, or a daemon that does not answer: every row
            // below drives a command that cannot run. The menu does not
            // open at all rather than open onto a dozen dead controls, and
            // the arrow goes with it: `menu-enabled` is QuickMenuToggle's
            // own property for exactly this, so nothing private is touched.
            // What is left is a plain toggle whose click says why. This
            // gate is first because it outranks the others: there is no
            // operator to set and no account to log into without a backend
            // to ask.
            if (backendStatus(snap) !== 'ready') {
                // A Taildrop picker or the Funnels list can be on screen
                // when the package goes. Both are built out of a snapshot
                // that no longer describes anything, and every button in
                // them now fails; the 'closed' handlers clear the two
                // references. Same call the transfer buttons make.
                this._openDialog?.close();

                // Hiding the arrow does not close what it already opened.
                this.menu.close();
                this.menuEnabled = false;
                return;
            }
            this.menuEnabled = true;

            const needsLogin = snap.loggedOut ||
                snap.backendState === 'NeedsLogin';

            // Operator missing: the row explains it and offers the one
            // click that fixes it, and that is all it does. Everything
            // below still renders, because everything below still has
            // something true to say: reading Tailscale needs no operator,
            // so the peers, the addresses and every switch position are
            // the real ones. What cannot be driven is greyed out further
            // down instead of hidden, which is what lets someone look up
            // an address without being asked for a password first.
            //
            // Hidden while logged OUT: `login` restores the pref by itself
            // (--operator flag), so a prompt before one would only add an
            // elevation. The Tailnet submenu carries its own copy of the
            // row for that case.
            this._operatorRow.visible = !snap.canControl && !needsLogin;
            this._adminBtn.visible = true;

            // No active account: show only the accounts submenu (for login).
            // Hide all network settings: they require an authenticated session.
            if (needsLogin) {
                for (const item of this._mainItems)
                    item.visible = item === this._accountsSubMenu;
                this._renderAccounts(snap, () => this._makeOperatorRow());
                return;
            }

            for (const item of this._mainItems) item.visible = true;

            const copyMode = this._settings.get_string('copy-buttons');
            const paths = this._settings.get_boolean('peer-connection-status')
                ? { colors: _pathColors(this._settings), tip: this._hoverTip }
                : null;
            this._selfIp = snap.selfIps[0] ?? '';
            const selfNode = { hostname: snap.hostname, dnsName: snap.selfDnsName };
            const selfName = displayName(selfNode);
            this._selfRow.update({
                title: selfName || this._selfIp || _('This device'),
                subtitle: selfName ? this._selfIp : '',
                online: snap.running,
                copyIconName: ICON_COPY,
                copyTargets: copyTargetsFor({
                    ip: this._selfIp,
                    name: dnsLeaf(selfNode),
                    magicDNS: snap.acceptDNS,
                    mode: copyMode,
                }),
                onCopy: (value) => this._copyToClipboard(value),
            });

            // No operator row inside the submenu on this path: the one at
            // the top of the menu is showing, and two of them for the same
            // grant is one too many. The logged-out render above is where
            // the submenu's copy is the only one there is.
            this._renderAccounts(snap);
            this._renderSection('peers', this._peersSubMenu, () => {
                this._hasIperf = this._settings.get_boolean('peer-speed-test') && !!iperfBin();
                renderPeers({
                    submenu:  this._peersSubMenu,
                    pill:     this._peersPill,
                    tests: this._hasIperf ? {
                        tip: this._hoverTip,
                        open: (name, target) => this._openSpeedTest(name, target),
                    } : null,
                    copyMode,
                    paths,
                    onCopy:   (value) => this._copyToClipboard(value),
                }, snap);
            }, this._syncPeersScroll);
            this._renderSection('exit-nodes', this._exitNodeSubMenu, () =>
                this._renderExitNodes(snap, paths));
            this._renderSection('routes', this._routesToggle, () =>
                renderRoutes(this._routesToggle, snap));
            // The funnel list lives in its dialog now. Feeding it from here
            // is what makes an add or a remove show up in it without the
            // dialog having to poll or close: every snapshot the menu
            // renders from reaches the open dialog too.
            this._funnelsDialog?.render(snap);
            this._serveDialog?.render(snap);

            // Apply gates last: the loop above turned every main item back
            // on unconditionally, so the gate must have the final word.
            this._applyFeatureGates(snap);

            // Without operator the daemon answers every read and refuses
            // every write, so the rows keep their real positions and lose
            // the ability to move. The operator row at the top of the menu
            // is what says why, and clicking the Quick Settings toggle is
            // what asks for the grant.
            const sensitive = !!snap.canControl;
            for (const r of [
                this._acceptDNSRow,
                this._routesToggle,
                this._shieldsUpRow,
                this._runSSHRow,
                this._acceptFilesRow,
            ])
                r.setSensitive(sensitive);

            // The dialogs behind these exist only to write: sending a file
            // and sharing a service are the actions, not the listings.
            // Opening one that could only come back refused is the very
            // thing _runFunnelsFlow already declines to do, so the buttons
            // go quiet instead. St paints `:insensitive` off `reactive`.
            this._sendFileBtn.reactive = sensitive;
            this._funnelBtn.reactive = sensitive;
            this._serveBtn.reactive = sensitive;

            this._acceptDNSRow.setChecked(snap.acceptDNS);
            this._acceptDNSRow.setAccessory(snap.magicDNSSuffix || '');

            this._shieldsUpRow.setChecked(snap.shieldsUp);
            this._runSSHRow.setChecked(snap.runSSH);

            // Taildrop toggle reflects the dconf setting (the receiver
            // process state is derived from it, not the other way around).
            this._acceptFilesRow.setChecked(
                this._settings.get_boolean('taildrop-accept'),
            );
        }

        _renderAccounts(snap, makeOperatorRow = null) {
            this._renderSection('accounts', this._accountsSubMenu, () =>
                renderAccounts({
                    submenu: this._accountsSubMenu,
                    client: this._client,
                    closeMenus: () => this._closeAllMenus(),
                    openHeadscaleLogin: () => this._openHeadscaleLogin(),
                    makeOperatorRow,
                }, snap));
        }

        _openSpeedTest(name, target) {
            if (this._dialogBusy()) return;
            this._closeAllMenus();
            this._showDialog(new SpeedTestDialog({
                extension: this._extension, name, target,
                readStatus: () => this._client.readTestStatus(),
            }));
        }

        _openHeadscaleLogin() {
            if (this._dialogBusy()) return;
            this._closeAllMenus();
            this._showDialog(new HeadscaleLoginDialog({
                extension: this._extension,
                onLogin: (url) => Notifier.withFeedback(
                    Category.ACCOUNT,
                    _('Opening Headscale login'),
                    _('Login flow started'),
                    () => this._client.login(url),
                ),
            }));
        }

        // Public entry point for the keyboard shortcut, which fires with no
        // menu open. Closing first matches what the menu button does, so the
        // dialog is never stacked under the Quick Settings popup.
        openFunnels() {
            this._closeAllMenus();
            return this._runFunnelsFlow();
        }

        _runFunnelsFlow() {
            const snap = this._client.snapshot;
            if (!requireBackend(snap, Category.FUNNEL)) return;
            // Reachable with the menu button hidden: the keyboard shortcut
            // fires wherever the user is. Saying so beats a dialog whose
            // every action would come back refused by the control plane,
            // the same answer runSendFlow gives when Taildrop is off for
            // the tailnet.
            if (snap.funnelsAvailable === false) {
                Notifier.notify({
                    category: Category.FUNNEL,
                    level: 'error',
                    message: _('Funnel is disabled for this tailnet by your admin.'),
                });
                return;
            }
            this._openPublishDialog(snap, { funnel: true });
        }

        // Public entry point for the keyboard shortcut; see openFunnels().
        openServe() {
            this._closeAllMenus();
            return this._runServeFlow();
        }

        // No availability gate here, unlike Funnel: Serve over HTTP and TCP
        // needs nothing from the tailnet's admin, and over HTTPS the CLI
        // offers to turn certificates on by itself (see addServe()).
        _runServeFlow() {
            const snap = this._client.snapshot;
            if (!requireBackend(snap, Category.SERVE)) return;
            this._openPublishDialog(snap, { funnel: false });
        }

        _openPublishDialog(snap, { funnel }) {
            if (this._dialogBusy()) return;
            // After the tailnet's own answer, never before: a grant cannot
            // unlock a feature the ACL forbids, so asking for one first
            // would be a password prompt spent on nothing. Reached only
            // from the keyboard, the button beside it being greyed out in
            // this state.
            if (!snap.canControl) {
                this._client.setOperator();
                return;
            }
            // A second press with the dialog already up is a no-op rather
            // than a second dialog: the shortcut is reachable from anywhere
            // and nothing else would close the first one.
            const field = funnel ? '_funnelsDialog' : '_serveDialog';
            if (this[field]) return;

            const dialog = new PublishDialog({
                extension: this._extension,
                funnel,
                onAdd: (pick) => this._addEntry(pick, { funnel }),
                onRemove: (e) => (funnel ? this._removeFunnel(e) : this._removeServe(e)),
                onRemoveAll: () => (funnel ? this._removeAllFunnels() : this._removeAllServes()),
                onCopy: (url) => this._copyToClipboard(url),
            });
            this[field] = dialog;
            // Seed it before it is on screen, so it opens on the list it
            // will keep showing rather than blinking through an empty one.
            dialog.render(snap);
            this._showDialog(dialog);
        }

        // Reports name the port: it is the entry's identity, the port in
        // its address.
        _removeFunnel(f) {
            return Notifier.withFeedback(
                Category.FUNNEL,
                _fmt(_('Removing funnel %s'), entryPorts(f)),
                _fmt(_('Funnel removed %s'), entryPorts(f)),
                () => this._client.removeFunnel(f),
            );
        }

        _removeAllFunnels() {
            return Notifier.withFeedback(
                Category.FUNNEL,
                _('Removing all funnels'),
                _('All funnels removed'),
                () => this._client.removeAllFunnels(),
            );
        }

        _removeServe(e) {
            return Notifier.withFeedback(
                Category.SERVE,
                _fmt(_('Stopping %s'), entryPorts(e)),
                _fmt(_('Stopped sharing %s'), entryPorts(e)),
                () => this._client.removeServe(e),
            );
        }

        _removeAllServes() {
            return Notifier.withFeedback(
                Category.SERVE,
                _('Stopping every shared service'),
                _('Nothing is shared any more'),
                () => this._client.removeAllServes(),
            );
        }

        // `pick` is the dialog's form: kind, port, target, and the per-kind
        // options. The target is left to the CLI to validate, which knows
        // every form it takes (a port, an address, a URL, a socket, a path,
        // text) and words its own refusal; only an empty one is stopped
        // here, before a command that could not mean anything.
        async _addEntry(pick, { funnel }) {
            const category = funnel ? Category.FUNNEL : Category.SERVE;
            const target = (pick.target ?? '').trim();
            if (!target) {
                Notifier.notify({
                    category,
                    level: 'error',
                    message: _('Enter a local target'),
                });
                return;
            }
            const spec = { ...pick, target };
            // external:internal, the order docker -p uses, so the mapping
            // reads the same way here as everywhere else.
            const label = entryPorts(spec);

            // The add may come back notEnabled (browser approval needed);
            // withFeedback's "success" branch would then be wrong, so the
            // result is peeked and the report overridden with an info
            // message.
            let openedApproval = null;
            const r = await Notifier.withFeedback(
                category,
                funnel
                    ? _fmt(_('Adding funnel %s'), label)
                    : _fmt(_('Sharing %s'), label),
                funnel
                    ? _fmt(_('Funnel added %s'), label)
                    : _fmt(_('Shared %s'), label),
                async () => {
                    const res = funnel
                        ? await this._client.addFunnel(spec)
                        : await this._client.addServe(spec);
                    if (res.notEnabled) {
                        openedApproval = res.url;
                        // Treat as a success-ish outcome (no error) so the
                        // report doesn't go red; we re-message it just below.
                        return { ok: true, message: '' };
                    }
                    return res;
                },
            );
            if (openedApproval) {
                try {
                    Gio.AppInfo.launch_default_for_uri(openedApproval, null);
                } catch {
                    Notifier.notify({
                        category,
                        level: 'error',
                        message: _fmt(_('Could not open %s'), openedApproval),
                    });
                }
                Notifier.notify({
                    category,
                    level: 'info',
                    message: funnel
                        ? _('Approve Funnel in the browser, then retry.')
                        : _('Approve it in the browser, then retry.'),
                });
            }
            return r;
        }

        /* --------------------------- Features ----------------------------- */

        /**
         * Rebuild one of the four submenus now, or owe it.
         *
         * Each render tears a submenu down and rebuilds it row by row,
         * which on a large tailnet is most of what a render costs, and
         * renders arrive with every change the daemon reports, menu open
         * or not. With the menu shut nobody sees the result, so a section
         * folded away inside a closed menu is only marked stale and
         * rebuilt when the menu opens (_flushSections).
         *
         * Folded is the condition, not just closed: the menu measures its
         * height before it announces that it is opening, and rows filled
         * in after that would make it grow past the animation. A folded
         * submenu's rows take no height, so filling them late changes
         * nothing the animation measured; an unfolded one is rebuilt
         * straight away. A section never built yet is too, so the
         * submenu is never empty: an empty one refuses to unfold.
         *
         * @param {string} name
         * @param {PopupMenu.PopupSubMenuMenuItem} submenu
         * @param {() => void} render
         * @param {() => void} [syncScrollbar]
         */
        _renderSection(name, submenu, render, syncScrollbar) {
            if (this.menu.isOpen || submenu.menu.isOpen ||
                !this._builtSections.has(name)) {
                this._staleSections.delete(name);
                this._builtSections.add(name);
                render();
                syncScrollbar?.();
                return;
            }
            // The latest render replaces any older one still owed: it
            // closes over the newer snapshot.
            this._staleSections.set(name, render);
        }

        _flushSections() {
            const owed = [...this._staleSections.values()];
            this._staleSections.clear();
            for (const render of owed) render();
        }

        // Trim the rendered menu down to what this tailnet's ACL allows.
        // Called after the main render pass has marked all items visible.
        //
        // Read off the snapshot, so a grant or a revocation lands on the
        // next poll like every other fact about the tailnet. `null` (a
        // daemon that publishes no capability map) is not a refusal, and
        // hiding a feature we cannot rule out would be worse than offering
        // one the control plane goes on to decline.
        //
        // Nothing else is gated: exit nodes, Magic DNS, routes, shields and
        // SSH are always shown, because whether they are useful is the
        // daemon's business, not a setting.
        _applyFeatureGates(snap) {
            const taildrop = snap.taildropAvailable !== false;
            const funnels  = snap.funnelsAvailable !== false;
            this._acceptFilesRow.visible  &&= taildrop;
            // The buttons share one row, so each is hidden on its own. Serve
            // has no gate (see _runServeFlow), so the row itself always
            // stays: whatever else the tailnet forbids, Serve is there.
            this._sendFileBtn.visible      = taildrop;
            this._funnelBtn.visible        = funnels;
        }

        /* --------------------------- Taildrop ----------------------------- */

        // The gsetting is the single source of truth: extension.js watches
        // `taildrop-accept` and drives the receiver process from it (gated
        // on Taildrop availability too). Writing the bool here is therefore
        // the whole action: calling client.setAcceptFiles() as well would
        // start the receiver a second time and skip that availability gate.
        _setAcceptFiles(value) {
            this._settings.set_boolean('taildrop-accept', !!value);
            Notifier.notify({
                category: Category.TAILDROP,
                level: 'success',
                message: value
                    ? _('Accepting Taildrop files')
                    : _('Taildrop receiver stopped'),
            });
        }

        // Send flow: straight to the dialog, which owns the selection and
        // opens the portal chooser itself, once per kind, because no single
        // chooser yields files and folders together. Paths may also arrive
        // pre-selected from the Nautilus D-Bus call, in which case they are
        // simply what the dialog starts with. Peers come from
        // `tailscale file cp --targets`, which only lists nodes that can
        // actually receive Taildrop files.
        async runSendFlow(preselectedFiles) {
            if (this._dialogBusy()) return;
            // Reachable with the menu closed and its rows hidden: the
            // keybinding fires from anywhere, and Nautilus calls straight
            // in over D-Bus. Without this the peer listing comes back
            // empty and the user is told there is nobody online, which is
            // the wrong problem.
            if (!requireBackend(this._client.snapshot, Category.TAILDROP))
                return;
            // Asked for before the peer listing, not after: without the
            // operator `file cp --targets` comes back access-denied, which
            // fileTargets() reports as `denied`, which reads as "your admin
            // disabled Taildrop". That is the wrong problem told to the
            // wrong person. Sending is a write, so this is one of the
            // actions that genuinely needs the grant: ask for it the way
            // the Quick Settings toggle does and let the user come back,
            // rather than chain a transfer onto a password prompt.
            if (!this._client.snapshot.canControl) {
                this._client.setOperator();
                return;
            }
            this._loadingTargets = true;
            let response;
            try {
                response = await this._client.fileTargets();
            } finally {
                this._loadingTargets = false;
            }
            if (this._dialogBusy()) return;
            const { targets, denied } = response;
            if (denied) {
                Notifier.notify({
                    category: Category.TAILDROP,
                    level: 'error',
                    message: _('Taildrop is disabled for this tailnet by your admin.'),
                });
                return;
            }
            const online = targets.filter((t) => !t.offline);
            if (online.length === 0) {
                Notifier.notify({
                    category: Category.TAILDROP,
                    level: 'error',
                    message: _('No online peers available to receive files'),
                });
                return;
            }

            this._showDialog(new SendFileDialog({
                extension: this._extension,
                paths: preselectedFiles ?? [],
                peers: online,
                pickFiles: (title, directory) =>
                    this._pickFiles(title, directory),
                onPick: (picked, opts) => {
                    if (!picked || picked.length === 0) return;
                    this._sendTo(picked, opts.files, opts);
                },
            }));
        }

        // Archive first when asked, then hand the result to Taildrop. The
        // temp directory is removed on every exit path, including a failed
        // send, so a cancelled or rejected transfer never leaves the
        // archive (possibly an encrypted one) sitting in /tmp.
        async _sendTo(peers, files, { asZip, password }) {
            const label = files.length === 1
                ? files[0].split('/').pop()
                : _fmt(_('%d files'), files.length);
            const where = peers.length === 1
                ? peers[0].host
                : _fmt(_('%d devices'), peers.length);

            // One transfer per recipient: `tailscale file cp` takes a single
            // target. Sequential rather than parallel: the daemon serialises
            // them anyway, and one failure then still leaves the rest sent.
            const fanOut = async (paths) => {
                let sent = 0;
                let firstError = '';
                for (const peer of peers) {
                    if (this._lifetime.is_cancelled()) return { ok: false };
                    const r = await this._client.sendFile(peer.ip, paths);
                    if (r?.ok === false)
                        firstError ||= r.message || '';
                    else
                        sent++;
                }
                if (sent === peers.length) return { ok: true };
                if (sent === 0) {
                    return {
                        ok: false,
                        message: firstError ||
                            _fmt(_('Could not send to %s'), where),
                    };
                }
                return {
                    ok: false,
                    message: _fmt(
                        _('Sent to %d of %d devices'), sent, peers.length),
                };
            };

            // The success line names the file too: it outlives the transfer
            // in the notification history, where "Sent to redmi" alone says
            // nothing about which of the evening's transfers it was. When
            // zipping, what lands on the other device is one archive, so
            // that is what gets named: "Sent 3 files" would describe
            // something the recipient never receives, and would not match
            // the name they have to look for. Settled up front, before the
            // archive exists, so the message can be written now.
            const zipName = asZip ? archiveName() : null;
            const sentMsg = _fmt(_('Sent %s to %s'), zipName ?? label, where);

            if (!asZip) {
                await Notifier.withFeedback(
                    Category.TAILDROP,
                    _fmt(_('Sending %s to %s'), label, where),
                    sentMsg,
                    () => fanOut(files),
                );
                return;
            }

            await Notifier.withFeedback(
                Category.TAILDROP,
                _fmt(_('Archiving %s'), label),
                sentMsg,
                async () => {
                    // Built once and reused: the archive is byte-identical
                    // for every recipient, and zipping per target would pay
                    // the cost (and the encryption) N times over.
                    if (conflictingNames(files)) {
                        return {
                            ok: false,
                            message: _('Rename items with the same name before archiving.'),
                        };
                    }
                    const archive =
                        await makeArchive(files, password, zipName, this._lifetime);
                    if (!archive) {
                        return {
                            ok: false,
                            message: _('Could not create the archive'),
                        };
                    }
                    try {
                        return await fanOut([archive.path]);
                    } finally {
                        removeArchive(archive);
                    }
                },
            );
        }

        _dialogBusy() {
            return this._lifetime.is_cancelled() || this._openDialog || this._loadingTargets;
        }

        _showDialog(dialog) {
            this._openDialog = dialog;
            const release = () => {
                if (this._openDialog !== dialog) return;
                this._openDialog = null;
                this._funnelsDialog = null;
                this._serveDialog = null;
                this._cancelPicker?.();
            };
            dialog.connect('closed', release);
            dialog.connect('destroy', release);
            if (!dialog.open()) dialog.destroy();
        }

        // Native multi-file picker via the XDG Desktop Portal
        // (org.freedesktop.portal.FileChooser), plain D-Bus on the session
        // bus, no subprocess. Resolves with absolute paths, or null when
        // the user cancels or the portal is unavailable. The Response
        // signal subscription is tracked on the toggle so destroy() can
        // drop it if the picker outlives the extension.
        _pickFiles(title, directory = false) {
            return new Promise((resolve) => {
                const bus = Gio.DBus.session;
                const token = `tailscale_gnome_${GLib.random_int()}`;
                const sender = bus.get_unique_name().slice(1).replace(/\./g, '_');
                const requestPath =
                    `/org/freedesktop/portal/desktop/request/${sender}/${token}`;

                const cancel = () => finish(null);
                const finish = (paths) => {
                    if (this._cancelPicker !== cancel) return;
                    this._cancelPicker = null;
                    if (this._portalSubId) {
                        bus.signal_unsubscribe(this._portalSubId);
                        this._portalSubId = 0;
                    }
                    resolve(paths);
                };

                this._cancelPicker = cancel;
                this._portalSubId = bus.signal_subscribe(
                    'org.freedesktop.portal.Desktop',
                    'org.freedesktop.portal.Request',
                    'Response',
                    requestPath,
                    null,
                    Gio.DBusSignalFlags.NONE,
                    (_conn, _sender, _path, _iface, _signal, params) => {
                        const [response, results] = params.recursiveUnpack();
                        if (response !== 0 || !Array.isArray(results.uris)) {
                            finish(null);
                            return;
                        }
                        const paths = [];
                        for (const uri of results.uris) {
                            try {
                                paths.push(GLib.filename_from_uri(uri)[0]);
                            } catch {
                                // Non-local URI (remote mount): skip it.
                            }
                        }
                        finish(paths.length > 0 ? paths : null);
                    },
                );

                bus.call(
                    'org.freedesktop.portal.Desktop',
                    '/org/freedesktop/portal/desktop',
                    'org.freedesktop.portal.FileChooser',
                    'OpenFile',
                    new GLib.Variant('(ssa{sv})', ['', title, {
                        handle_token: new GLib.Variant('s', token),
                        // `directory` selects folders *instead of* files,
                        // never both: the portal has no mixed mode and GTK4
                        // froze the split into separate GtkFileDialog
                        // methods (xdg-desktop-portal discussion #1419).
                        // Worse, in folder mode picking a file inside a
                        // folder returns the folder. Hence two trips, one
                        // per kind, with SendFileDialog accumulating both.
                        multiple: new GLib.Variant('b', true),
                        directory: new GLib.Variant('b', directory),
                    }]),
                    new GLib.VariantType('(o)'),
                    Gio.DBusCallFlags.NONE,
                    -1,
                    this._lifetime,
                    (conn, res) => {
                        let handle;
                        try {
                            [handle] = conn.call_finish(res).deep_unpack();
                        } catch {
                            if (this._cancelPicker !== cancel) return;
                            // Portal missing or call rejected: no picker.
                            Notifier.notify({
                                category: Category.ERRORS,
                                level: 'error',
                                message: _('File chooser portal unavailable'),
                            });
                            finish(null);
                            return;
                        }
                        // Modern portals honour handle_token, so the handle
                        // matches the path we subscribed to. A pre-2017
                        // portal would return a different handle; treat that
                        // as a cancel rather than juggling a resubscribe.
                        if (handle !== requestPath) finish(null);
                    },
                );
            });
        }

        /* --------------------------- helpers ------------------------------ */

        // Connection types cost two things, each asked of the client only
        // when it pays: snapshots that carry each peer's path, for as long
        // as the setting is on, and a status read at the user's poll
        // interval, only while the menu is also open. With the setting off
        // the client behaves exactly as it does without the feature.
        _syncPathWatch() {
            const on = this._settings.get_boolean('peer-connection-status');
            this._client.setTrackPaths(on);
            this._client.setFastPoll(on && this.menu.isOpen);
        }

        // Close both the toggle's secondary menu AND the parent Quick
        // Settings panel. Plain `this.menu.close()` only closes the former,
        // leaving the QS popup hanging on top of any modal we open next.
        _closeAllMenus() {
            this.menu.close();
            const qs = Main.panel.statusArea.quickSettings;
            if (qs.menu.isOpen) qs.menu.close();
        }

        // An inbound Taildrop file. The wording is built here rather than in
        // the client so it can be translated.
        _notifyFileReceived(path, size) {
            const name = path.split('/').pop();
            const human = GLib.format_size(size);
            Notifier.notify({
                category: Category.TAILDROP,
                level: 'success',
                spontaneous: true,
                message: _fmt(_('Received %s (%s) - click to open'), name, human),
                onActivate: () => _showInFileManager(path),
            });
        }

        _copyToClipboard(text) {
            if (!text) return;
            St.Clipboard.get_default().set_text(
                St.ClipboardType.CLIPBOARD,
                text,
            );
            Notifier.notify({
                category: Category.MISC,
                level: 'success',
                message: _fmt(_('Copied %s to clipboard'), text),
            });
        }

        destroy() {
            this._lifetime.cancel();
            this._cancelPicker?.();
            this._openDialog?.destroy();
            if (this._menuStateId) {
                this.menu.disconnect(this._menuStateId);
                this._menuStateId = 0;
            }
            // Handed back rather than left on: the client can outlive this
            // toggle by the few lines of disable() between the two.
            this._client.setFastPoll(false);
            this._hoverTip.destroy();
            this._hoverTip = null;
            this._client.disconnectObject(this);
            this._settings.disconnectObject(this);
            this.disconnectObject(this);
            // QuickSettingsMenu puts the menu actor in its overlay and does
            // not destroy it with the toggle. Destroy it here, or the menu
            // and all its rows leak on each disable (each screen lock).
            this.menu.destroy();
            super.destroy();
        }
    },
);
