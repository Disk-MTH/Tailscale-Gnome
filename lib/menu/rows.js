// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// The menu's shared widget vocabulary: the rows every submenu is built out
// of, and the small factories they have in common. Nothing here knows what
// Tailscale is: a row takes what to show and what to do when clicked, and
// menu.js decides both.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { gicon as _gicon } from '../util.js';
import { verticalBox } from '../compat.js';

export const ICON_ACTIVE = 'tailscale-symbolic';

export const ICON_DISABLED = 'tailscale-disabled-symbolic';

// Everything but the Tailscale logo comes from the user's icon theme, so
// the menu matches whatever the rest of their desktop looks like.
export const ICON_COPY = 'edit-copy-symbolic';

// Clutter opacity, 0-255, for a control that is on screen but cannot be
// operated: currently the "Send as zip" switch while a folder pins it on.
export const LOCKED_OPACITY = 115;

// Heading for the in-shell dialogs: the Tailscale mark, then the title.
// Both dialogs are raised over whatever the user was doing, so the mark is
// what says at a glance which extension is asking.
export function dialogTitle(extension, text) {
    const row = new St.BoxLayout({
        style_class: 'tailscale-dialog-heading',
        x_expand: true,
    });
    row.add_child(new St.Icon({
        gicon: _gicon(extension, ICON_ACTIVE),
        icon_size: 20,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    row.add_child(new St.Label({
        style_class: 'tailscale-send-title',
        text,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    return row;
}

// The right-side status pill used by every row that carries one (submenu
// headers, InfoRow, ToggleRow). One factory so they can never drift apart.
function _makePill() {
    return new St.Label({
        style_class: 'tailscale-status-pill',
        y_align: Clutter.ActorAlign.CENTER,
    });
}

// The small online/offline dot. A sized widget rather than a text glyph, so
// its diameter and fill come from the stylesheet and do not depend on which
// font the shell happens to render "●" with.
function _makeStatusDot(online) {
    return new St.Widget({
        style_class: `tailscale-peer-dot ${online ? 'online' : 'offline'}`,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

// A dot that says more than online or offline: a colour of its own, and
// words for it, read out by screen readers and shown in `tip` while the
// pointer rests on it. The dot is wrapped in a padded hit area, since an
// 8 px target is too small to hover on purpose. `color` must already be a
// checked #rrggbb literal: it goes into an inline style. `hollow` draws
// it as a ring of that colour rather than a filled dot.
function _makeDetailedDot({ color, hollow = false, label, tip }) {
    const dot = new St.Widget({
        style_class: `tailscale-peer-dot${hollow ? ' hollow' : ''}`,
        style: hollow ? `border-color: ${color};` : `background-color: ${color};`,
    });
    const hit = new St.Bin({
        style_class: 'tailscale-peer-dot-hit',
        reactive: true,
        track_hover: true,
        accessible_name: label,
        y_align: Clutter.ActorAlign.CENTER,
        child: dot,
    });
    _attachTip(hit, label, tip);
    return hit;
}

function _attachTip(hit, label, tip) {
    hit.connect('notify::hover', () => {
        if (hit.hover) tip.show(hit, label);
        else tip.hide(hit);
    });
    // Neither a submenu folding away under the pointer nor a re-render
    // replacing the row sends a leave event, so the tip would stay up,
    // pointing at nothing.
    hit.connect('notify::mapped', () => {
        if (!hit.mapped) tip.hide(hit);
    });
    hit.connect('destroy', () => tip.hide(hit));
}

/**
 * St has no tooltips, so this is one: a label of its own over the whole
 * shell, shown under the actor that asked for it. One instance serves a
 * whole menu, which owns it and destroys it; a row asks for it on hover
 * and gives it back on leave. hide() with an actor only hides the tip that
 * actor showed, so a row going away cannot take down the tip of the row
 * now under the pointer.
 */
export class HoverTip {
    constructor() {
        this._label = new St.Label({
            style_class: 'tailscale-path-tip',
            visible: false,
        });
        this._owner = null;
        Main.layoutManager.uiGroup.add_child(this._label);
    }

    show(actor, text) {
        if (!this._label) return;
        this._owner = actor;
        this._label.text = text;
        this._label.show();
        // Above the menu that holds the row, whichever was added last.
        Main.layoutManager.uiGroup.set_child_above_sibling(this._label, null);

        // Asked for rather than read off `width`: the label has not been
        // allocated at its new text yet.
        const [, width] = this._label.get_preferred_width(-1);
        const [, height] = this._label.get_preferred_height(width);
        const [ax, ay] = actor.get_transformed_position();
        let x = ax + actor.width / 2 - width / 2;
        let y = ay + actor.height + 4;
        const monitor = Main.layoutManager.findMonitorForActor(actor) ??
            Main.layoutManager.currentMonitor;
        if (monitor) {
            x = Math.max(monitor.x, Math.min(x, monitor.x + monitor.width - width));
            // Above the dot rather than off the bottom of the screen.
            if (y + height > monitor.y + monitor.height)
                y = ay - height - 4;
        }
        this._label.set_position(Math.round(x), Math.round(y));
    }

    /** @param {Clutter.Actor} [actor] only if it is this actor's tip */
    hide(actor) {
        if (!this._label) return;
        if (actor && actor !== this._owner) return;
        this._owner = null;
        this._label.hide();
    }

    destroy() {
        this._label?.destroy();
        this._label = null;
        this._owner = null;
    }
}

// Move an existing dot between the two states. The pair is mutually
// exclusive, so the opposite class always comes off first.
function _setStatusDot(dot, online) {
    dot.remove_style_class_name(online ? 'offline' : 'online');
    dot.add_style_class_name(online ? 'online' : 'offline');
}

/**
 * The copy buttons shared by the self row and every peer row: one per
 * thing worth copying, side by side at the end of the row, so copying is
 * one click whichever one is wanted. Which ones there are is the user's
 * call (the `copy-buttons` setting, applied by copyTargetsFor()).
 *
 * Each button is the copy icon with a short word after it, and the full
 * wording ("Copy IP") as its accessible name, for screen readers. A row is
 * narrow, and a device name that has to give way to two long buttons
 * would be the wrong trade.
 *
 * @param {{iconName: string, targets: {label: string, short: string,
 *          value: string}[], onCopy: (value: string) => void}} opts
 * @returns {St.BoxLayout}
 */
function _makeCopyButtons({ iconName, targets, onCopy }) {
    const box = new St.BoxLayout({
        style_class: 'tailscale-copy-buttons',
        y_align: Clutter.ActorAlign.CENTER,
    });
    for (const target of targets) {
        const content = new St.BoxLayout({ y_align: Clutter.ActorAlign.CENTER });
        content.add_child(new St.Icon({
            icon_name: iconName,
            icon_size: 14,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        content.add_child(new St.Label({
            text: target.short,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const button = new St.Button({
            style_class: 'tailscale-copy-choice',
            child: content,
            y_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            accessible_name: target.label,
        });
        button.connect('clicked', () => onCopy(target.value));
        box.add_child(button);
    }
    return box;
}

/**
 * What the copy buttons of a node offer, IP first.
 *
 * `mode` is the `copy-buttons` setting: 'ip', 'dns' or 'both'. The Magic
 * DNS name is only offered when Magic DNS is actually on: with it off the
 * name resolves nowhere, so pasting it would hand the user a string that
 * silently fails. A row set to DNS alone then falls back to the IP rather
 * than offering nothing to copy.
 *
 * @param {{ip: string, name: string, magicDNS: boolean,
 *          mode?: 'ip'|'dns'|'both'}} opts
 * @returns {{label: string, short: string, value: string}[]}
 */
export function copyTargetsFor({ ip, name, magicDNS, mode = 'both' }) {
    const byIp = ip
        ? { label: _('Copy IP'), short: _('IP'), value: ip }
        : null;
    const byDns = magicDNS && name && name !== ip
        ? { label: _('Copy DNS'), short: _('DNS'), value: name }
        : null;
    let targets;
    if (mode === 'ip') targets = [byIp];
    else if (mode === 'dns') targets = [byDns ?? byIp];
    else targets = [byIp, byDns];
    return targets.filter(Boolean);
}

// Decorate a PopupSubMenuMenuItem with a right-side pill, inserted between
// the title label and the dropdown arrow. Returns the pill so callers can
// update it later.
export function decorateWithPill(submenuItem) {
    submenuItem.label.x_expand = true;
    submenuItem.label.y_align = Clutter.ActorAlign.CENTER;
    const pill = _makePill();
    pill.visible = false;
    if (submenuItem._triangleBin)
        submenuItem.insert_child_below(pill, submenuItem._triangleBin);
    else submenuItem.add_child(pill);
    return pill;
}

// GNOME turns a submenu's scrollbar on only when its top menu has a CSS
// max-height, and the Quick Settings toggle menu has none, so a long list
// (a big tailnet, or hundreds of Mullvad exit nodes) ran off the bottom of
// the screen with no way to reach the rest. The submenu caps its own height
// instead (.tailscale-scroll-submenu) and scrolls past it. A short list gets
// no scrollbar, which would otherwise take its width for nothing.
export function scrollWhenLong(submenuItem) {
    const sub = submenuItem.menu;
    const { actor, box } = sub;
    actor.add_style_class_name('tailscale-scroll-submenu');
    // PopupSubMenu calls this private hook when opening and closing. Keep
    // the override on this instance so Shell still handles its animation.
    sub._needsScrollbar = () => {
        const theme = actor.get_theme_node();
        let max = Math.floor(theme.get_length('-tailscale-scroll-max-height'));
        const monitor = submenuItem.mapped && submenuItem.has_allocation()
            ? Main.layoutManager.findMonitorForActor(submenuItem)
            : null;
        if (monitor) {
            const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
            const [, y] = submenuItem.get_transformed_position();
            const [, height] = submenuItem.get_transformed_size();
            const available = workArea.y + workArea.height - y - height;
            // Leave room for the scroll view's border and the menu padding.
            if (Number.isFinite(available))
                max = Math.min(max, Math.max(1, Math.floor(available - 8)));
        }
        const style = `max-height: ${max}px;`;
        if (actor.style !== style) actor.style = style;
        const [, natural] = box.get_preferred_height(-1);
        return natural > max;
    };

    // Shell sets the policy on open. The daemon can also change the number
    // of rows while the submenu is already visible.
    const syncScrollbar = () => {
        if (!sub.isOpen) return;
        const needsScrollbar = sub._needsScrollbar();
        const policy = needsScrollbar ? St.PolicyType.AUTOMATIC : St.PolicyType.NEVER;
        if (actor.vscrollbar_policy === policy) return;
        actor.vscrollbar_policy = policy;
        if (needsScrollbar)
            actor.add_style_pseudo_class('scrolled');
        else
            actor.remove_style_pseudo_class('scrolled');
    };
    // Theme and allocation changes can arrive during layout. Defer the
    // style update until Shell has finished allocating the menu.
    let syncId = 0;
    const queueSync = () => {
        if (!sub.isOpen || syncId) return;
        syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            syncId = 0;
            syncScrollbar();
            return GLib.SOURCE_REMOVE;
        });
    };
    actor.connect('style-changed', queueSync);
    submenuItem.connectObject('notify::allocation', queueSync, actor);
    global.display.connectObject('workareas-changed', queueSync, actor);
    actor.connect('destroy', () => {
        if (syncId) GLib.Source.remove(syncId);
    });

    // St can move key focus to a clipped row without scrolling to it.
    global.stage.connectObject('notify::key-focus', () => {
        const row = global.stage.get_key_focus();
        if (actor.vscrollbar_policy !== St.PolicyType.AUTOMATIC ||
            !row || row === box || !box.contains(row)) return;
        let { y1, y2 } = row.get_allocation_box();
        for (let parent = row.get_parent(); parent !== box; parent = parent.get_parent()) {
            const { y1: offset } = parent.get_allocation_box();
            y1 += offset;
            y2 += offset;
        }
        const adjustment = actor.vadjustment;
        if (y1 < adjustment.value)
            adjustment.value = y1;
        else if (y2 > adjustment.value + adjustment.page_size)
            adjustment.value = y2 - adjustment.page_size;
    }, actor);

    return syncScrollbar;
}

export function clearSubmenuRows(sub) {
    // Let the parent menu release its reference before removeAll() destroys
    // the active row. Shell otherwise clears only the submenu's reference.
    if (sub._activeMenuItem) sub._activeMenuItem.active = false;
    sub.removeAll();
}

// A non-interactive line of text, used for the "nothing here" placeholders
// that stand in for an empty peer or exit-node list.
export const InfoRow = GObject.registerClass(
    class InfoRow extends PopupMenu.PopupBaseMenuItem {
        _init(text) {
            super._init({ reactive: false });
            this.add_child(new St.Label({
                text,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        activate(_event) {
            // No-op: clicking row body must not close the menu.
        }
    },
);

// Checkmark-style toggle row. Override activate() so clicking does NOT emit
// 'activate' and therefore does NOT close the parent QuickSettings panel.
export const ToggleRow = GObject.registerClass(
    class ToggleRow extends PopupMenu.PopupBaseMenuItem {
        _init(text, onActivate, { hover = true } = {}) {
            super._init({ hover });
            this._label = new St.Label({
                text,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this.add_child(this._label);
            this._accessory = null;
            this._onActivate = onActivate;
            this._checked = false;
            this.setOrnament(PopupMenu.Ornament.NONE);
        }
        activate(_event) {
            this._onActivate(!this._checked);
        }
        setChecked(v) {
            this._checked = !!v;
            this.setOrnament(
                v ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE,
            );
        }
        setSensitive(v) {
            this.reactive = !!v;
            this.can_focus = !!v;
            this._label.opacity = v ? 255 : 128;
            if (this._accessory) this._accessory.opacity = v ? 230 : 128;
        }
        setAccessory(text) {
            if (!text) {
                if (this._accessory) this._accessory.text = '';
                return;
            }
            if (!this._accessory) {
                this._accessory = _makePill();
                this.add_child(this._accessory);
            }
            this._accessory.text = text;
        }
    },
);

// Hybrid toggle + read-only submenu for "Accept routes". Clicking the label
// area toggles the accept-routes pref (no menu close). Clicking the triangle
// independently opens/closes the submenu showing the route list.
export const RoutesSubToggle = GObject.registerClass(
    class RoutesSubToggle extends PopupMenu.PopupSubMenuMenuItem {
        _init(onToggle) {
            super._init(_('Accept routes'), false);
            this._onToggle = onToggle;
            this._checked = false;
            this.setOrnament(PopupMenu.Ornament.NONE);

            // Same right-side pill as the other submenu headers.
            this._pill = decorateWithPill(this);

            // Make the triangle bin intercept clicks independently so clicking
            // the triangle opens the submenu while clicking the label area
            // toggles the setting.
            if (this._triangleBin) {
                this._triangleBin.reactive = true;
                this._triangleBin.track_hover = true;
                this._triangleBin.connectObject('button-press-event', () => {
                    this.menu.toggle();
                    return Clutter.EVENT_STOP;
                }, this);
            }
        }

        // Toggle pref on click; no super.activate() → no 'activate' signal →
        // no menu close. The triangle handler above opens/closes the submenu.
        activate(_event) {
            this._onToggle(!this._checked);
        }

        setChecked(v) {
            this._checked = !!v;
            this.setOrnament(
                v ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE,
            );
        }

        setSensitive(v) {
            this.reactive = !!v;
            this.can_focus = !!v;
            this.label.opacity = v ? 255 : 128;
            this._pill.opacity = v ? 230 : 128;
        }

        // Show or hide the triangle (= dropdown affordance). Hide when the
        // route list is empty so the item behaves like a plain ToggleRow.
        setHasRoutes(has) {
            if (this._triangleBin) this._triangleBin.visible = has;
        }

        setPill(text) {
            this._pill.text = text || '';
            this._pill.visible = !!text;
        }
    },
);

// Peer/account/exit-node row. Override activate() so clicking does NOT emit
// 'activate' and therefore does NOT close the parent QuickSettings panel.
export const PeerRow = GObject.registerClass(
    class PeerRow extends PopupMenu.PopupBaseMenuItem {
        /**
         * `dot`, when given, replaces the plain online/offline dot with a
         * coloured one that has words to it: {color, hollow, label, tip}, see
         * _makeDetailedDot(). Only meaningful with `online` set.
         */
        _init({
            title, subtitle, online, checked, onClick = () => {}, styleClass, speedTest = null,
            onCopy, copyIconName, copyTargets = [], dot = null, hover = true,
        }) {
            super._init({ style_class: styleClass ?? '', hover });
            this._onClick = onClick;

            const line = new St.BoxLayout({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });

            const box = verticalBox({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._title = new St.Label({ text: title });
            box.add_child(this._title);
            if (subtitle || online !== undefined) {
                this._subtitle = new St.Label({
                    text: subtitle || '',
                    visible: !!subtitle,
                    style_class: 'tailscale-peer-ip',
                });
                box.add_child(this._subtitle);
            }
            line.add_child(box);

            if (online !== undefined) {
                this._setStatus(line, online, dot);
                if (!online)
                    this.add_style_class_name('tailscale-peer-offline');
            }

            if (speedTest) {
                const label = _('Test speed');
                const button = new St.Button({
                    style_class: 'button tailscale-icon-btn',
                    accessible_name: label,
                    child: new St.Icon({ icon_name: 'power-profile-performance-symbolic', icon_size: 16 }),
                    y_align: Clutter.ActorAlign.CENTER,
                    can_focus: true,
                    track_hover: true,
                });
                button.connect('clicked', speedTest.start);
                _attachTip(button, label, speedTest.tip);
                line.add_child(button);
            }

            if (onCopy && copyTargets.length > 0) {
                line.add_child(_makeCopyButtons({
                    iconName: copyIconName,
                    targets: copyTargets,
                    onCopy,
                }));
            }
            this.add_child(line);
            // Kept so setSensitive() below can dim the whole row at once.
            // The ornament is not in here and stays at full opacity, which
            // is what keeps a checkmark readable on a row that cannot be
            // clicked: it still says which one is selected.
            this._outer = line;

            this.setOrnament(
                checked ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE,
            );
        }

        _setStatus(line, online, dot) {
            this._online = online;
            this._dot = dot;
            this._status = dot ? _makeDetailedDot(dot) : _makeStatusDot(online);
            line.add_child(this._status);
        }

        // Only exit rows have this fixed layout. Keep the label actors and
        // replace their action together with the text, even on page changes.
        updateExit({ title, subtitle, online, dot, checked, onClick }) {
            this._onClick = onClick;
            this._title.text = title;
            this._subtitle.text = subtitle;
            this._subtitle.visible = !!subtitle;
            if (this._online !== online) {
                if (online) this.remove_style_class_name('tailscale-peer-offline');
                else this.add_style_class_name('tailscale-peer-offline');
            }
            if (this._online !== online || this._dot?.color !== dot?.color ||
                this._dot?.hollow !== dot?.hollow || this._dot?.label !== dot?.label) {
                this._status.destroy();
                this._setStatus(this._outer, online, dot);
            }
            if (checked) this.add_style_class_name('tailscale-exit-node-active');
            else this.remove_style_class_name('tailscale-exit-node-active');
            this.setOrnament(checked ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }

        activate(_event) {
            this._onClick();
        }

        // Same three moves as ToggleRow's: stop taking clicks, leave the
        // keyboard alone, and dim, so a row that cannot act says so rather
        // than looking live and failing on click.
        setSensitive(v) {
            this.reactive = !!v;
            this.can_focus = !!v;
            this._outer.opacity = v ? 255 : 128;
        }
    },
);

// This device, rendered exactly like a peer: Magic DNS name on top, IP
// underneath, same copy control. It is a long-lived row rather than one
// rebuilt per render (the toggle keeps a reference for visibility gating),
// so the parts that change are torn down and rebuilt inside update().
export const SelfRow = GObject.registerClass(
    class SelfRow extends PopupMenu.PopupBaseMenuItem {
        _init() {
            // reactive:true on purpose. PopupBaseMenuItem stamps
            // `popup-inactive-menu-item` on non-reactive items, and the
            // shell theme dims everything inside them, which greyed out
            // the device name, its IP and the copy choices alike. Clicking
            // still does nothing: activate() below is a no-op.
            super._init({ reactive: true });

            this._line = new St.BoxLayout({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });

            const text = verticalBox({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._title = new St.Label({ text: '' });
            this._subtitle = new St.Label({
                text: '',
                style_class: 'tailscale-peer-ip',
            });
            text.add_child(this._title);
            text.add_child(this._subtitle);
            this._line.add_child(text);

            this._dot = _makeStatusDot(false);
            this._line.add_child(this._dot);

            this.add_child(this._line);

            this._copyButtons = null;
        }

        /**
         * @param {{title: string, subtitle: string, online: boolean,
         *          copyIconName: string,
         *          copyTargets: {label: string, value: string}[],
         *          onCopy: (value: string) => void}} opts
         */
        update({ title, subtitle, online, copyIconName, copyTargets, onCopy }) {
            this._title.text = title;
            this._subtitle.text = subtitle;
            this._subtitle.visible = !!subtitle;

            _setStatusDot(this._dot, online);

            // The buttons depend on the current IP, the Magic DNS state and
            // the setting, so rebuild rather than patch: a stale one here
            // would copy an address the device no longer has.
            this._copyButtons?.destroy();
            this._copyButtons = null;
            if (copyTargets.length === 0) return;

            this._copyButtons = _makeCopyButtons({
                iconName: copyIconName,
                targets: copyTargets,
                onCopy,
            });
            this._line.add_child(this._copyButtons);
        }

        activate(_event) {
            // No-op: clicking the row body must not close the menu.
        }
    },
);
