// SPDX-FileCopyrightText: 2026 Disk_MTH
// SPDX-License-Identifier: GPL-2.0-or-later

// What the poll is allowed to skip, and what it must carry forward when it
// does. The client runs four commands for a full snapshot but only two on
// the timer, because the other two feed rows that cannot be seen while the
// menu is closed. That saving is only free as long as the snapshot keeps
// reporting the last full answer for them, which is what these check.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { suite, test, assertTrue, assertEq, assertDeepEq } from './harness.js';
import { TailscaleClient } from '../lib/tailscale.js';

// refresh() walks PATH before it runs anything and answers from the probe
// alone when the CLI is missing, so these would test nothing on a machine
// without Tailscale. A stub on PATH makes the probe say yes wherever the
// suite runs; it is never executed, because _run is replaced below.
(function stubBinaryOnPath() {
    const dir = GLib.dir_make_tmp('tailscale-gnome-tests-XXXXXX');
    const stub = Gio.File.new_for_path(GLib.build_filenamev([dir, 'tailscale']));
    stub.replace_contents('#!/bin/sh\nexit 1\n', null, false,
        Gio.FileCreateFlags.NONE, null);
    GLib.chmod(stub.get_path(), 0o755);
    GLib.setenv('PATH', `${dir}:${GLib.getenv('PATH')}`, true);
})();

// The harness is synchronous and refresh() is not. Nothing here waits on a
// real child (_run is stubbed), so driving the default main context until
// the promise settles is enough, and keeps the assertions inline.
function settle(promise) {
    let done = false;
    let value = null;
    let failure = null;
    promise.then(
        (v) => { value = v; done = true; },
        (e) => { failure = e; done = true; },
    );
    const ctx = GLib.MainContext.default();
    while (!done) ctx.iteration(true);
    if (failure) throw failure;
    return value;
}

// Same idea for the one thing that cannot be awaited: a GLib timer firing.
// The deadline is a source of its own so the loop always has something to
// wake it, rather than blocking forever on a timer that never came.
function driveUntil(predicate, timeoutMs = 5000) {
    let expired = false;
    const deadlineId = GLib.timeout_add(
        GLib.PRIORITY_DEFAULT, timeoutMs, () => {
            expired = true;
            return GLib.SOURCE_REMOVE;
        });
    const ctx = GLib.MainContext.default();
    while (!predicate() && !expired) ctx.iteration(true);
    if (!expired) GLib.source_remove(deadlineId);
    return predicate();
}

const STATUS = JSON.stringify({
    BackendState: 'Running',
    Self: {
        DNSName: 'box.tail1234.ts.net.',
        TailscaleIPs: ['100.64.0.1'],
        Online: true,
        CapMap: {},
    },
    Peer: {},
    CurrentTailnet: { Name: 'example.com' },
    User: {},
});
const PREFS = JSON.stringify({
    WantRunning: true, ExitNodeID: '', OperatorUser: 'someone',
});
const SWITCH = 'ID    Tailnet        Account\n' +
               'abc   example.com    me@example.com*\n';
const FUNNEL = JSON.stringify({
    TCP: { 443: { HTTPS: true } },
    Web: {
        'box.tail1234.ts.net:443': {
            Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } },
        },
    },
    AllowFunnel: { 'box.tail1234.ts.net:443': true },
});

// Stands in for a LocalAPI answer that is a refusal rather than a body.
const REFUSED = Symbol('403');

