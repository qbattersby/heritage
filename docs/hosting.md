# Hosting Heritage

[User guide](guide.md) · [Privacy checklist](../SECURITY.md) · [Backup and recovery](#back-up-and-test-a-restore) · [Legacy database migration](#migrate-a-legacy-debian-database) · [Rollback](#roll-back-to-the-retained-release) · [Troubleshooting](#troubleshooting)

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

Use Docker Engine 28 or newer with Linux containers, Docker Compose 2.24 or newer, Python 3.11 or newer and a POSIX shell. Local builds also need Buildx with the `docker-container` driver and internet access for base images and packages. Run these steps on the host, using a folder with Unix permissions that only you control.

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

This is your installation folder, a reviewed checkout. When building images, Heritage generates the source archive internally from `release-files.txt`; do not create or upload a tarball. Backups copy the source archive from the running release instead of regenerating it. In a new terminal, use `cd ~/family-site/heritage` to return to it.

### Start on one computer

Run each command in order. Wait for it to finish before continuing.

```sh
./heritage check
./heritage start
./heritage status
```

`check` verifies the release files and tools and, like local builds, requires Buildx. For a new site, `start` builds missing images from the checkout and starts the services. On an existing site, `start` accepts no image options and starts only the recorded local images. `status` checks the storage and application, then prints the address, release identifier and sign-in options. If you see **Sign in** instead of a setup address, check whether the site is already claimed.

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

### Optional: verified prebuilt images

Building from source is the default. Prebuilt images are optional. Use them only from a release after you have verified the image lock and its digest. A release with prebuilt images includes `heritage-vX.Y.Z-images.json` and its signed attestation `image-lock.jsonl` on the [releases page](https://github.com/qbattersby/heritage/releases).

Pull mode uses `--images pull --image-lock PATH --lock-sha256 HEX` for `check`, a new `start`, `restore`, `upgrade` and `migrate-database`. Plain `check` requires Buildx. `check --images pull` takes the verified lock pair. Pulling needs Docker Engine 28 or newer and Compose 2.24 or newer, not Buildx.

A lock file and its digest are untrusted until you verify them yourself. Follow [Verify on a trusted workstation](releasing-images.md#verify-on-a-trusted-workstation), passing the SHA-256 you verified, not one copied from the lock or an example.

For `v0.7.1`, verify SPDX bundles with the exact versioned predicate `https://spdx.dev/Document/v2.3`. The CLI never fetches a lock or verifies attestations. It checks only the SHA-256 you supply.

For a new site, give both commands the same verified lock and digest:

```sh
./heritage check --images pull --image-lock PATH --lock-sha256 HEX
./heritage start --images pull --image-lock PATH --lock-sha256 HEX
```

`check --images pull` validates the checkout, exact lock bytes, lock fields and local daemon platform without pulling, building or changing an installation. `start` pulls any missing image by its exact digest, checks all five and records them for this installation only. A cold pull needs network access and disk; budget for old and new image sets and backups when upgrading or retaining rollback. If all five locked images are already present locally, acquiring and verifying them needs no network.

The lock must describe the five components (`db`, `backup`, `api`, `migrate`, `app`) at `ghcr.io/qbattersby/heritage-<component>`, with an index digest and `linux/amd64` and `linux/arm64` manifest and config digests, plus a stable `vMAJOR.MINOR.PATCH` tag, a 40-character commit and a matching `heritage-<tag>.tar.gz` archive name and SHA-256 equal to the source archive generated from this checkout. Recompressing or repacking changes the generated bytes and fails. Pull mode assumes a Linux amd64 or arm64 daemon and accepts either the locked config digest or, as verified live on Docker 29's containerd store, the locked platform manifest digest as image ID. A descriptor is required only for a manifest ID; a config ID may omit it, but any provided descriptor must match. Other engines or stores are unverified. The CLI does not detect store type: it compares observed values, fails closed on mismatch and leaves downloaded layers in Docker's store. Validate natively or build locally (default build for a new site; `--images build` for a healthy running existing site).

Each pulled image must also match the lock's repository digest, platform, labels for the source archive SHA-256, component, fixed source repository, commit and tag without the leading `v`, and config digest where exposed. The Docker engine ID and platform must not change during the pull. The CLI supplies all five pinned references through `deploy/prebuilt.yaml`, with `pull_policy: never`. Existing `start`, `stop` and ordinary restarts never pull; only a new `start`, `restore`, `upgrade` or `migrate-database` in pull mode, and stopped `repull`, may pull missing locked images. Mismatches fail closed before an installation is switched or created. Do not edit `.local`, retag images, change a checksum or use another lock to get past a check; use a trusted checkout and a lock you verified.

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

A separate worker takes a database snapshot, copies only referenced media and copies the source archive from the running release rather than regenerating it. Changes to media may briefly wait. A successful backup atomically replaces the previous quick backup in the host’s private Docker volume. A failed run keeps the previous completed archive. Allow at least a minute between starts and keep disk space for the previous backup, the temporary files and the new archive.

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

Restore checks archive structure and checksums, then uses the current reviewed CLI to start a separate site. It never runs backed-up code automatically. Only restore your own trusted archives. Keep the release that created a backup for compatibility. Protect old backups according to the sensitivity of the records they contain. If restoration is interrupted after creating the instance, check `./heritage status --instance rehearsal`, stop that instance and retry with a fresh name. Keep the original installation and archive intact.

Where a release provides verified prebuilt images and you have verified a lock yourself, add `--images pull --image-lock PATH --lock-sha256 HEX` for the matching release. To roll back an upgraded site to the release that made a backup, see [Roll back to the retained release](#roll-back-to-the-retained-release).

## Upgrade or restart

Check `./heritage status` and record the running release. Save a separate backup and verify a restore. Keep a copy of the matching release. Read the [release notes](https://github.com/qbattersby/heritage/releases/latest) and [verify the new download](#download-and-verify-heritage) in a separate folder, using its own filename and checksum. Copy the contents of the freshly extracted `heritage/` folder into the existing project folder, including hidden source files. Keep any local customizations separately. Leave `.local/`, Docker volumes and the original Docker engine in place. Run the upgrade with the existing site running.

```sh
./heritage check
./heritage upgrade
./heritage status
```

`./heritage upgrade` keeps the installation's image mode and makes a backup before switching a running installation. A build installation builds the new checkout's images. A pull installation needs a verified lock pair matching the new checkout: run `./heritage check --images pull --image-lock PATH --lock-sha256 HEX` and `./heritage upgrade --image-lock PATH --lock-sha256 HEX` (or add `--images pull` to `upgrade`, still with the lock pair). To change modes, pass `--images build` from a pull installation, with no lock options, or `--images pull --image-lock PATH --lock-sha256 HEX` from a build installation. Lock options are rejected for builds. If the source and image receipt are unchanged, upgrade reports `Already on this release` and makes no backup. Upgrade can apply database migrations and does not enforce version order or roll back schema changes: do not use it to downgrade. Upgrade refuses an installation created with the legacy Debian PostgreSQL 18 database image and leaves it unchanged; keep that installation on its original release and [migrate to a fresh Alpine installation](#migrate-a-legacy-debian-database) instead. Check the release shown by `status`, sign in, revisit a cited event, open an original photo and verify that revoked access stays revoked. Make a new backup once satisfied.

When the release or image receipt changes, upgrade writes the pre-upgrade backup and saves the previous image receipt beside it as `<backup>.receipt.json`, printing its SHA-256. Keep that backup, receipt file, separately recorded digest, retained images and reviewed old release source. A failure after the switch stops the services but retains the new release settings and volumes; use the pre-upgrade backup and receipt to [roll back](#roll-back-to-the-retained-release) to a fresh instance. Keep the original volumes and backup intact.

Use `./heritage stop` and `./heritage start` for an ordinary restart. An existing installation takes no image flags on `start` and never pulls or builds; it verifies its engine, storage identities and recorded local images before starting. After a host restart, make sure Docker is running and check `./heritage status` again.

### Roll back to the retained release

`./heritage upgrade` does not check version order and has no automatic schema rollback. Never deliberately downgrade through upgrade. To return to a retained release, restore its pre-upgrade backup to a fresh instance; the existing installation is not modified. Before upgrading, keep the reviewed source of the release you trust and the original Docker engine with its images: local tags for built images, including any `-<rebuild>` suffix, and local pulled images. Do not prune them. Keep the pre-upgrade backup, the `<backup>.receipt.json` written beside it by upgrade, and the receipt SHA-256 recorded separately on a trusted channel. The receipt is untrusted data: it records the prior build version, image IDs and optional rebuild token, or the pull platform, lock text, lock SHA-256 and image IDs. Restore checks its exact SHA-256 against `--receipt-sha256` before parsing, requires an ordinary non-symlink file, and validates every field. Never take the digest from the receipt or an example.

Restore the pre-upgrade backup to a fresh instance on a free port different from the running site's port, using the current reviewed compatible CLI:

```sh
./heritage restore /path/to/pre-upgrade-backup.tar --instance rollback --port 4389 \
  --previous-receipt /path/to/pre-upgrade-backup.tar.receipt.json --receipt-sha256 HEX
./heritage status --instance rollback
```

Give `--previous-receipt` and `--receipt-sha256` together; they cannot be combined with `--images`, `--image-lock` or `--lock-sha256`. The restore verifies the backup structure, checksums and media, and requires the backup's source archive SHA-256 to equal the receipt's version. It verifies all five retained images locally against the receipt (build tags including any rebuild suffix, labels and image IDs; or locked pulled repository digests, labels, platform and image IDs) without building, pulling or running files from the backup or an old installer CLI. The current reviewed CLI orchestrates the restore. It creates a separate installation with its own volumes and database and does not modify or replace the existing site.

**Quarantine.** Once the separate instance has been created, a failure or interruption leaves it quarantined: `status` reports the quarantined restore and other commands refuse. Run `./heritage stop --instance rollback` to stop remaining services, then retry with another fresh name. Do not edit `.local`, reuse its name or remove volumes to clear it. Failures before the instance is created leave nothing quarantined.

**Acceptance checks.** Confirm `status` names the new instance and expected localhost address. Sign in with a password from the backup date. Check an original photo, a parent link, a cited event and a known task. Review every administrator and tree assignment, revoked or suspended accounts, passkey registrations and invitation settings while the site is isolated. Do not use the restored site for normal writes until these checks pass. After accepting it, create a new backup before normal use, then point users or your proxy at the new instance, changing configuration with `configure` if needed. Record the backup date and what you verified.

**Limits.** The restored site holds records from the backup date, not changes made after the backup; sessions, passkey challenges and invitations were excluded, so users sign in again and issue new links. Exact recovery of a v0.6.0 installation is unproven. Pulled prior images are not downloaded again and built images are not rebuilt: missing or changed images fail closed. The original compatible Docker engine and platform are required, restored pulled images must pass the [pull-mode checks](#optional-verified-prebuilt-images), and the CLI must accept the retained receipt and backup format; do not run an old copy of `./heritage`. Keep disk for both retained and new image sets and backups. Passkeys are tied to the hostname. The retained release receives no newer security fixes; keep the old site and backups protected and leave the upgraded installation intact during review.

### Migrate a legacy Debian database

Earlier installations use a Debian PostgreSQL 18 database image. New installations use Alpine PostgreSQL 18. That distribution change is a boundary: do not swap the database image, retag images or attach the old database volume to the other image. `./heritage upgrade` refuses a legacy Debian installation and leaves it unchanged. `./heritage migrate-database` is only for that Debian-to-Alpine database boundary at PostgreSQL 18; use ordinary upgrade for other updates. To migrate, start from a healthy, running legacy installation and create a fresh Alpine installation:

```sh
./heritage status --instance OLD
./heritage migrate-database --instance OLD --to NEW
./heritage status --instance NEW
```

Replace `OLD` with the running legacy installation’s name and choose an unused lowercase `NEW` name. The source must be healthy and running on its original release; the destination must not exist. Migration creates a fresh installation with its own volumes and identities and the same site settings and origin as `OLD` (mode, address, port or network, passkey and invitation options). It does not reuse the old volumes. Keep `.local/`, the original Docker engine, the legacy installation, its images and its volumes unchanged.

Add `--images build` or `--images pull --image-lock PATH --lock-sha256 HEX` for the current checkout, following the same image-selection rules as a new installation and [upgrade](#upgrade-or-restart): build is the default, pull requires a lock pair you verified yourself, and lock options are rejected for builds. Pulling missing images needs network access and disk; validate unsupported engines or stores natively first.

**Plan downtime and space.** The migration copies and verifies records, media and settings while writes are paused. It needs free disk for the pre-migration backup, temporary files, both installations’ volumes and backups, and both image sets. Allow enough time and do not prune the old images or volumes. Keep the original installation and its reviewed release so you can return to it.

Before relying on the migration, make a separate backup of `OLD` and verify you can restore it. Keep a copy of the legacy release source and its images. As with upgrade, retain the pre-migration backup, the previous image receipt saved beside it as `<backup>.receipt.json`, and the receipt’s SHA-256 recorded separately on a trusted channel; never copy the digest from the receipt or an example. Keep the original installation, its volumes and images intact until you have accepted `NEW`.

After migration, `./heritage status --instance NEW` shows the new installation and any changed reverse proxy target. Keep `OLD` stopped. If your reverse proxy uses a Docker network alias, point it at the new `http://…-web:8080` target printed for `NEW`; a local installation or host proxy keeps the same address and port. Sessions and pending invitation links are not carried over: sign in again with your existing password and issue new invitation links. Check `status`, open the site at the configured origin, verify an original photo, a parent link, a cited event and a known task, and review every administrator, tree assignment, suspended or revoked account, passkey registration and invitation setting. Create a new backup once satisfied. Never point the proxy or users at both installations or run both at the same time: writes made on `NEW` are absent from `OLD` and the data would diverge.

**If you roll back:** stop `NEW` (`./heritage stop --instance NEW`), then start `OLD` (`./heritage start --instance OLD`) on its unchanged original release, settings and volumes. Point the reverse proxy or Docker network target back to `OLD` (in network mode, to the old alias printed by `status --instance OLD`). Records written to `NEW` after cutover are not in `OLD`; keep a backup if you need them. Do not restore over or edit either installation, and do not use `upgrade` to downgrade. If migration fails or is interrupted, keep both installations’ volumes intact; stop any partial `NEW`, check both statuses, and retry with another fresh destination name.

### Recover missing or replaced Docker images

If an image is missing or its ID changed, first select the original local Docker engine. Use the exact trusted source release installed on that site and preserve `.local/`. Investigate unexpected image changes before continuing. Recovery follows the installation's image mode: a built image is not fixed by repulling, and a pulled image is not fixed by rebuilding. `upgrade --images build` only switches modes on a healthy running installation; it is not a repair path for stopped or missing images.

For a default built installation, run these commands in order. Add `--instance research` to each command for a site named `research`.

```sh
./heritage stop
./heritage rebuild
./heritage start
./heritage status
./heritage backup
```

Rebuild checks the full source SHA-256, the Docker engine and all three volume identities. It builds fresh images under separate tags with a new rebuild suffix, verifies them and records the new image IDs for this installation only. The site must be stopped; allow time, disk space and network access. It refuses a pull installation. The ordinary `./heritage build` command leaves existing installations’ image IDs unchanged.

For a pulled installation, stop the site and re-download only missing images from the saved, verified lock:

```sh
./heritage stop
./heritage repull
./heritage start
./heritage status
./heritage backup
```

Repull checks the engine, volumes and that the source matches the saved version, then pulls missing images by the locked digest and platform only. Every observed image ID must equal the saved receipt before all five are verified; it never rebuilds, changes the lock or accepts a different image. It refuses a built installation and points to `./heritage rebuild`.

If the source differs, compare the SHA-256 printed by `./heritage check` with the one recorded in the installation or requested by `rebuild`. A failed rebuild or repull leaves the previous settings in place. Never edit image IDs, remove volumes, retag or create empty replacements to bypass a failed check. If the original storage is lost or a restore was interrupted, [restore a trusted backup into a fresh installation](#restore-to-a-separate-site).

## Troubleshooting

Run `./heritage status` from the original installation folder on the host. Add `--instance` and the name if you chose one. If the site has never started, begin with the [tool checks](#prepare-your-computer).

| Symptom | First thing to check |
| --- | --- |
| A command is missing, or Docker shows only a client | Start Docker Desktop or the Linux Docker service. Check the server version, Compose and, for builds, Buildx in the same terminal. In WSL, verify distribution integration. |
| Permission denied or a private folder warning | Use the original account on a filesystem supporting Unix permissions. For a new site, extract the verified archive in your home folder. Avoid opening access to `.local/` or the Docker socket. |
| A remote engine or changed storage is reported | Check `docker context show` and select the original local engine. Preserve all volumes. Do not bypass the identity check or create replacements. |
| Port already in use | For a new site, try `./heritage start --port 4388`. On a running site, use `./heritage configure --port 4388`. If stopped, free the original port and start the site first. |
| “Could not check the setup status” over SSH | Keep the tunnel open and open the exact `localhost` address from `./heritage status` in your browser. On v0.6.0 (issue #2), use `localhost` rather than `127.0.0.1` if the port matches and the services are ready. You can finish setup without reinstalling or updating. |
| Setup code unavailable | Use an interactive terminal on the host. Check the instance and `status`. If already claimed, sign in or [recover the account](#recover-an-account). |
| Page unavailable or sign-in rejected | Use the exact address and port from `status`. On another device check DNS, VPN, certificate and proxy headers. For a missing service, run `./heritage start` on the original instance. |
| A collected backup is older than expected | Wait for a new **Last successful backup** time, then run `./heritage collect` again. Check available space and the backup worker in `status`. |
| An image is missing | Follow [image recovery](#recover-missing-or-replaced-docker-images) with the exact installed source. Keep the data volumes intact. |
| A lock, checksum or source check fails | Compare the exact `--lock-sha256` with the digest verified on your trusted workstation ([releasing images](releasing-images.md#verify-on-a-trusted-workstation)) and use the matching trusted checkout. Do not edit the lock, checksum, image IDs or `.local/`. |
| Pulled image, platform or store rejected | Follow the [pull-mode checks](#optional-verified-prebuilt-images) and validate your Linux amd64 or arm64 engine and image identity natively; other engines or stores are unverified. For a pulled installation, stop it and run `./heritage repull`; if storage is lost or a restore was interrupted, restore a trusted backup into a fresh installation. Use `./heritage upgrade --images build` only to switch a healthy running installation, not to repair stopped or missing images. Unsupported values fail closed. |
| A restore reports quarantined | Keep the volumes intact. Stop that instance with `./heritage stop --instance NAME`, then retry with a fresh name and trusted archive. |
| Upgrade refused on a legacy Debian database installation | Do not bypass the distribution check. Keep its original release and [migrate to a fresh Alpine installation](#migrate-a-legacy-debian-database), or roll back to a retained release. |
| Migration refused or interrupted | Check that the source is healthy, running and legacy, and that `--to` names an unused destination. Keep volumes intact, stop any partial destination and retry with another fresh name. |

For help, share the release identifier, mode, steps and exact error with private details removed. Use a fictional example. Keep setup codes, invitations, family data, logs and backups private. [Report a security issue privately](../SECURITY.md#report-a-security-problem-privately).
