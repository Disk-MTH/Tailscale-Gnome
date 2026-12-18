// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { pageOf } from './page.js';
import { peerEqual } from '../tailscale-parse.js';

// The menu owns every actor here. Keep the pager alive across page changes
// so a button never destroys itself in its own clicked handler.
export class NodeList {
    constructor(section, onPage, rebind = null) {
        this._rebind = rebind;
        this._rows = [];
        this._page = 0;
        this._pager = new PopupMenu.PopupBaseMenuItem({
            reactive: false, can_focus: false,
        });
        this._pager.visible = false;
        const button = (label, delta) => {
            const btn = new St.Button({
                label, style_class: 'button', can_focus: true, x_expand: true,
            });
            btn.connect('clicked', () => {
                this._page += delta;
                this._paint();
                onPage(this._page);
            });
            return btn;
        };
        this._back = button(_('Previous'), -1);
        this._next = button(_('Next'), 1);
        this._counter = new St.Label();
        this._pager.add_child(this._back);
        this._pager.add_child(this._counter);
        this._pager.add_child(this._next);
        this._list = new PopupMenu.PopupMenuSection();
        section.addMenuItem(this._pager);
        section.addMenuItem(this._list);
    }

    update(items, create, options, page = this._page) {
        this._items = items;
        this._create = create;
        this._options = options;
        this._page = page;
        this._paint();
    }

    _paint() {
        const { page, count, items } = pageOf(this._items, this._page);
        this._page = page;
        this._pager.visible = count > 1;
        this._counter.text = `${page + 1}/${count}`;
        this._back.reactive = this._back.can_focus = page > 0;
        this._next.reactive = this._next.can_focus = page + 1 < count;
        // A searched exit list keeps at most one page of reusable actors.
        // Peer rows have variable copy/test controls and are replaced only
        // when their inputs change.
        for (let i = this._rows.length - 1; i >= items.length; i--) {
            const { row } = this._rows[i];
            if (row.active) row.active = false;
            if (this._rebind) {
                row.visible = false;
            } else {
                row.destroy();
                this._rows.pop();
            }
        }
        items.forEach((peer, i) => {
            const previous = this._rows[i];
            if (previous) {
                const { row } = previous;
                if (!row.visible) row.visible = true;
                if (previous.options === this._options && peerEqual(previous.peer, peer))
                    return;
                if (row.active) row.active = false;
                if (this._rebind) {
                    this._rebind(row, peer);
                    previous.peer = peer;
                    previous.options = this._options;
                    return;
                }
                row.destroy();
            }
            const row = this._create(peer);
            this._list.addMenuItem(row, i);
            this._rows[i] = { peer, row, options: this._options };
        });
    }
}