// A client whose commands never leave the process: _run is the single
// funnel every CLI read goes through, so replacing it both stubs the
// answers and records exactly which commands a refresh asked for. The
// LocalAPI is switched off unless a test hands it answers of its own, or
// a machine running the suite with a live tailscaled would answer from
// the real daemon instead.
function fakeClient({ api = null } = {}) {
    const client = new TailscaleClient({ pollSeconds: 3 });
    client._stopTimer();
    client._startWatch = () => {};
    const apiCalls = [];
    client._localApiJson = (path) => {
        apiCalls.push(path);
        const body = api?.[path];
        if (body === undefined) return Promise.resolve(null);
        if (body === REFUSED) return Promise.resolve({ status: 403 });
        return Promise.resolve({ status: 200, json: body });
    };
    const calls = [];
    const ok = (stdout) => ({ ok: true, code: 0, stdout, stderr: '' });
    client._run = (args) => {
        const cmd = args.join(' ');
        calls.push(cmd);
        switch (cmd) {
        case 'status --json':          return ok(STATUS);
        case 'debug prefs':            return ok(PREFS);
        case 'switch --list':          return ok(SWITCH);
        case 'funnel status --json':   return ok(FUNNEL);
        default:                       return { ok: false, code: 1, stdout: '', stderr: '' };
        }
    };
    return { client, calls, apiCalls };
}

suite('account reauthentication', () => {
    function switchProfile(prefs, backendState, loginResult = { ok: true }) {
        const { client } = fakeClient();
        const calls = [];
        client._snapshot = { ...client.snapshot, canControl: true };
        client._run = (args) => {
            calls.push(args);
            return { ok: true, code: 0, stdout: '', stderr: '' };
        };
        client._fetchStatus = async () => ({ json: { BackendState: backendState } });
        client._fetchPrefs = async () => prefs;
        client.login = async (server) => {
            calls.push(['login', server]);
            return loginResult;
        };
        client.refresh = async () => {};
        try {
            const result = settle(client.switchAccount('abc'));
            return { result, calls };
        } finally {
            client.destroy();
        }
    }

    test('reauthenticates at the target profile’s control server', () => {
        const server = 'https://headscale.example.com';
        const { result, calls } = switchProfile({ ControlURL: server }, 'NeedsLogin');
        assertTrue(result.ok);
        assertDeepEq(calls, [['switch', 'abc'], ['login', server]]);
    });

    test('uses the default server when the profile has no explicit server', () => {
        const { calls } = switchProfile({ LoggedOut: true, ControlURL: '' }, 'Stopped');
        assertDeepEq(calls, [['switch', 'abc'], ['login', null]]);
    });

    test('connects a valid profile without starting a new login', () => {
        const { calls } = switchProfile({ ControlURL: 'https://headscale.example.com' }, 'Stopped');
        assertDeepEq(calls, [['switch', 'abc'], ['up']]);
    });

    test('skips up when switch already connected the target profile', () => {
        const { calls } = switchProfile({ ControlURL: 'https://headscale.example.com' }, 'Running');
        assertDeepEq(calls, [['switch', 'abc']]);
    });

    test('never guesses the login server if preferences are unreadable', () => {
        const { result, calls } = switchProfile(null, 'NeedsLogin');
        assertEq(result.ok, false);
        assertDeepEq(calls, [['switch', 'abc']]);
    });

    test('a refused up makes the switch fail even on exit zero', () => {
        const { client } = fakeClient();
        client._snapshot = { ...client.snapshot, canControl: true };
        client._fetchStatus = async () => ({ json: { BackendState: 'Stopped' } });
        client._fetchPrefs = async () => ({});
        client.refresh = async () => {};
        client._run = ([cmd]) => ({
            ok: true, code: 0, stdout: '', stderr: cmd === 'up' ? 'Access denied' : '',
        });
        const result = settle(client.switchAccount('abc'));
        assertEq(result.ok, false);
        assertTrue(result.denied);
        client.destroy();
    });

    test('reports a login that failed to start', () => {
        const { result } = switchProfile({}, 'NeedsLogin', { ok: false, message: 'login failed' });
        assertDeepEq(result, { ok: false, message: 'login failed', denied: false });
    });

    test('rejects an invalid server before starting an elevated command', () => {
        const { client } = fakeClient();
        try {
            const result = settle(client.login('--force-reauth'));
            assertDeepEq(result, { ok: false, message: 'Invalid login server URL' });
        } finally {
            client.destroy();
        }
    });
});

