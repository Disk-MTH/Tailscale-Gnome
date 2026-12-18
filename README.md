<!-- markdownlint-disable MD033 MD041 -->
[![GNOME Extensions downloads](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fextensions.gnome.org%2Fextension-info%2F%3Fpk%3D10017&query=%24.downloads&label=downloads&style=flat-square&logo=gnome&logoColor=white&color=4A86CF)](https://extensions.gnome.org/extension/10017/tailscale/)
[![GNOME Shell 46 to 51](https://img.shields.io/badge/GNOME_Shell-46%20%E2%86%92%2051-4A86CF?style=flat-square&logo=gnome&logoColor=white)](https://release.gnome.org/)
[![Latest release](https://img.shields.io/github/v/release/Disk-MTH/Tailscale-Gnome?style=flat-square&logo=github&label=release&color=4A86CF)](https://github.com/Disk-MTH/Tailscale-Gnome/releases/latest)
[![License: GPL-2.0-or-later](https://img.shields.io/badge/license-GPL--2.0--or--later-3DA639?style=flat-square)](./LICENSE)
[![Translations: EN | FR | DE | IT](https://img.shields.io/badge/i18n-EN%20%7C%20FR%20%7C%20DE%20%7C%20IT-6E56CF?style=flat-square)](./po)

# Tailscale for GNOME

<a href="https://extensions.gnome.org/extension/10017/tailscale/"><img align="left" width="210" src="https://raw.githubusercontent.com/andyholmes/gnome-shell-extensions-badge/master/get-it-on-ego.svg" alt="Get it on GNOME Extensions"></a>

**The complete Tailscale VPN client for the GNOME Shell Quick Settings.**
Connect, switch accounts, manage exit nodes, share services with Serve and
Funnel, and send or receive files with Taildrop, all without leaving the panel or opening a
terminal. Built for GNOME Shell 46 through 51, on Wayland and Xorg.

<br>

<p align="center">
  <a href="https://extensions.gnome.org/extension/10017/tailscale/"><img width="620" src="icons/store-banner.png" alt="Tailscale for GNOME: the Quick Settings menu with peers, exit node and Magic DNS toggles, the Manage Funnels dialog publishing a local port, and the Send via Taildrop dialog with a file list and peer picker"></a>
  <br>
  <sub><b>Left:</b> the Quick Settings menu, peers, exit node, Magic DNS, accepted routes, and the Taildrop and Funnel entry points. &nbsp;·&nbsp; <b>Top right:</b> the Funnel manager. &nbsp;·&nbsp; <b>Bottom right:</b> the Taildrop send dialog.</sub>
</p>

> **Note on development.** This extension was built based on functional specs and requirements, with AI assistance used for code generation and iterative refinement.
> While the code is tested and reliable for daily use, you might still encounter edge cases.
> Bug reports and contributions are very welcome!

> **Trademark notice.** This project is an independent, community-built
> extension. It is **not affiliated with, sponsored by, or endorsed by
> Tailscale Inc.** "Tailscale" is a trademark of Tailscale Inc., used
> here in a purely nominative sense to describe what the extension
> integrates with.

## If the menu runs off your screen

Long Peers and Exit node lists scroll inside their own submenus. On a short
screen, at a large text scale, or with other Quick Settings extensions,
the Quick Settings popup as a whole can still extend past the bottom edge.

That is a GNOME limitation rather than something this extension can fix from
the inside, and the fix for it,
[gnome-shell!3272](https://gitlab.gnome.org/GNOME/gnome-shell/-/merge_requests/3272),
has been open since April 2024 without landing.

Until it does,
[**Quick Settings Scroll**](https://extensions.gnome.org/extension/10660/quick-settings-scroll/)
makes the menu scroll instead of overflowing. It is a separate extension by
the same author, with no preferences and nothing to configure, and it helps
with any extension that crowds the menu, not only this one.
([source](https://github.com/Disk-MTH/Quick-Settings-Scroll))

## Features

| Feature | What it does |
| ------- | ------------- |
| **Connect** | One-click connect / disconnect and account switching, with a panel icon next to Wi-Fi while connected. |
| **Headscale** | Sign in to a self-hosted control server from the Tailnet menu and switch between saved Headscale and Tailscale profiles. |
| **Exit nodes** | Choose None, Auto, or a specific node. The status pill shows the selection and the panel warns if the node stops routing. See [Choosing an exit node](#choosing-an-exit-node). |
| **Funnel** | Publish, copy, and remove exposed services from a single dialog: HTTPS (a local server, a URL, a Unix socket, a file or folder, or fixed text, under an optional path), raw TCP or TLS-terminated TCP with optional PROXY protocol, and remove them one by one or all at once. |
| **Serve** | Share a local service with the rest of your tailnet, from the same kind of dialog: HTTPS, HTTP, raw TCP or TLS-terminated TCP, on any port, with the same targets and options as Funnel. Ports used by a funnel are refused, so nothing private ends up on the internet by sharing a port with it. |
| **Taildrop** | Send and receive files with peers, from the menu, from a keyboard shortcut, or from the file manager. See [Sending files](#sending-files). |
| **Peer speed tests** | Measure TCP upload and download to a peer running iperf3. See [Testing peer speed](#testing-peer-speed). |
| **Connection types** | Each peer's dot says whether it is reached directly, through Tailscale's DERP servers or through a peer relay, filled while a connection is up and a ring while the peer is idle, in colours of your choice, with the details on hover. On by default. |
| **Menu toggles** | Magic DNS, accepted routes, Shields up, SSH server, and LAN access, one tap away. |
| **Shortcuts** | Bind your own keys for connect, exit node, menu, admin console, Taildrop, Serve, and Funnels. |

## Checking local connectivity

In **Extension settings → General → Local network**, choose **Run check**.
This runs `tailscale netcheck --format=json` on demand, independently of
iperf3. It probes UDP, IPv4, IPv6, NAT behaviour, port mapping protocols
and captive portals. **Unknown** means the probe did not provide an answer.
The preferred DERP region and its latency describe the local network.
The extension looks up the region name with `tailscale debug derp-map`,
falling back to its ID. A specific peer may use a different relay or
connect directly. Public IP addresses are omitted from the results.

## Testing peer speed

1. Install `iperf3` on both devices. In **Extension settings → General →
   Quick Settings menu**, enable **Peer speed tests**. It defaults to off.
   If the local binary is missing, the switch is disabled. Install it and
   reopen preferences.
2. On the remote device, run `iperf3 -s -B <peer-tailnet-IP>` with its
   Tailscale address. The dialog shows the exact command. Keep it running
   for both transfers. Limit access to TCP 5201 to trusted clients using
   your tailnet policy and firewall. Stop the server with Ctrl+C afterwards.
3. In **Peers**, select the speedometer beside the online device and press
   **Start test**. Only this action generates test traffic. Each direction
   can saturate the link for five seconds and use substantial data.
   **Cancel** or Escape stops the test.

The client binds to a local Tailscale address and connects to the selected
peer's Tailscale IP. It starts no server and changes no VPN, routing or
firewall settings. Upload goes from this computer to the peer. Download
uses a second connection in reverse mode. Both rates are measured at the
receiver. TCP latency is the sender's mean round-trip time under upload
load, when reported by iperf3.

The dialog samples Tailscale's path once a second during each transfer.
A change such as **DERP → Direct** means the result spans both paths.
Brief changes can be missed. Direct describes Tailscale's own path and
does not rule out an underlying VPN such as WARP.

## Signing in to Headscale

Open **Quick Settings → Tailscale → Tailnet → Headscale**.
Enter your server's base URL (for example, `https://headscale.example.com`),
then press **Login** and complete the polkit and browser steps. Depending on
the server setup, the browser may ask your Headscale admin to register your
device.

Use **Tailscale** in the same menu to sign in to the hosted service.
Select any saved tailnet to switch to its profile.

## Choosing an exit node

Open **Quick Settings → Tailscale → Exit node**. Choose **None** to clear
your selection, **Auto** to let Tailscale choose, or select a specific node.

When Mullvad exit nodes are available on your tailnet, the menu shows separate
**Tailnet** and **Mullvad** tabs. Use **Search exit nodes** to filter the current
tab by machine name, city, country or IP address across all pages.
Mullvad rows show the
reported location and country flag, and the active Mullvad node carries its
flag in the status pill.

**Peers** lists and counts your tailnet devices. Mullvad relays appear in the
**Exit node** menu. Both lists show up to 24 devices per page. Use
**Previous** and **Next** above the list to move between pages.

## Sending files

Folders and **Send as zip** require Info-ZIP (`zip`). The archive stores
symbolic links as links and keeps the selected names. Rename items that
share a name before adding them to the same archive. The optional ZIP
password cannot contain whitespace. Traditional ZIP encryption offers
limited protection, so use a separate encryption tool for sensitive files.

Three ways in, one dialog. Whichever you use, the picker that opens is the
same one, and it is where you choose the peer and confirm.

| From | What it does |
| ---- | ------------ |
| **The menu** | **Send file** opens the picker empty. Choose the files there. |
| **The file manager** | Select files in Nautilus, right-click, **Send with Taildrop**. The picker opens on that selection. Needs **Nautilus integration** on. |
| **The keyboard** | Select files in Nautilus and press your **Open Taildrop** shortcut. Same result as the right-click, without leaving the keyboard. Pressed anywhere else, or with nothing selected, it opens the picker empty. |

The shortcut only reads a selection while Nautilus has the keyboard, and it
asks for it once, at the moment you press it. Nothing is sent anywhere, and
nothing about what you have selected is kept outside the file manager, until
you confirm in the picker.

One limit worth knowing: with several Nautilus windows open, the extension
cannot always tell which one a selection came from, because the file manager
does not say. When it cannot tell, it opens the picker empty rather than
guess, so the worst case is choosing the files yourself.

## Compared to the other Tailscale GNOME extensions

The other extensions in this table were checked against their source in
August 2026.

| | **Tailscale for GNOME**<br>(this one) | [Tailscale QS](https://extensions.gnome.org/extension/9193/tailscale-qs/) | [Tailscale Status](https://extensions.gnome.org/extension/5112/tailscale-status/) | [Tailscale Connect](https://extensions.gnome.org/extension/6843/tailscale-connect/) |
| --- | :---: | :---: | :---: | :---: |
| GNOME Shell versions | 46 – 51 | 45 – 50 | 45 – 50 | 42 – 43 |
| Last upstream commit | 2026 | 2026 | 2026 | 2024 |
| Lives in | Quick Settings | Quick Settings | Top-bar menu | Top-bar menu |
| Connect / disconnect | ✅ | ✅ | ✅ | ✅ |
| Login / logout from the menu | ✅ | ❌ | ✅ | ✅ |
| Multi-account switching | ✅ | ✅ | ✅ | ❌ |
| Exit nodes | ✅ None / Auto / peer, search, Mullvad flags | ✅ + Mullvad flags | ✅ | ✅ |
| Warns when the exit node stops routing | ✅ | ❌ | ❌ | ❌ |
| Peer list with copy address | ✅ IP or Magic DNS | ✅ IP | ✅ IP | ❌ |
| Magic DNS toggle | ✅ | ✅ | ❌ | ❌ |
| Accept routes / Shields up / LAN access | ✅ | ✅ | ✅ | ✅ |
| SSH server toggle | ✅ | ✅ | ❌ | ✅ |
| **Taildrop send** | ✅ portal picker, folders, zip | ❌ | ✅ needs `zenity` | ❌ |
| **Taildrop receive** | ✅ auto, click to reveal | ❌ | ✅ manual, one shot | ❌ |
| **File-manager integration** | ✅ Nautilus "Send with Taildrop" | ❌ | ❌ | ❌ |
| **Funnel management** | ✅ HTTPS / TCP / TLS-terminated TCP, paths, PROXY protocol, remove all | ❌ | ❌ | ❌ |
| **Serve management** | ✅ HTTPS / HTTP / TCP / TLS-terminated TCP, any port, paths, remove all | ❌ | ❌ | ❌ |
| Preferences window | ✅ 4 pages | ❌ none | ✅ 1 setting | ✅ |
| Notifications | ✅ 10 configurable categories | ❌ none | fixed | fixed |
| Keyboard shortcuts | ✅ 7 bindable | ❌ | ❌ | ❌ |
| Shipped translations | ✅ FR · DE · IT | ❌ | ❌ | ❌ |
| Degrades gracefully with no `tailscale` | ✅ | ❌ | ❌ | ❌ |
| Custom login server ([Headscale](https://github.com/juanfont/headscale)) | ✅ | ❌ | ✅ | ✅ |
| Mullvad exit nodes with country flags | ✅ | ✅ | ❌ | ❌ |
| License | GPL-2.0-or-later | GPL-3.0 | GPL-2.0 | GPL-3.0 |

## Requirements

- GNOME Shell 46 → 51.
- `tailscale` 1.70+ on `PATH`.
- Optional, and the usual case: `tailscaled` listening on its default
  socket, `/var/run/tailscale/tailscaled.sock`. The extension then reads
  the daemon's state straight off the socket, the way the CLI itself does,
  and gets told about every change instead of polling for it. Without it
  everything still works, through the CLI, at the poll interval.
- `pkexec` (polkit) for the privileged calls listed below.

File pickers use the XDG Desktop Portal (`org.freedesktop.portal.FileChooser`), which ships with every GNOME session, no external
dialog tool is spawned.

Nautilus integration (off by default) needs the `nautilus-python`
package. Without it, the file manager loads no Python extension at
all, and preferences grey the toggle out and say so.

With no `tailscale` on `PATH`, or with the `tailscaled` daemon not
answering, the extension goes inert rather than broken. The panel button
stays but loses its arrow: there is nothing behind it that could run, so
clicking it opens the preferences window instead of opening onto
controls that would all be refused. That window is reduced to its Help
page, which names which of the two states this is and the command that
fixes it. The keybinding that opens the menu lands there too; the ones
aimed at an action, and the Nautilus entry, refuse with a notification
instead. Nothing is ever spawned. It keeps checking from there (at a
slow tick while the binary is missing), so installing the package or
starting the service brings the menu and the other preference pages back
on their own. No reload, no logout.

## Privileged operations

On Linux the Tailscale daemon only accepts state-changing commands from
root or from the Unix user named in its `OperatorUser` pref. The
extension therefore runs a **small, fixed set** of commands through
`pkexec`. Polkit decides when to show an administrator authentication prompt.

| Command | When it runs |
| ------- | ------------ |
| `pkexec /usr/bin/env TS_BE_CLI=1 <path>/tailscale set --operator=$USER` | When you click **Set operator** or request an action that offers to grant it. It applies to the active profile. Trigger the original action again after granting access. |
| `pkexec /usr/bin/env TS_BE_CLI=1 <path>/tailscale login --operator=$USER [--login-server=<url>]` | When you click **Tailscale** in the Tailnet menu, confirm the **Login to Headscale** dialog, or switch to a profile that needs to sign in again. The same command sets the operator on the new profile. |
| `pkexec /usr/bin/env TS_BE_CLI=1 <path>/tailscale logout` | When you click **Logout**. Removes the active profile and its operator setting. Other saved profiles remain available. |
| `pkexec /usr/bin/env TS_BE_CLI=1 <path>/tailscale switch <profile-id>` | When you select a saved profile and the current user lacks operator access. A target that needs to sign in again can trigger a separate login authorization. |

Safeguards:

- Every elevated command goes directly through an **argument vector**.
  The validated control server URL belongs to a single
  `--login-server=<url>` argument.
- `<path>` is never a setting and never taken on trust from `$PATH`. It
  is checked against a fixed list of root-owned system directories in
  `lib/spawn.js` (`/usr/bin`, `/usr/local/bin`, `/bin`, `/usr/sbin`,
  `/sbin`, NixOS's and Guix's system profiles, `/opt/tailscale/bin`). A
  privileged action also checks ownership and write access along the
  path, including symbolic link targets. A user-local CLI can still
  run ordinary commands.
- Passing the resolved path is also what makes those four work off
  `/usr/bin`: `pkexec` does not inherit the caller's environment, so a
  bare `tailscale` would be looked up in its own root `PATH` and, on a
  distribution that keeps its tools in a system profile, find the wrong
  program or none.
- `env TS_BE_CLI=1` is there for NixOS, where `tailscale` is a symlink to
  `tailscaled`: one binary that picks which half of itself to be from
  `argv[0]`, reached through a `#!` wrapper script. polkit 127 resolves
  the program with `realpath()` before running it, and for a script the
  kernel then overwrites `argv[0]` with that resolved path, so the CLI
  starts as the daemon and refuses the command. `TS_BE_CLI` is
  Tailscale's own override for this; `env` is the only way to set a
  variable across `pkexec`, which wipes the environment. `env` is not a
  shell.
- Each of the four is written out whole, `pkexec` included, at the one
  place in `lib/tailscale.js` that runs it, so
  `grep -n "'pkexec'" lib/tailscale.js` lists all of them.

## Clipboard access

The extension **writes** to the clipboard and never reads from it. Every
write is a direct answer to a click on a copy button, and puts exactly
what that button sits next to on the clipboard:

| Button | What it copies |
| ------ | -------------- |
| IP / DNS, on the device row or a peer row | That device's Tailscale IP, or its Magic DNS name (lower case) when Magic DNS is on. Which of the two buttons a row carries is set in preferences → General → Copy buttons |
| Copy address, on a Funnel or Serve row | The address that entry serves: `https://…` or `http://…` with its path, or `host:port` for a TCP one |
| Copy, in preferences → Help | The four version lines shown above it, for a bug report |

Nothing is copied in the background, none of it leaves the machine, and
no keyboard shortcut ships bound: every shortcut defaults to unset, and
none of the seven touch the clipboard at all.

## Install

```bash
git clone https://github.com/Disk-MTH/Tailscale-Gnome.git
cd Tailscale-Gnome
make install
# Wayland: log out, log back in.
# Xorg:    Alt+F2, type r, Enter.
gnome-extensions enable tailscale-gnome@diskmth.fr
```

Pack a release zip with `make pack`, and install a packed zip with
`gnome-extensions install`:

```bash
make pack
gnome-extensions install --force tailscale-gnome@diskmth.fr.shell-extension.zip
# Wayland: log out, log back in.
gnome-extensions enable tailscale-gnome@diskmth.fr
```

That is the same two steps the Extensions website performs: it unpacks the
bundle, then compiles the GSettings schema that ships in it as XML. Unzipping
a bundle by hand into `~/.local/share/gnome-shell/extensions/` only does the
first, and the extension then refuses to start, with the settings dialog
reporting `GLib.FileError` on a missing `schemas/gschemas.compiled`. An
install already in that state is repaired without unpacking anything again:

```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/tailscale-gnome@diskmth.fr/schemas/
```

## Settings

Open with `gnome-extensions prefs tailscale-gnome@diskmth.fr` or click
**Extension settings** in the menu.

| Page          | Setting                            | Default       |
| ------------- | ---------------------------------- | ------------- |
| General       | Show panel indicator               | on            |
| General       | Exit node indicator: connected (icon / colour) | on / theme |
| General       | Exit node indicator: disconnected (icon / colour) | on / `#e6b800` |
| General       | Copy buttons (IP / Magic DNS name / both) | both   |
| General       | Peer speed tests (requires iperf3) | off           |
| General       | Show connection types on the peer dots | on    |
| General       | Dot colours: direct (and idle ring) / DERP relay / peer relay / offline | `#66d68a` / `#e6b800` / `#62a0ea` / `#888888` |
| General       | Taildrop inbox folder              | `Taildrop` in your download folder |
| General       | Nautilus integration               | off           |
| General       | Poll interval (fallback, and connection types while the menu is open; see below) | 3s |
| Notifications | Minimum pending duration           | 1000ms        |
| Notifications | Per-category reporting (ten of them, All / Errors / Off) | all |
| Shortcuts     | Connect / disconnect               | unbound       |
| Shortcuts     | Toggle automatic exit node         | unbound       |
| Shortcuts     | Open the Tailscale menu            | unbound       |
| Shortcuts     | Open the admin console             | unbound       |
| Shortcuts     | Open Taildrop                      | unbound       |
| Shortcuts     | Open Funnels                       | unbound       |
| Shortcuts     | Open Serve                         | unbound       |
| Help          | Availability: Taildrop / Funnel / Serve over HTTPS | read from every poll |
| Help          | Versions, source and issue links   | read-only     |

## How it stays up to date

Reads go to `tailscaled`'s LocalAPI, the HTTP-over-Unix-socket interface
the `tailscale` CLI is itself a client of: `tailscale status --json` is a
`GET /localapi/v0/status`, printed. Asking the socket directly returns the
same JSON in about a millisecond and starts no process at all. The
extension only ever sends `GET`s there, the same reads the CLI makes for
`status --json`, `debug prefs`, `funnel status --json` and
`switch --list` (`status`, `prefs`, `serve-config`, `profiles/`), plus
`watch-ipn-bus`. The daemon answers them on the same terms as the CLI:
all but the profile list to any local user, the profile list to its
operator only. Every command that changes something still goes through
the CLI and is listed above.

On top of that it subscribes to the daemon's IPN bus (what
`tailscale debug watch-ipn` prints), so a change made anywhere, menu,
terminal or admin console, shows up within a quarter of a second, and an
idle tailnet costs nothing. Messages that cannot change anything on
screen (peers roaming or re-handshaking, transfer progress, health and
version news) are recognised and do not even trigger a re-read: while the bus is live the timer only checks
back once a minute as a safety net. The **Poll interval** setting applies
when the socket cannot be reached (a daemon started with a custom
`--socket`, or one that is down); everything is then read through the CLI,
as earlier versions always did.

Connection types are the one thing the bus does not carry: a connection
going direct, or falling back to a relay, is the daemon's own business and
not news on the bus. With **Show connection types** on, the status is
re-read at the poll interval while the menu is open, and only then; it is
the same local `GET /localapi/v0/status`, and nothing is sent to the peers
to find out. The answer is the one `tailscale status` prints (`direct`,
`relay "par"`, `peer-relay`, `idle`, `-`). A peer is idle when nothing has
been sent to it for 45 seconds: Tailscale only keeps a connection up while
there is traffic, so until there is some again there is no path to report,
and its dot is a ring rather than a filled one.

## Debugging

```bash
# Live extension logs
journalctl --user -f /usr/bin/gnome-shell | grep -iE 'tailscale|extension'

# What the UI sees
tailscale status --json | jq .
tailscale debug prefs   | jq .

# The same, the way the extension reads it
curl -s --unix-socket /var/run/tailscale/tailscaled.sock \
    http://local-tailscaled.sock/localapi/v0/status | jq .

# What wakes it up
tailscale debug watch-ipn
```

Looking Glass (`Alt+F2`, type `lg`) lists errors thrown since the shell
started. If `Alt+F2` does nothing, the shortcut has been cleared: restore it
with `gsettings reset org.gnome.desktop.wm.keybindings panel-run-dialog`.

`make nested` installs the extension and opens a throwaway shell in its own
window, on a copy of your settings, so a change can be seen without logging
out. That is the only way to see one at all: GNOME Shell caches extension
modules, so `make install` never reaches a shell already running.

The menu, peers, exit nodes and tailnet rows all show real data in there,
because the CLI reaches `tailscaled` over a unix socket rather than the
session bus. The file manager half does not: `dbus-run-session` builds a new
session bus, and the running Nautilus is on the old one, so both the
context-menu entry and the shortcut's selection pickup find nobody to talk
to. Testing those two means installing, logging out and back in.

## Development checks

With Node.js 24, GJS, gettext, GLib tools, Python 3, zip and unzip installed,
run `npm ci --ignore-scripts` and `make check`. This checks JavaScript syntax,
lint rules, GJS tests, schemas, translations, the Nautilus module and the
release archive. The extension has no runtime dependency on Node.js.

With GNOME Shell, dbus-run-session and Mesa installed, `make test-shell`
loads the release ZIP in a headless Wayland session. It uses a temporary
home directory, settings and a stub CLI. The test driver stays outside the
ZIP. CI runs both checks on Ubuntu 24.04.

For manual testing, use a separate session and the
[GNOME review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html).
Check these flows before submitting a release.

- Open both node lists, page through them, search and clear a query while
  a peer changes from direct to relayed. Verify the copy and speed buttons.
- Switch between Tailscale and Headscale, including from the CLI. Check
  profiles, operator access, routes and the Serve and Funnel lists.
- Send files and a password-protected folder from the menu and Nautilus.
  Check cancellation during selection and during archive creation.
- Run a peer speed test and the network diagnostic in preferences. Repeat
  without iperf3 installed. Disable the extension with a dialog open, then
  enable it again and check the Shell journal.

## Project layout

GNOME Shell loads the menu and dialogs from `lib/`. The preferences
window loads its pages from `prefs/`. Shared helpers such as `lib/spawn.js`
use neither process's UI toolkit.

```
extension.js            # entry point: lifecycle, shortcuts, D-Bus
prefs.js                # preferences entry point, one page per file below
lib/                    # GNOME Shell and shared helpers
├── tailscale.js        # client: snapshot, IPN bus, CLI commands
├── serve.js            # Serve and Funnel commands and approval handling
├── taildrop.js         # filesystem measurement and ZIP creation
├── file-picker.js      # desktop portal request and cancellation
├── localapi.js         # read-only LocalAPI client (Unix socket)
├── spawn.js            # executable discovery and process management
├── iperf.js            # peer speed tests and path sampling
├── netcheck.js         # local network diagnostic and DERP map lookup
├── indicator.js        # panel icon
├── menu.js             # Quick Settings toggle
├── menu/
│   ├── speed-test-dialog.js # peer throughput and TCP latency
│   ├── rows.js         # the rows every submenu is built from
│   ├── node-list.js    # paged peer and exit node rows
│   ├── page.js         # page boundaries
│   ├── send-dialog.js  # Taildrop selection and recipients
│   ├── publish-actions.js # service changes and feedback
│   └── publish-dialog.js # Funnel and Serve: one dialog, two modes
├── watchers.js         # snapshot diffing into semantic events
├── watcher-messages.js # those events, turned into translated wording
├── quiet-window.js     # the silence held open around an account switch
├── notify-policy.js    # category, level and quiet-window rules
├── notify.js           # notification entry point
├── tray.js             # notification backend (MessageTray.Source)
├── nautilus.js         # symlinks the file-manager extension in and out
└── util.js             # helpers shared by shell and prefs processes
prefs/                  # preferences process
├── common.js           # settings watcher, reset button, not-installed group
├── general.js  netcheck.js  taildrop.js  notifications.js  shortcuts.js  help.js
nautilus/               # the nautilus-python extension itself
icons/  schemas/  stylesheet.css
```

## FAQ

### Does it work on Wayland?

Yes, on Wayland and on Xorg alike. It is a GNOME Shell extension, so it runs
inside the shell process in both sessions. Only the reload step after install
differs: Wayland needs a log out and back in, Xorg accepts `Alt+F2`, `r`.

### Which GNOME Shell versions are supported?

GNOME Shell 46 through 51. GNOME 45 is not, and will not be: its notification
API predates the GNOME 46 rewrite the extension is built on, `St.ScrollView`
had no `set_child()` yet, and libadwaita 1.4 has neither `Adw.AlertDialog` nor
`Adw.ToggleGroup`. That is a port, not a compatibility shim, and 45 has been
out of support since March 2024. The extension declares only what it is meant
to run on, so `gnome-extensions` refuses to load it there rather than
half-working.

### Do I need root or `sudo` to use it?

Once your user is the active profile's operator, connecting and
disconnecting, choosing exit nodes, Taildrop, Serve and Funnel run without
polkit. Login and Logout still go through polkit, as does switching
without operator access. See [Privileged operations](#privileged-operations)
for the full list.

The extension never asks on its own. Reading Tailscale needs no operator, so
until the pref is set the menu still shows your peers, their addresses and
every switch position, with the controls greyed out and a row that grants
the pref in one click. On a machine shared between several accounts, one
that never touches Tailscale is never asked for a password.

### What is the difference between Serve and Funnel?

Who can reach what you share. **Serve** shares a local service with the
devices of your own tailnet, and nobody else: a web app on `localhost:3000`
becomes `https://your-device.your-tailnet.ts.net` for your other machines.
**Funnel** puts it on the public internet, at the same address, for anyone.
Both are the same Tailscale feature underneath, so a port is either one or
the other: each dialog refuses a port the other one uses, rather than let a
private service end up public by sharing a port with a funnel.

Before each change, the extension reads the current profile and services
again. If another tool has replaced an entry, the extension stops and
refreshes the list. A bulk removal can therefore stop partway through.
The CLI checks and writes are separate, so avoid editing the same port
simultaneously from another client.

Serve over HTTP or TCP works on any tailnet. Over HTTPS, its default, and for
every funnel, the tailnet needs HTTPS certificates turned on; Funnel also
needs the `funnel` node attribute. Preferences → Help shows which of these
your tailnet allows.

### Does it work with Headscale or another custom login server?

Yes. The [Headscale sign-in dialog](#signing-in-to-headscale) accepts a custom
HTTP(S) control server URL and uses the server's interactive login flow.

### Does it read my clipboard, or send anything anywhere?

No. It **writes** to the clipboard and never reads from it, only when you click
a copy button, and only the address that button sits next to. No telemetry, no
network call of its own: every piece of data on screen comes from your local
`tailscaled`, read through its Unix socket or the `tailscale` CLI. See
[Clipboard access](#clipboard-access).

### Is this the official Tailscale app?

No. This is an independent, community-built GNOME Shell extension, not
affiliated with, sponsored by, or endorsed by Tailscale Inc. It drives the
official `tailscale` CLI and `tailscaled` daemon that you install yourself; it
does not replace them or bundle them.

## License

GPL-2.0-or-later, see [LICENSE](./LICENSE), the same terms GNOME Shell
itself is published under.
