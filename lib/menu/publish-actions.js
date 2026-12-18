// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Category, Notifier } from '../notify.js';
import { fmt } from '../util.js';
import { entryPorts } from './publish-dialog.js';

// The dialog supplies the selected entry or form values. Keep all user
// feedback here, including failures detected before a CLI command runs.
export function publishActions(client, funnel, lifetime) {
    const category = funnel ? Category.FUNNEL : Category.SERVE;
    const generation = client.profileGeneration;

    function feedback(pending, success, action) {
        return Notifier.withFeedback(category, pending, success, async () => {
            if (lifetime.is_cancelled() || generation !== client.profileGeneration)
                return { ok: false, cancelled: true };
            const result = await action();
            switch (result.reason) {
            case 'changed':
                return { ok: false, message: _('Services or account changed. Check the list and retry.') };
            case 'unavailable':
                return { ok: false, message: _('Could not verify the current services. Try again.') };
            case 'busy':
                return { ok: false, message: _('A Serve or Funnel change is already in progress.') };
            default:
                return result;
            }
        });
    }

    async function onAdd(pick) {
        const target = (pick.target ?? '').trim();
        if (!target) {
            Notifier.notify({ category, level: 'error', message: _('Enter a local target') });
            return;
        }
        const spec = { ...pick, target };
        const label = entryPorts(spec);
        const result = await feedback(
            fmt(funnel ? _('Adding funnel %s') : _('Sharing %s'), label),
            fmt(funnel ? _('Funnel added %s') : _('Shared %s'), label),
            () => funnel ? client.addFunnel(spec) : client.addServe(spec),
        );
        if (!result?.notEnabled || lifetime.is_cancelled() || generation !== client.profileGeneration)
            return;
        try {
            Gio.AppInfo.launch_default_for_uri(result.url, null);
        } catch {
            Notifier.notify({
                category, level: 'error', message: fmt(_('Could not open %s'), result.url),
            });
            return;
        }
        Notifier.notify({
            category, level: 'info',
            message: funnel
                ? _('Approve Funnel in the browser, then retry.')
                : _('Approve it in the browser, then retry.'),
        });
    }

    function onRemove(entry) {
        const label = entryPorts(entry);
        return feedback(
            fmt(funnel ? _('Removing funnel %s') : _('Stopping %s'), label),
            fmt(funnel ? _('Funnel removed %s') : _('Stopped sharing %s'), label),
            () => funnel ? client.removeFunnel(entry) : client.removeServe(entry),
        );
    }

    function onRemoveAll() {
        return feedback(
            funnel ? _('Removing all funnels') : _('Stopping every shared service'),
            funnel ? _('All funnels removed') : _('Nothing is shared any more'),
            () => funnel ? client.removeAllFunnels() : client.removeAllServes(),
        );
    }

    return { onAdd, onRemove, onRemoveAll };
}