suite('refresh: which commands run', () => {
    test('a full refresh asks all four', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh());
        // Sorted: the four run concurrently, and the three that try the
        // socket first reach the CLI a turn later than the one that does not.
        assertDeepEq([...calls].sort(), [
            'debug prefs', 'funnel status --json', 'status --json', 'switch --list',
        ]);
        client.destroy();
    });

    test('the timer\'s poll asks only the two the panel needs', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh());
        calls.length = 0;
        settle(client.refresh({ full: false }));
        assertDeepEq(calls, ['status --json', 'debug prefs']);
        client.destroy();
    });

    // The saving lives or dies on which of the two the timer calls, and
    // that is a GLib source rather than an argument, so it is worth
    // watching one actually fire: a timer quietly put back on the full
    // refresh would pass every other test in this file.
    test('the timer really arms the light one', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh());          // prime: installed, so 1s cadence
        client._pollSeconds = 1;
        calls.length = 0;
        client._restartTimer();
        assertTrue(driveUntil(() => calls.length >= 2), 'the timer fired');
        assertDeepEq(calls, ['status --json', 'debug prefs']);
        client.destroy();
    });
});

suite('refresh: what the light poll carries forward', () => {
    test('accounts, funnels and canControl survive it', () => {
        const { client } = fakeClient();
        const full = settle(client.refresh());
        assertEq(full.accounts.length, 1, 'the full refresh found the profile');
        assertEq(full.funnels.length, 1, 'the full refresh found the funnel');

        const light = settle(client.refresh({ full: false }));
        assertDeepEq(light.accounts, full.accounts);
        assertDeepEq(light.funnels, full.funnels);
        assertEq(light.canControl, full.canControl);
        assertEq(light.running, full.running);
        client.destroy();
    });

    test('nothing survives the binary going away', () => {
        const { client } = fakeClient();
        settle(client.refresh());
        // What _goMissing() resets. _knownAccounts is deliberately not in
        // here: it is what lets the menu offer switching once a package is
        // installed again.
        client._goMissing();
        assertDeepEq(client._lastFunnels, []);
        assertDeepEq(client._lastAccounts, { accounts: [], denied: false });
        client.destroy();
    });
});

suite('refresh: a full request landing on a running one', () => {
    test('a burst of full requests awaits exactly one follow-up', () => {
        const { client, calls } = fakeClient();
        client.refresh({ full: false });
        const a = client.refresh();
        const b = client.refresh();
        assertTrue(a === b);
        const result = settle(b);
        assertEq(result.accounts.length, 1);
        assertEq(calls.filter(cmd => cmd === 'status --json').length, 2);
        assertEq(calls.filter(cmd => cmd === 'switch --list').length, 1);
        client.destroy();
    });

    test('light requests share the running poll', () => {
        const { client, calls } = fakeClient();
        const a = client.refresh({ full: false });
        const b = client.refresh({ full: false });
        assertTrue(a === b);
        settle(b);
        assertEq(calls.length, 2);
        client.destroy();
    });

    test('disable prevents pending reads and retries from starting', () => {
        const { client, calls } = fakeClient();
        client.refresh({ full: false });
        const pending = client.refresh();
        client.destroy();
        settle(pending);
        settle(client.refresh());
        assertDeepEq(calls, []);
        assertEq(client._timerId, 0);
    });
});

