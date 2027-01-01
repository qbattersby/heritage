# Hosting Heritage

[User guide](guide.md) · [Privacy checklist](../SECURITY.md) · [Backup and recovery](#back-up-and-test-a-restore) · [Troubleshooting](#troubleshooting)

If someone invited you to their tree, open their invitation and [join the tree](guide.md). Only the person hosting the site needs to install Heritage.

**Already running Heritage?** In its original folder, run `./heritage status`, adding `--instance` and the name for a named site. Follow [Upgrade or restart](#upgrade-or-restart) to update it. Keep the hidden `.local/` directory, the original Docker engine and its volumes together. An empty installation cannot reconnect to your records simply by using the same name.

## Choose an installation

The host is the computer that stores the records and runs Heritage. Docker runs the website, database and supporting services on it. Choose a computer you control with space for photos and backups. A laptop works well for one person. For family access, choose a home server that stays awake and connected while people use it.

Start with **local** mode. It lets you sign in and check the site privately. When you are ready to share it, [configure HTTPS](#share-over-https).

| Where people sign in | Mode | What Heritage publishes |
| --- | --- | --- |
| On the same computer | `local` | A loopback port at `http://localhost:4387` by default |
| Through an HTTPS proxy on the host | `proxy` | A loopback port for that proxy |
| Through a proxy running in Docker | `network` | A web service alias on an existing proxy network, with no published host port |

Each installation has its own settings, passwords and storage. The default name is `main`. To create a second, separate site, use `./heritage start --instance research --port 4388` and include `--instance research` on every command for that site. Choose a free port for each installation.

### Prepare your computer

Use Docker Engine 28 or newer with Linux containers, Docker Compose 2.24 or newer, Buildx with the `docker-container` driver, Python 3.11 or newer and a POSIX shell. The first build needs internet access. Run these steps on the host, using a folder with Unix permissions that only you control.

- **macOS.** Install [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/) for your Mac’s processor. Open Docker and wait for the engine to start. Open Terminal. Install [Python for macOS](https://www.python.org/downloads/macos/) if your version is too old.
- **Linux or a home server.** Open a terminal on the server, or sign in over SSH. Follow the [Docker Engine instructions for your distribution](https://docs.docker.com/engine/install/), including the Compose and Buildx plugins. Install Python 3 from your distribution. Use one trusted account for Docker and Heritage. Access to the [Docker group](https://docs.docker.com/engine/install/linux-postinstall/) grants extensive control over the host.
- **Windows.** Follow Microsoft’s [WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install) to set up a WSL 2 Linux distribution such as Ubuntu. Install [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) with Linux containers and the WSL 2 engine. Enable your distribution in **Settings** › **Resources** › [WSL Integration](https://docs.docker.com/desktop/features/wsl/). Open the Linux terminal, check Python there and keep the project in your [Linux home folder](https://docs.docker.com/desktop/features/wsl/best-practices/) such as `~/family-site`. Run all Heritage commands there.

Check the tools in that terminal. `docker version` should show a **Server** version as well as a client. If any command fails, [fix that prerequisite](#troubleshooting) before continuing.

```sh
python3 --version
docker version
docker compose version
docker buildx version
```

### Download and verify Heritage

For a new site, create a fresh folder for this release. Keep it outside public web directories and cloud-synced folders. If the folder already exists, choose another name before proceeding.

```sh
mkdir -m 700 ~/family-site
cd ~/family-site
```

Open the [latest Heritage release](https://github.com/qbattersby/heritage/releases/latest). Under **Assets**, download the archive whose name starts with `heritage-` and ends in `.tar.gz`, along with `SHA256SUMS` from the same release. Save both files in this folder with their original names. Keep the archive compressed. Skip the automatic **Source code** downloads.

You can also use the terminal. These commands look up the latest release once so both downloads come from the same release.

```sh
base=https://github.com/qbattersby/heritage/releases
url=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$base/latest") &&
tag=${url##*/} &&
curl -fLO "$base/download/$tag/heritage-$tag.tar.gz" &&
curl -fLO "$base/download/$tag/SHA256SUMS"
```

Verify the download against the checksum from the same release. Run **one** of the following checks.

**On macOS**

```sh
shasum -a 256 -c SHA256SUMS
```

**On Linux or in WSL**

```sh
sha256sum -c SHA256SUMS
```

Continue only if the check reports `OK` beside the archive name. If it fails, stop and download both files from the same trusted release again.

```sh
tar -xzf heritage-*.tar.gz
cd heritage
```

This is your installation folder. In a new terminal, use `cd ~/family-site/heritage` to return to it.

### Start on one computer

Run each command in order. Wait for it to finish before continuing.

```sh
./heritage check
./heritage start
./heritage status
```

`check` verifies the release files and tools. `start` builds missing images and starts the services. `status` checks the storage and application, then prints the address, release identifier and sign-in options. If you see **Sign in** instead of a setup address, check whether the site is already claimed.

**Using a home server without a browser?** On your own computer, open a separate terminal and replace `user@server` with your usual SSH destination. This forwards your local port to the server’s private port while the SSH connection stays open. Both ports must match the port chosen for Heritage. If you already use port 4387 locally, [configure HTTPS](#share-over-https) or choose a different free port on both computers during installation.

```sh
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:4387:127.0.0.1:4387 user@server
```

Leave the tunnel open. A quiet terminal is normal. The `127.0.0.1` addresses belong in the SSH command. In your browser, use **`http://localhost:4387/signup`** or the exact address printed by `status` for a different port.

Run the following command in your **original host terminal**. Keep the code out of chats and screenshots.

```sh
./heritage setup-code
```

1. Open the setup address shown by `status`, normally `http://localhost:4387/signup`. Use a browser on the host or the computer running the SSH tunnel. A phone’s `localhost` refers to that phone.
2. Under **Set up Heritage**, enter your email, a unique password of at least 12 characters and the **Setup code**. Choose **Create account**. This account administers every tree. The setup code stops working.
3. Sign out, sign back in with your password and open **Try the practice tree**. To keep your own records, choose **New tree** and add a person or [import a GEDCOM file](gedcom.md) into the empty tree.
4. Use fictional records in a saved tree to [test a restore](#back-up-and-test-a-restore) before relying on the site for your research. Choose the final hostname before **Account** › **Add a passkey**. Keep your password for recovery and sensitive changes.

You can close the SSH tunnel with Ctrl+C when you finish. Keep Docker and the host running whenever you need access.

### Estimate space and responsiveness

A prior clean source installation on Apple silicon added **2.283 GB** of Docker storage after the temporary build cache was removed. The highest sampled increase during the build was **8.632 GB**. Allow more than that for the build, then budget separately for existing images, the database, original uploads, backup staging, retained archives and a second set of volumes for a restore. These figures are observations from one build environment. They do not establish a minimum disk or memory requirement.

Earlier [interaction checks](https://github.com/qbattersby/heritage/blob/main/tests/browser/check-large.cjs) used Chromium 159 and local simulated responses for 13,419 fictional people. The medians below cover 14 timed runs in two rounds, each with a warmup.

| Interaction | Time to visible result |
| --- | ---: |
| Choose **Tree** and see the selected card | 128.9 ms |
| Type the final character and see one matching person | 24.95 ms |
| Open **Profile** and see the birth event | 48.9 ms |

The browser reused the loaded family graph for search and charts. These timings exclude a cold visit and real network latency. Measure first load, search and opening a photo separately on the device and connection your readers will use.

A separate [first-visit test](reference.md#why-the-first-visit-takes-longer) measured 1.36 MB transferred through the first matching name on a synthetic tree without photos. Its timing includes opening the tree. Keep that result separate from the already loaded view above.

## Share over HTTPS

A reverse proxy accepts an encrypted browser connection and forwards it to Heritage. A private network or VPN lets relatives connect while keeping the site off the public internet.

1. Pick a stable DNS name you control, such as `tree.example.org`. Arrange for that name to resolve to the proxy on the devices you invite. Configure your VPN or network so those devices can reach it.
2. Obtain a certificate the devices trust. If you use Caddy, check the [requirements for automatic HTTPS](https://caddyserver.com/docs/automatic-https) for your chosen DNS and network setup. A private address alone does not provide a trusted certificate.
3. Choose **one** proxy method below. Use a lowercase HTTPS address with no path or trailing slash. Only include a port if it differs from 443. Configure the final name before enrolling passkeys.

**Plan a brief interruption.** Changing the configuration backs up the running site, ends sessions and invalidates pending invitation links. Keep your password available and issue new invitations afterward.

### A proxy on the host

For an existing local installation, replace the example name with your own.

```sh
./heritage configure --mode proxy --origin https://tree.example.org
./heritage status
```

For a fresh site use `start` instead of `configure`. Set the proxy’s upstream to the local address printed by `status`. For example, in the [Caddy configuration](https://caddyserver.com/docs/quick-starts/reverse-proxy) on the same host, use your own DNS name and the printed port.

```caddyfile
tree.example.org {
    reverse_proxy 127.0.0.1:4387
}
```

### A proxy in Docker

Create or choose a dedicated network for the trusted proxy and Heritage’s web service. Connect your proxy to it, then use the existing network name.

```sh
./heritage configure --mode network --network tree-proxy --origin https://tree.example.org
./heritage status
```

Use the installation-specific `http://…-web:8080` target printed by `status`. A Docker proxy’s own localhost points to that container. Keep unrelated containers off this network.

### Check either proxy

Preserve the original HTTP `Host` including a nonstandard public port and the browser’s `Origin` header. Forward the complete site. Disable response caching and sensitive request logging. Allow uploads up to 65 MiB and enough time for imports. The application ignores identity headers. A second access gate at the proxy may cover the entire site, and users still sign in to Heritage.

From a different device, open the HTTPS URL. Check the certificate, sign in, enroll a passkey and sign out. Confirm that a private window asks you to sign in. Do not forward PostgreSQL, the API port or the Docker socket. When a proxy handles many users, apply client-based rate limits at the edge. The built-in limiter sees the immediate peer.

## Control invitations and passkeys

### Decide who should see the tree

A **Viewer** can read the assigned tree, including living people, contact details, notes, photos and sources. They can copy details, open originals, print reports and read printed text from images on their device. Heritage does not automatically hide living people. The historical filter in **Places** only changes what editors and administrators see in that view. To share fewer records, prepare a separate tree and inspect its contents before inviting anyone.

An **Editor** can also change records and see shared research tasks, saved transcriptions and correction history. Old field values may remain in revisions and backups. An **Administrator** has access to all trees and can change accounts and access. Use separate installations if different administrators must be kept apart.

1. In **Tree menu**, open **Members**, choose **Viewer** or **Editor** under **Tree access**, set **Expires in (days)** from 1 to 90, then choose **Create invitation link**. Share it privately with one recipient. The link expires, but membership continues after redemption.
2. Check the resulting membership. The first account to redeem the link receives access. Heritage does not verify ownership of the registration email. Use **Revoke** for an unused invitation and **Remove access** for an existing tree assignment.
3. Use **People & access** for site roles, tree assignments, suspension and ending sessions. Check each role with a separate account on fictional records. A Viewer should see the intended tree and its sources without **Edit**, **Research** or GEDCOM controls. After removal, reopen the tree as that user to verify access is refused. Previously copied files remain with their recipient.

### Change site settings

Both invitations and passkeys are enabled by default. Choose one action on a running site. Each command changes the configuration immediately.

| Change | Command |
| --- | --- |
| Pause new invitations | `./heritage configure --invites off` |
| Pause passkey sign-in | `./heritage configure --passkeys off` |
| Enable both | `./heritage configure --passkeys on --invites on` |

A settings change makes a backup, briefly pauses the service, signs everyone out and invalidates invitation links. Run `./heritage status` afterward to check the active options. Disabling invitations preserves existing access. Disabling passkeys preserves registrations and leaves password sign-in available. A change of hostname requires password sign-in and a new passkey for that hostname. [How passkeys work](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API).

To return to one-computer use, remove the public proxy route and run `./heritage configure --mode local`. Use the `localhost` address printed by `status` for sign-in and passkeys. The API accepts only the configured hostname and port.

## Recover an account

Open **Account** to add a passkey, remove a key, change your password or sign out everywhere. Adding or removing a key requires your password. Keep that password somewhere safe.

If you lose access, use a private interactive terminal on the host. With the installation running, run `./heritage recover` and enter the account email and a new password of 12 to 200 characters at the prompts. The command ends that account’s sessions. Use `./heritage recover --remove-passkeys` to also remove its passkeys. Recovery cannot create an account, promote it or undo a suspension. Another administrator can reactivate a suspended account.

## Back up and test a restore

Use the web backup followed by `./heritage collect`, or make a separate archive with `./heritage backup`. Both paths produce a sensitive, **unencrypted** file on the host. Encrypt copies kept elsewhere. Keep dated copies so that a later mistake does not replace the only good copy.

| Included in the archive | Keep or recreate separately |
| --- | --- |
| All trees, family links, events, sources, citations, referenced media and matching application source | DNS, proxy, certificates, installation settings and independent copies of source documents |
| Accounts, password hashes, passkey registrations and permissions | Active sessions, pending passkey challenges and invitation links are excluded. Sign in again and issue fresh links as needed. |
| Shared tasks, stored revisions, personal bookmarks and saved transcriptions | Private research JSON, unsaved OCR work, exported files and any separate research workspace |

The [GEDCOM exchange](gedcom.md) covers only selected fields in one tree. The **Source code** download contains the software. Neither can restore your site.

### From the website

As an administrator, open **Account** and select **Create backup** under **Backups**. In **Confirm backup**, enter your current password and select **Create backup** again. You can leave the page and check the completion time later. The web service shows progress and the last successful time. There is no download or remote restore control.

A separate worker takes a database snapshot, copies only referenced media and includes the corresponding application source. Changes to media may briefly wait. A successful backup atomically replaces the previous quick backup in the host’s private Docker volume. A failed run keeps the previous completed archive. Allow at least a minute between starts and keep disk space for the previous backup, the temporary files and the new archive.

Wait for **Last successful backup** to show the new completion time. Run `./heritage collect` on the host to copy the latest completed quick backup to a new private file. If a backup is still running, the command can collect an older copy. It checks the structure and checksums first. Use `--instance` for a named site. Encrypt the file before storing a copy on another device. One quick backup on the same disk cannot protect against disk failure.

### From the terminal

1. Run `./heritage backup` with the site running. Writes pause while the database and media are captured. The command prints the location of an unencrypted tar file under `.local/main/backups/` for the default installation. The terminal backup includes the media directory except temporary files. It may contain more files than the web backup.
2. Keep an encrypted copy on another device. Verify that you can retrieve and decrypt the copy.

### Restore to a separate site

Use the file from either backup method. Choose an unused installation name and a free port. The default restore mode binds to localhost. Substitute the exact path of the trusted archive you want to test.

```sh
./heritage restore /path/to/backup.tar --instance rehearsal --port 4389
./heritage status --instance rehearsal
```

1. Confirm `status` names **rehearsal** and the expected local port. Open that address and sign in with a password from the backup date.
2. Check an original photo, a parent link, an event and its source page. Verify a known task and its outcome. Compare with records you expected at the backup time.
3. Check one member’s assigned trees and a revoked or suspended account. Review passkey and invitation settings on the new instance. The new site uses its own configuration.
4. Record the archive date and what you checked. Stop a test site with `./heritage stop --instance rehearsal`. Its volumes remain for inspection. Use a fresh name for the next rehearsal.

**Before reconnecting a restored site**, review every administrator, tree assignment and suspended account. A backup restores the password hashes, passkey registrations and access levels from the day it was made. Revoke any access removed since then. If a device or password was compromised, [recover that account and remove its passkeys](#recover-an-account) while the site is still isolated.

Restore checks archive structure and checksums, then uses the current reviewed checkout to start a separate site. It never runs backed-up code automatically. Only restore your own trusted archives. Keep the release that created a backup for compatibility. Protect old backups according to the sensitivity of the records they contain. If restoration is interrupted, check `./heritage status --instance rehearsal`, stop that instance and retry with a fresh name. Keep the original installation and archive intact.

## Upgrade or restart

Check `./heritage status` and record the running release. Save a separate backup and verify a restore. Keep a copy of the matching release. Read the [release notes](https://github.com/qbattersby/heritage/releases/latest) and [verify the new download](#download-and-verify-heritage) in a separate folder, using its own filename and checksum. Copy the contents of the freshly extracted `heritage/` folder into the existing project folder, including hidden source files. Keep any local customizations separately. Leave `.local/`, Docker volumes and the original Docker engine in place. Run the upgrade with the existing site running.

```sh
./heritage check
./heritage upgrade
./heritage status
```

Upgrade builds the new images and makes a backup before switching a running installation. It can apply database migrations. Check the release shown by `status`, sign in, revisit a cited event, open an original photo and verify that revoked access stays revoked. Make a new backup once satisfied. To recover after a failed upgrade, keep the original volumes and restore the pre-upgrade archive to a fresh name with a matching release.

Use `./heritage stop` and `./heritage start` for an ordinary restart. An existing installation verifies its engine and storage identities before starting. After a host restart, make sure Docker is running and check `./heritage status` again.

### Recover missing or replaced Docker images

If an image is missing or its ID changed, first select the original local Docker engine. Use the exact trusted source release installed on that site. If you were preparing an upgrade, put the original source files back in place and preserve `.local/`. Investigate unexpected image changes before continuing.

For the default site, run these commands in order. Add `--instance research` to each command for a site named `research`.

```sh
./heritage stop
./heritage rebuild
./heritage start
./heritage status
./heritage backup
```

Rebuild checks the full source SHA-256, the Docker engine and all three volume identities. It builds fresh images under separate tags, verifies them and records the new image IDs for this installation only. Allow time, disk space and network access for a full build. The site stays stopped until you start it. The ordinary `./heritage build` command leaves existing installations’ image IDs unchanged.

If the source differs, compare the SHA-256 printed by `./heritage check` with the one requested by `rebuild`. A failed rebuild leaves the previous settings in place. Never edit image IDs, remove volumes or create empty replacements to bypass a failed check. If the original storage is lost or a restore was interrupted, [restore a trusted backup into a fresh installation](#restore-to-a-separate-site).

## Troubleshooting

Run `./heritage status` from the original installation folder on the host. Add `--instance` and the name if you chose one. If the site has never started, begin with the [tool checks](#prepare-your-computer).

| Symptom | First thing to check |
| --- | --- |
| A command is missing, or Docker shows only a client | Start Docker Desktop or the Linux Docker service. Check the server version, Compose and Buildx in the same terminal. In WSL, verify distribution integration. |
| Permission denied or a private folder warning | Use the original account on a filesystem supporting Unix permissions. For a new site, extract the verified archive in your home folder. Avoid opening access to `.local/` or the Docker socket. |
| A remote engine or changed storage is reported | Check `docker context show` and select the original local engine. Preserve all volumes. Do not bypass the identity check or create replacements. |
| Port already in use | For a new site, try `./heritage start --port 4388`. On a running site, use `./heritage configure --port 4388`. If stopped, free the original port and start the site first. |
| “Could not check the setup status” over SSH | Keep the tunnel open and open the exact `localhost` address from `./heritage status` in your browser. On v0.6.0, changing `127.0.0.1` to `localhost` is enough if the port matches and the services are ready. You can finish setup without reinstalling or updating. |
| Setup code unavailable | Use an interactive terminal on the host. Check the instance and `status`. If already claimed, sign in or [recover the account](#recover-an-account). |
| Page unavailable or sign-in rejected | Use the exact address and port from `status`. On another device check DNS, VPN, certificate and proxy headers. For a missing service, run `./heritage start` on the original instance. |
| A collected backup is older than expected | Wait for a new **Last successful backup** time, then run `./heritage collect` again. Check available space and the backup worker in `status`. |
| An image is missing | Follow [image recovery](#recover-missing-or-replaced-docker-images) with the exact installed source. Keep the data volumes intact. |

For help, share the release identifier, mode, steps and exact error with private details removed. Use a fictional example. Keep setup codes, invitations, family data, logs and backups private. [Report a security issue privately](../SECURITY.md#report-a-security-problem-privately).
