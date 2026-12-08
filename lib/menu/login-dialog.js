// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { loginServerUrl } from '../util.js';
import { dialogTitle } from './rows.js';

export const HeadscaleLoginDialog = GObject.registerClass(
    class HeadscaleLoginDialog extends ModalDialog.ModalDialog {
        _init({ extension, onLogin }) {
            super._init({ styleClass: 'tailscale-send-dialog' });
            this.contentLayout.add_child(dialogTitle(extension, _('Login to Headscale')));

            const label = new St.Label({
                text: _('Server URL'),
                style_class: 'tailscale-send-subtitle',
            });
            const entry = new St.Entry({
                style_class: 'tailscale-port-entry',
                hint_text: 'https://headscale.example.com',
                label_actor: label,
                can_focus: true,
                x_expand: true,
            });
            const error = new St.Label({
                text: _('Enter a valid server URL starting with https:// or http://.'),
                style_class: 'tailscale-send-hint',
                visible: false,
            });
            error.clutter_text.line_wrap = true;
            this.contentLayout.add_child(label);
            this.contentLayout.add_child(entry);
            this.contentLayout.add_child(error);

            const submit = () => {
                if (this.state === ModalDialog.State.CLOSING) return;
                const url = loginServerUrl(entry.get_text());
                if (!url) {
                    error.show();
                    entry.grab_key_focus();
                    return;
                }
                this.close();
                onLogin(url);
            };
            entry.clutter_text.connectObject(
                'activate', submit,
                'text-changed', () => error.hide(),
                this);

            this.setButtons([
                { label: _('Cancel'), action: () => this.close(), key: Clutter.KEY_Escape },
                { label: _('Login'), action: submit, default: true },
            ]);
            this.setInitialKeyFocus(entry.clutter_text);
        }
    },
);
