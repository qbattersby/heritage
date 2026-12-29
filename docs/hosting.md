# Hosting Heritage

[Quick start](../README.md#install-it-yourself) · [Privacy checklist](../SECURITY.md) · [User guide](guide.md)

## Choose an installation

Run the commands in the project folder on the computer that hosts Heritage. The default installation is called `main`. Each named installation gets independent settings, passwords, project names and volumes. Use a different port for each local site.

| Where people sign in | Mode | What Heritage publishes |
| --- | --- | --- |
| On the same computer | `local` | A loopback port at `http://localhost:4387` by default |
| Through an HTTPS proxy on the host | `proxy` | A loopback port for that proxy |
| Through a proxy running in Docker | `network` | A web service alias on an existing proxy network, with no published host port |

For a second site, run `./heritage start --instance research --port 4388`. Include `--instance research` on every command for it, including `./heritage setup-code --instance research`. Claim each installation separately in a private terminal.

## Share over HTTPS

Use a DNS name you control and a certificate trusted by the devices you invite. Private DNS and a VPN work well for a family. Use the full origin, with a port only if it is nonstandard, no subdirectory and no trailing slash. Choose this address before enrolling passkeys. You supply DNS, certificates, reverse proxy and network access.

### A proxy on the host

For an existing local installation, replace the example name with your own.

```sh
./heritage configure --mode proxy --origin https://tree.example.org
./heritage status
```

For a fresh site use `start` instead of `configure`. Set the proxy’s upstream to the local address printed by `status`. For example, a Caddy site on the same host can use this configuration.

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

Use the installation-specific `http://…-web:8080` target printed by `status`. A Docker proxy's own localhost points to that container. Keep unrelated containers off this network.

### Check either proxy

Preserve the original HTTP `Host` including a nonstandard public port and the browser’s `Origin` header. Forward the complete site. Disable response caching and sensitive request logging. Allow uploads up to 65 MiB and enough time for imports. The application ignores identity headers. A second access gate at the proxy may cover the entire site, and users still sign in to Heritage.

From a different device, open the HTTPS URL. Check the certificate, sign in, enroll a passkey and sign out. Confirm that a private window asks you to sign in. Do not forward PostgreSQL, the API port or the Docker socket. When a proxy handles many users, apply client-based rate limits at the edge. The built-in limiter sees the immediate peer.

## Control invitations and passkeys

```sh
./heritage configure --invites off
./heritage configure --passkeys off
./heritage configure --passkeys on --invites on
```

A settings change makes a backup, briefly pauses the service, signs everyone out and invalidates invitation links. Disabling invitations preserves existing access. Disabling passkeys preserves registrations and leaves password sign-in available. A change of hostname requires password sign-in and a new passkey for that hostname. [How passkeys work](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API).

To return to one-computer use, remove the public proxy route and run `./heritage configure --mode local`. Local sites use `localhost`. Typing the numerical IP address or a different hostname will fail the host check.

## Recover an account

Open **Account** to add a passkey, remove a key, change your password or sign out everywhere. Adding or removing a key requires your password. Keep that password somewhere safe.

If you lose access, use a private interactive terminal on the host. Run `./heritage recover` and enter the account email and a new password at the prompts. The command ends that account’s sessions. Use `./heritage recover --remove-passkeys` to also remove its passkeys. Recovery cannot create an account, promote it or undo a suspension. Another administrator can reactivate a suspended account.

## Back up and test a restore

### From the website

As an administrator, open **Account**, then **Backups**, select **Create backup** and confirm your password. You can leave the page and check the completion time later. The web service shows progress and the last successful time. There is no download or remote restore control.

A separate worker takes a database snapshot, copies only referenced media and includes the corresponding application source. Changes to media may briefly wait. A successful backup atomically replaces the previous quick backup in the host’s private Docker volume. A failed run keeps the previous completed archive. Allow at least a minute between starts and keep disk space for the previous backup, the temporary files and the new archive.

Wait for **Last successful backup** to show the new completion time. Run `./heritage collect` on the host to copy the latest completed quick backup to a new private file. If a backup is still running, the command can collect an older copy. It checks the structure and checksums first. Use `--instance` for a named site. Encrypt the file before storing a copy on another device. One quick backup on the same disk cannot protect against disk failure.

### From the terminal

1. Run `./heritage backup` with the site running. Writes pause while the database and media are captured. The command prints the location of a private, **unencrypted** tar file under `.local/main/backups/`.
2. Keep an encrypted copy on another device. The tar includes family records, password hashes, passkey registrations, original uploads and the running application source. It excludes browser sessions, pending passkey challenges and invitation links. GEDCOM alone omits accounts and photo files.
3. Test the backup using a new name and a free port. Substitute the exact file path printed by the backup command.

```sh
./heritage restore /path/to/backup.tar --instance rehearsal --port 4389
./heritage status --instance rehearsal
```

4. Sign in again with a password. Check a relationship, a source, an original photo and one member’s access. Stop the rehearsal with `./heritage stop --instance rehearsal`. Its volumes remain for inspection.

**Before reconnecting a restored site**, review every administrator, tree assignment and suspended account. A backup restores the password hashes, passkey registrations and access levels from the day it was made. Revoke any access removed since then. If a device or password was compromised, [recover that account and remove its passkeys](#recover-an-account) while the site is still isolated.

Restore checks archive structure and checksums, then uses the current reviewed checkout to start a separate site. It never runs backed-up code automatically. Only restore your own trusted archives. Keep the release that created a backup for compatibility. Protect old backups according to the sensitivity of the records they contain.

## Upgrade or restart

Keep the installation directory and `.local/` together. Back up first. Review changes from a trusted release and update the source files in that directory. Leave private settings and Docker volumes in place.

```sh
./heritage check
./heritage upgrade
./heritage status
```

Upgrade builds the new images and makes a backup before switching a running installation. It can apply database migrations. Check your records and make a new backup once satisfied. To recover after a failed upgrade, keep the original volumes and restore the pre-upgrade archive to a fresh name with a matching release.

Use `./heritage stop` and `./heritage start` for an ordinary restart. An existing installation verifies its engine and storage identities before starting.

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

If the source differs, compare the SHA-256 printed by `./heritage check` with the one requested by `rebuild`. A failed rebuild leaves the previous settings in place. Never edit image IDs, remove volumes or create empty replacements to bypass a failed check. If the original storage is lost or a restore was interrupted, [restore a trusted backup into a fresh installation](#from-the-terminal).