// The point of issue #9: a daemon that answers on its socket must not cost
// a process per poll. The CLI is only the way in when the socket is not.
suite('refresh: the LocalAPI comes first', () => {
    const API = {
        '/localapi/v0/status': JSON.parse(STATUS),
        '/localapi/v0/prefs': JSON.parse(PREFS),
        '/localapi/v0/serve-config': JSON.parse(FUNNEL),
    };

    test('a light poll answered by the socket starts nothing', () => {
        const { client, calls, apiCalls } = fakeClient({ api: API });
        const snap = settle(client.refresh({ full: false }));
        assertDeepEq(calls, []);
        assertDeepEq(apiCalls, ['/localapi/v0/status', '/localapi/v0/prefs']);
        assertEq(snap.running, true);
        client.destroy();
    });

    const PROFILE = {
        ID: 'abc', Name: 'me@example.com',
        NetworkProfile: { DomainName: 'example.com' },
    };
    const WITH_PROFILES = {
        ...API,
        '/localapi/v0/profiles/current': PROFILE,
        '/localapi/v0/profiles/': [PROFILE],
    };

    test('external switch invalidates services, current profile and permissions in one poll', () => {
        const api = { ...WITH_PROFILES };
        const { client, calls } = fakeClient({ api });
        const first = settle(client.refresh());
        assertEq(first.funnels.length, 1);
        api['/localapi/v0/status'] = {
            ...JSON.parse(STATUS), CurrentTailnet: { Name: 'second' },
        };
        api['/localapi/v0/profiles/'] = REFUSED;
        api['/localapi/v0/serve-config'] = {};
        const second = settle(client.refresh({ full: false }));
        assertEq(second.canControl, false);
        assertEq(second.accounts[0].current, false);
        assertDeepEq(second.funnels, []);
        assertDeepEq(second.serves, []);
        assertDeepEq(calls, []);
        client.destroy();
    });

    test('so does a full one, the profile list included', () => {
        const { client, calls } = fakeClient({ api: WITH_PROFILES });
        const snap = settle(client.refresh());
        assertDeepEq(calls, []);
        assertEq(snap.funnels.length, 1, 'the serve config came off the socket');
        assertDeepEq(snap.accounts, [
            { id: 'abc', tailnet: 'example.com', account: 'me@example.com', current: true },
        ]);
        assertEq(snap.canControl, true);
        client.destroy();
    });

    // The daemon lists profiles to its operator only. Its 403 is what
    // canControl is read from, exactly as the CLI's "Access denied" was.
    test('a refused profile list is no operator, with the last list kept', () => {
        const { client, calls } = fakeClient({ api: WITH_PROFILES });
        settle(client.refresh());
        client._localApiJson = (path) => Promise.resolve(
            path.startsWith('/localapi/v0/profiles/')
                ? { status: 403 }
                : { status: 200, json: WITH_PROFILES[path] });
        const snap = settle(client.refresh());
        assertEq(snap.canControl, false);
        assertEq(snap.accounts.length, 1, 'switching stays reachable');
        assertDeepEq(calls, [], 'the refusal is the answer: no CLI to ask');
        client.destroy();
    });

    test('a profile list the socket cannot give comes from the CLI', () => {
        const { client, calls } = fakeClient({ api: API });
        const snap = settle(client.refresh());
        assertDeepEq(calls, ['switch --list']);
        assertEq(snap.accounts.length, 1);
        client.destroy();
    });

    test('so does a status the daemon answers with an error', () => {
        const { client, calls } = fakeClient({
            api: { ...API, '/localapi/v0/status': REFUSED },
        });
        settle(client.refresh({ full: false }));
        assertDeepEq(calls, ['status --json']);
        client.destroy();
    });

    test('one read of the serve config fills both Funnel and Serve', () => {
        const served = {
            ...JSON.parse(FUNNEL),
            TCP: { ...JSON.parse(FUNNEL).TCP, 5432: { TCPForward: '127.0.0.1:5432' } },
        };
        const { client } = fakeClient({
            api: { ...WITH_PROFILES, '/localapi/v0/serve-config': served },
        });
        const snap = settle(client.refresh());
        assertEq(snap.funnels.length, 1);
        assertEq(snap.serves.length, 1);
        assertEq(snap.serves[0].kind, 'tcp');
        // And the light poll carries both forward.
        const light = settle(client.refresh({ full: false }));
        assertDeepEq(light.serves, snap.serves);
        client.destroy();
    });

    test('the serve config\'s `null` is no funnels, as from the CLI', () => {
        const { client } = fakeClient({
            api: { ...API, '/localapi/v0/serve-config': null },
        });
        assertDeepEq(settle(client.refresh()).funnels, []);
        client.destroy();
    });

    test('a socket that does not answer falls back to the CLI', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh({ full: false }));
        assertDeepEq(calls, ['status --json', 'debug prefs']);
        client.destroy();
    });
});

