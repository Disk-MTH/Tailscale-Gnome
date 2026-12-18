// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { verticalBox } from '../compat.js';
import { measure } from '../iperf.js';
import { fmt } from '../util.js';
import { dialogTitle } from './rows.js';

function pathLabel(path) {
    if (path.kind === 'direct') return _('Direct');
    if (path.kind === 'peer-relay') return _('Peer relay');
    return fmt(_('DERP relay (%s)'), path.region);
}

function failureMessage(error) {
    switch (error.message) {
    case 'missing':
        return _('iperf3 is not installed');
    case 'peer':
        return _('The peer is no longer available on this connection.');
    case 'timeout':
        return _('The speed test timed out.');
    default:
        return _('Test failed. Check the iperf3 server on the peer and access to TCP port 5201.');
    }
}

function metric(layout, title) {
    const row = new St.BoxLayout({ style_class: 'tailscale-test-row' });
    const label = new St.Label({ text: title, x_expand: true });
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = true;
    row.add_child(label);
    const value = new St.Label({ text: '—', style_class: 'tailscale-test-value' });
    row.add_child(value);
    layout.add_child(row);
    return value;
}

function hint(layout, text = '') {
    const label = new St.Label({ text, style_class: 'tailscale-test-hint' });
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = true;
    layout.add_child(label);
    return label;
}

export const SpeedTestDialog = GObject.registerClass(
    class SpeedTestDialog extends ModalDialog.ModalDialog {
        _init({ extension, name, target, readStatus }) {
            super._init({ styleClass: 'tailscale-send-dialog' });
            this._target = target;
            this._readStatus = readStatus;
            this._run = null;
            this.connect('destroy', () => this._run?.cancel());

            const layout = this.contentLayout;
            layout.add_child(dialogTitle(extension, _('Peer speed test')));
            layout.add_child(new St.Label({
                text: name === target.remote ? name : `${name}  ·  ${target.remote}`,
                style_class: 'tailscale-test-peer',
            }));
            this._results = verticalBox({ visible: false });
            layout.add_child(this._results);
            this._upload = metric(this._results, _('Upload'));
            this._upPath = hint(this._results);
            this._download = metric(this._results, _('Download'));
            this._downPath = hint(this._results);
            this._rtt = metric(this._results, _('TCP latency during upload'));
            this._status = hint(layout, _('Each direction runs for 5 seconds and can use a lot of data.'));
            this._setup = hint(layout, _('Run this command on the peer before testing.') +
                `\niperf3 -s -B ${target.remote}`);
            this._buttons(_('Start test'));
        }

        close() {
            this._run?.cancel();
            super.close();
        }

        _buttons(label) {
            const buttons = [{
                label: label ? _('Close') : _('Cancel'),
                action: () => this.close(), key: Clutter.KEY_Escape,
            }];
            if (label)
                buttons.push({ label, action: () => this._start(), default: true });
            this.setButtons(buttons);
            if (this.state === ModalDialog.State.OPENED)
                this.dialogLayout.initialKeyFocus.grab_key_focus();
        }

        async _start() {
            if (this._run || this.state === ModalDialog.State.CLOSING) return;
            const run = new Gio.Cancellable();
            this._run = run;
            this._buttons(null);
            this._setup.hide();
            this._results.show();
            this._upload.text = this._download.text = this._rtt.text = '—';
            this._upPath.text = this._downPath.text = '';
            const format = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

            let uploaded = false;
            try {
                for (const reverse of [false, true]) {
                    const value = reverse ? this._download : this._upload;
                    const path = reverse ? this._downPath : this._upPath;
                    this._status.text = reverse ? _('Testing download…') : _('Testing upload…');
                    const paths = [];
                    const result = await measure(this._target, reverse, run, this._readStatus, sample => {
                        const label = pathLabel(sample);
                        if (paths[paths.length - 1] !== label) paths.push(label);
                        path.text = paths.join(' → ');
                    });
                    if (run.is_cancelled()) return;
                    value.text = fmt(_('%s Mbps'), format.format(result.mbps));
                    if (!reverse) uploaded = true;
                    if (result.rtt !== null)
                        this._rtt.text = fmt(_('%s ms'), format.format(result.rtt));
                    if (!path.text) path.text = _('Path unavailable');
                }
                this._status.text = _('Test complete');
            } catch (error) {
                if (run.is_cancelled()) return;
                this._results.visible = uploaded;
                this._status.text = failureMessage(error);
                this._setup.show();
            } finally {
                if (!run.is_cancelled()) {
                    this._run = null;
                    this._buttons(_('Test again'));
                }
            }
        }
    },
);
