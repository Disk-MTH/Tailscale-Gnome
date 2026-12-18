// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// Entry point: `make test`, or `gjs -m tests/run.js`.
import System from 'system';

import { report } from './harness.js';

import './client-poll.test.js';
import './diagnostics.test.js';
import './localapi.test.js';
import './nautilus-selection.test.js';
import './notify-policy.test.js';
import './page.test.js';
import './spawn.test.js';
import './tailscale.test.js';
import './util.test.js';
import './watchers.test.js';

// Run asynchronous suites after the synchronous GLib main-context tests.
await import('./file-picker.test.js');
await import('./taildrop.test.js');
// This suite replaces PATH across awaits. Run it in isolation.
await import('./serve.test.js');

System.exit(report());