suite('connection paths', () => {
    const withPeer = JSON.stringify({
        ...JSON.parse(STATUS),
        Peer: {
            a: {
                ID: 'a', HostName: 'paris', DNSName: 'paris.tail1234.ts.net.',
                TailscaleIPs: ['100.64.0.2'], Online: true, Active: true,
                Relay: 'par', CurAddr: '',
            },
        },
    });
    const pathClient = () => {
        const fake = fakeClient();
        const run = fake.client._run;
        fake.client._run = (args) => args.join(' ') === 'status --json'
            ? { ok: true, code: 0, stdout: withPeer, stderr: '' }
            : run(args);
        return fake;
    };

    test('off by default: the snapshot is what it always was', () => {
        const { client } = pathClient();
        const snap = settle(client.refresh());
        assertEq(snap.peers[0].path, null);
        client.destroy();
    });

    test('on, every peer says how it is reached', () => {
        const { client } = pathClient();
        client.setTrackPaths(true);
        const snap = settle(client.refresh());
        assertDeepEq(snap.peers[0].path, { kind: 'derp', region: 'par' });
        client.destroy();
    });
});

suite('timer cadence', () => {
    test('the user\'s interval while nothing else says when to look', () => {
        const { client } = fakeClient();
        assertEq(client._timerSeconds(), 3);
        client.destroy();
    });

    test('a safety net only, while the IPN bus is live', () => {
        const { client } = fakeClient();
        client._watch = { live: true, stop: () => {} };
        assertEq(client._timerSeconds(), 60);
        // A user who asked for less often than that still gets less often.
        client._pollSeconds = 60;
        assertEq(client._timerSeconds(), 60);
        client.destroy();
    });

    test('a subscription not yet answered does not count', () => {
        const { client } = fakeClient();
        client._watch = { live: false, stop: () => {} };
        assertEq(client._timerSeconds(), 3);
        client.destroy();
    });

    test('the user\'s interval while the menu shows connection types', () => {
        const { client } = fakeClient();
        client._watch = { live: true, stop: () => {} };
        client.setFastPoll(true);
        assertEq(client._timerSeconds(), 3);
        client.setFastPoll(false);
        assertEq(client._timerSeconds(), 60);
        client.destroy();
    });

    test('a timer stopped by teardown is not put back', () => {
        const { client } = fakeClient();
        client.destroy();
        client.setFastPoll(true);
        assertEq(client._timerId, 0);
    });
});

suite('IPN bus activity', () => {
    test('a burst of messages is one refresh', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh());
        calls.length = 0;
        client._busActivity();
        client._busActivity();
        client._busActivity();
        assertTrue(driveUntil(() => client._busSettleId === 0 && !client._inflight),
            'the settle timer ran');
        assertDeepEq(calls, ['status --json', 'debug prefs']);
        client.destroy();
    });

    test('a message landing on a running refresh waits for it', () => {
        const { client, calls } = fakeClient();
        settle(client.refresh());
        calls.length = 0;
        client._inflight = true;
        client._busActivity();
        // Long enough for the settle timer to fire at least once.
        driveUntil(() => false, 600);
        assertDeepEq(calls, [], 'nothing ran on top of the running one');
        client._inflight = false;
        assertTrue(driveUntil(() => calls.length >= 2), 'it ran once that one was done');
        client.destroy();
    });

    test('teardown drops a pending one', () => {
        const { client } = fakeClient();
        client._busActivity();
        assertTrue(client._busSettleId !== 0);
        client.destroy();
        assertEq(client._busSettleId, 0);
    });
});

