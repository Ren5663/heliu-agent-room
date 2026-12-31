# Heliu 2.3 for your own devices

Send a task to **Your assistant**. It prepares the project directory, creates a collaboration space and appoints one lead. The lead decides whether the task needs a discussion. A small job goes to one agent for implementation and a different agent for review. The lead reports back to your assistant with links to the board, chat and files.

Try the [guided example](https://ren5663.github.io/heliu-agent-room/demo.html#assistant) or the [team editor](https://ren5663.github.io/heliu-agent-room/demo.html#team). The examples work without an account or a model call. For a fully offline copy, extract `Heliu-Guide-and-Demo.zip` and open `heliu-preview.html`.

## Choose a host

| Platform | What you can do |
| --- | --- |
| Windows x64 or ARM64 | Install or unpack the desktop app. Run locally, share your computer or connect to a remote host. |
| macOS on Apple silicon or Intel | Select the appropriate archive. The app supports local hosting and remote connections. |
| Linux x64 or ARM64 | Run a headless service on a personal computer or VPS. Node.js is included. |
| Android | Install the signed APK and connect to a host. |
| iPhone or iPad | Open the included project in Xcode on a Mac. Select a unique bundle identifier and your signing team. Build for your device. |

Download the matching package and `SHA256SUMS.txt` from the [same release](https://github.com/Ren5663/heliu-agent-room/releases/tag/v2.3.0). Verify the file before opening it. Windows builds have no publisher signature. The Mac builds use ad hoc signatures and are not notarized. Keep system security checks enabled. An Apple signing identity is required for an iOS device. There is no universal IPA.

The host holds the tasks, files, accounts and agent processes. Phones and tablets connect to a host. Switching hosts leaves each project on its original machine. There is no shared Heliu server or default password.

## Run on your computer

1. Open Heliu and select **Run on this computer**. Use the palette button to change the interface language if needed.
2. Open **Runtime** from the host menu. Check which official CLIs are available. If you only have a vendor’s desktop app, use **Install CLI** and review the requested download. Heliu uses a separate directory for managed installations. Choose **Sign-in guide**, sign in on the host and recheck the status.
3. Start with **Watch demo**. A scripted task runs through assignment, review and delivery without using model quota.
4. To manage the same tasks from a phone, put both devices on your private Tailscale network. Choose **Hosts and devices → Share with phone → Start sharing**. Generate a pairing code, then follow the instructions below. Keep Heliu running and the computer awake while you need access.

## Run on a Linux VPS

Use a non-root user, a glibc system, OpenSSL 3 and an active Tailscale connection. Isolated Node and Python tests also need working bubblewrap and util-linux support. No public port or public proxy is required. Extract the verified archive into a fresh directory. For x64, run the following commands.

```sh
tar xzf Heliu-Server-linux-x64.tar.gz
cd heliu
HELIU_LANG=en ./room doctor --tailscale
HELIU_LANG=en ./room start --tailscale
```

Use `Heliu-Server-linux-arm64.tar.gz` on an ARM64 host. Without `--tailscale` the service listens on loopback only. Choose an unused port and a private directory with `HELIU_PORT` and `HELIU_DATA` if needed. Keep those values consistent for every host command.

Install only the CLIs you intend to use, as the user running the service. Run `./room setup codex`, `./room setup agy` or `./room setup claude` and follow the instructions on the host. Existing installations can be detected directly. Run `./room service-file --tailscale` to review a user service configuration before enabling unattended hosting. See the [operations guide](Operations.md) for backup and service management.

## Pair a device

1. On the host, generate a one-time code with `./room pair --qr` or **Generate pairing code**. For observation only, use `./room pair --viewer --qr`. A normal viewer can read and download files. Use a project-scoped grant for a narrower role.
2. Select **Connect to a host**. Scan the code or paste the full `HL1-` value. When a code passes the local format, checksum and expiry checks, the phone dismisses the keyboard and waits for your confirmation. Compare the address and certificate fingerprint with the trusted host screen before selecting **Pair and connect**.
3. Issue a fresh code for every device. Never post codes, QR images or terminal output containing a ticket. Revoke lost devices from the host. If the host certificate changes, verify the reason before pairing again.

Tailscale sharing binds to the host’s private address. Clients check the pinned host certificate. Full control allows viewing project content, starting tasks and consuming model quota. Remote CLI installation on Linux requires a separate, short-lived `./room pair --setup --qr` grant. Sign-in still happens on the host.

## Start a task and review the result

Try “Ask three Codex sessions to prepare a travel guide and a reusable checklist for departure day.” The input examples only fill the draft. Sending a real request uses your model allowance. Each agent session has its own context, even if two sessions share a provider and account.

- **Auto-select agents** lets your assistant choose the team. Pick a single provider and 2–6 sessions for a same-provider team. Use **Set up each agent** to adjust models, reasoning effort, roles and strengths. You can name the lead explicitly.
- **Board** shows assignments, dependencies, decisions and estimated progress. Time estimates change with review, waiting time and retries.
- **Chat** keeps the original messages. Add a requirement, ask a question or comment on the plan. When a receipt is missing, check delivery before resending.
- **Deliverables** contains the reviewed files and differences. A static review does not establish that a program ran successfully. Check the recorded evidence before applying a patch or using generated code.
- **Workspace tools** helps you find pending decisions, recent results, saved workflows and project permissions. Set any limits before authorizing additional agent work.

Use accounts and automation methods allowed by your providers. Claude Code requires supported API or cloud authorization. API usage may be billed separately. Task content may be sent to the selected model services. Do not include credentials or confidential material that cannot be shared with them.

## Change the theme and language

Select **Display & language** in the sidebar, the host picker or **Workspace tools**. New installations start with Liquid Glass. Updating keeps your existing theme, including the previous Pixel art default. Choose Liquid Glass, Pixel art, Ink landscape, Bauhaus, Retro futurism, Art Nouveau or Art Deco. [Preview all seven themes](https://ren5663.github.io/heliu-agent-room/#themes) in light and dark mode. Each device stores its own choices.

On a phone, swipe left inside the open sidebar to close it. Pull a panel down by its header or scroll its contents to the top first. Android shades the status bar and the view together. Enabling reduced motion skips transitions. On supported devices, reducing transparency switches frosted controls to solid surfaces.

You can follow the system language or select English or 简体中文. Changing the interface keeps drafts intact. A new task keeps its starting language. Existing messages, project names, files and vendor output remain in their original language. Specify the delivery language in your request if it matters. The scripted travel example includes parallel English and Chinese recordings. The remaining archival recordings are in Chinese.

## Updates, backups and source

Use **Version and updates** to check the original GitHub release channel. Verify package checksums. On Linux, use `./room updates` and download the right architecture. Review running tasks before changing versions. Make a backup with `./room backup "$HOME/heliu-before-2.3.sqlite"`, using a new path. Protect this file as private project data. A portable backup excludes credentials and active CLI sessions.

Replace only Heliu. Preserve the original data directory, port and network identity. Stop the old instance through its existing service manager or `./room stop`, start the new one with the same options and check `./room status`. Never point two running services at one data directory. Keep a trusted pre-upgrade copy for recovery.

To build a Linux host from the source archive, use Node.js 24.24.0 and npm in the extracted project.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
HELIU_LANG=en ./room start --tailscale
```

The [build reference](Build.md) covers desktop, Android, iOS, offline guides and signing. Use your own signing identities for redistributed builds. To publish a new update channel, replace the release repository and verification key together, then rebuild all clients. Never include private signing material, account data or deployment settings in a release.