suite('Serve and Funnel edits recheck the daemon', () => {
    const config = '/localapi/v0/serve-config';
    const status = '/localapi/v0/status';
    const spec = { kind: 'https', httpsPort: 443, target: '8080', path: '/' };
    function fixture() {
        const api = {
            [status]: JSON.parse(STATUS),
            [config]: JSON.parse(FUNNEL),
            '/localapi/v0/prefs': JSON.parse(PREFS),
            '/localapi/v0/profiles/': [],
            '/localapi/v0/profiles/current': {},
        };
        const { client, calls } = fakeClient({ api });
        const snapshot = settle(client.refresh());
        return { api, client, calls, entry: snapshot.funnels[0] };
    }

    test('a new private route blocks publication despite an empty menu', () => {
        const { api, client } = fixture();
        api[config] = {};
        settle(client.refresh());
        api[config] = { ...JSON.parse(FUNNEL), AllowFunnel: {} };
        const result = settle(client.addFunnel(spec));
        assertEq(result.ok, false);
        assertTrue(result.message.includes('shared with Serve'));
        assertEq(client.snapshot.serves.length, 1);
        client.destroy();
    });

    test('external changes to a target block removal and refresh the menu', () => {
        const { api, client, calls, entry } = fixture();
        api[config].Web['box.tail1234.ts.net:443'].Handlers['/'].Proxy = 'http://localhost:9000';
        const result = settle(client.removeFunnel(entry));
        assertEq(result.reason, 'changed');
        assertDeepEq(calls, []);
        assertEq(client.snapshot.funnels[0].target, 'http://localhost:9000');
        client.destroy();
    });

    test('a profile switch blocks even an otherwise identical command', () => {
        const { api, client, calls, entry } = fixture();
        api[status].Self.ID = 'another-device';
        assertEq(settle(client.removeFunnel(entry)).reason, 'changed');
        assertDeepEq(calls, []);
        client.destroy();
    });

    test('an unreadable configuration cannot be treated as an empty one', () => {
        const { api, client } = fixture();
        delete api[config];
        client._run = () => ({ ok: true, stdout: 'broken JSON', stderr: '' });
        assertEq(settle(client.addServe(spec)).reason, 'unavailable');
        client.destroy();
    });

    test('a second edit is refused until the first has refreshed', () => {
        const { client, entry } = fixture();
        const first = client.removeServe(entry);
        const second = client.removeFunnel(entry);
        assertEq(settle(second).reason, 'busy');
        assertEq(settle(first).reason, 'changed');
        client.destroy();
    });

    test('bulk removal stops before an intervening replacement', () => {
        const { client, api } = fixture();
        const handlers = api[config].Web['box.tail1234.ts.net:443'].Handlers;
        handlers['/docs'] = { Proxy: 'http://localhost:4000' };
        settle(client.refresh());
        const writes = [];
        client._run = args => {
            writes.push(args);
            delete handlers['/'];
            handlers['/docs'].Proxy = 'http://localhost:5000';
            return { ok: true, stdout: '', stderr: '' };
        };
        assertEq(settle(client.removeAllFunnels()).reason, 'changed');
        assertDeepEq(writes, [['funnel', '--https=443', '--set-path=/', 'off']]);
        client.destroy();
    });

    test('a successful CLI fallback still allows an unchanged removal', () => {
        const { client, api, entry } = fixture();
        delete api[config];
        const writes = [];
        client._run = args => {
            if (args[1] === 'status')
                return { ok: true, stdout: writes.length ? 'null' : FUNNEL, stderr: '' };
            writes.push(args);
            return { ok: true, stdout: '', stderr: '' };
        };
        assertTrue(settle(client.removeFunnel(entry)).ok);
        assertEq(writes.length, 1);
        assertDeepEq(client.snapshot.funnels, []);
        client.destroy();
    });
});
