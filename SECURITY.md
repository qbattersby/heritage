# Security and privacy

## Report a security problem privately

Use **Security**, then **Report a vulnerability** on the project’s GitHub repository. Include the Heritage release identifier from `./heritage status`, installation mode, expected behaviour and a concise example using fictional data. The maintainer reviews reports privately. If private reporting is unavailable, request a private contact channel from the maintainer without disclosing the issue.

Never include live URLs, invitation links, setup codes, passwords, cookies, database dumps, private keys, real family records, photos or unredacted logs. Use the [regular issue forms](CONTRIBUTING.md) for ordinary bugs and ideas.

## Before inviting anyone

- Keep the default loopback binding for one-computer use. For another device use an [HTTPS reverse proxy](docs/hosting.md#share-over-https), preferably on your private network or VPN. Use a maintained Docker Engine. [Older Docker versions](https://docs.docker.com/engine/network/port-publishing/) have a known limitation with ports published to localhost.
- Choose one stable address. The server checks the browser’s origin and host. On HTTPS the session cookie is host-only, Secure and HttpOnly. A signed-in session expires after seven days. The server stores a digest of its random session secret.
- Use unique passwords and enroll passkeys on trusted devices. Passkeys use WebAuthn with user verification. Password sign-in remains available. A passkey cannot protect an easily guessed password. The host operator can reset an account.
- A Viewer can see the entire assigned tree, including living people, photos, notes, sources and contact details. A Viewer can copy what they see. Make a separate tree when some records must remain private. An Editor can change facts. Reserve administrator access for people you trust with every record and account.
- Current and future Editors and administrators can read shared tasks and correction history. Earlier names, contact details and notes can remain in history after a correction. Deleting a person or personal event removes its revisions. Linked tasks can remain after deletion. A backup may retain both. Keep confidential client work in separate trees and protect downloaded research and review files.
- Send each invitation directly to one person. It is a single-use bearer link. The email entered during registration identifies the account and is not verified by email. Check who joined. Revoke unclaimed links and remove access that is no longer needed.
- Keep the Docker socket, private settings, logs and backup files away from untrusted users. A person who controls Docker or this host can read your records. Files and backups are not end-to-end encrypted. Use full-disk encryption and encrypted off-device backups.
- The app does not require an external identity provider or research service. The optional agent workspace has its own [data boundary](mcp/README.md#connect-an-agent). Decisions to send places to a map service or records to an AI provider are separate disclosures.

## If a device or link is lost

1. For an unused link, open **Members** and choose **Revoke**. If it was redeemed, remove the tree access. If needed, suspend the account in **People & access**.
2. From a trusted device, use **Account** to change the password or **Sign out everywhere**. Sign back in and remove any missing device’s passkey. Changing a password leaves enrolled passkeys in place.
3. If you cannot sign in, use [host recovery](docs/hosting.md#recover-an-account). Choose `--remove-passkeys` when a device is untrusted.
4. If host access is in doubt, take the site off the network, preserve private evidence, and restore a trusted backup on a clean host. Review access before reconnecting. Assume information already copied might remain with its recipient.

## Release and dependency policy

Use a reviewed release or checkout, keep its source and make a restorable backup before upgrading. The CLI builds locally from a fixed [source list](release-files.txt) and generates the source archive internally for builds; no manual tarball is needed. Backups copy the source archive from the running release instead of regenerating it. It checks image labels and IDs and never publishes images or needs a registry login.

Use prebuilt images only from a release after [verifying the image lock](docs/releasing-images.md#verify-on-a-trusted-workstation) and its digest. A release with prebuilt images includes `heritage-vX.Y.Z-images.json` and its signed attestation `image-lock.jsonl` on the [releases page](https://github.com/qbattersby/heritage/releases). For `v0.7.1`, verify SPDX bundles with the exact predicate `https://spdx.dev/Document/v2.3`. The CLI checks only your SHA-256 before parsing.

Pull mode uses `--images pull --image-lock PATH --lock-sha256 HEX` for `check`, new `start`, `restore`, `upgrade` and `migrate-database`. Pulled images must match locked repository digest, platform, labels and image ID: config digest or platform manifest digest. Manifest IDs need a matching single-image descriptor, and any provided descriptor must match. Config IDs may omit it. Validate engine and platform natively. Mismatches fail closed.

The CLI passes pinned references through `deploy/prebuilt.yaml` with `pull_policy: never`. Existing `start`, `stop` and restarts never pull; only a new pull-mode `start`, `restore`, `upgrade` or `migrate-database`, and stopped `repull`, may. `upgrade` inherits the mode: pull needs a lock pair; build rejects lock options. `migrate-database` selects images like a new installation, defaulting to build.

Upgrade writes the pre-upgrade backup and a private `<backup>.receipt.json` beside it (never overwritten) and prints the receipt SHA-256. Keep that digest separately on a trusted channel. The receipt is untrusted data read only after its exact SHA-256 matches. Upgrade does not check version order and has no automatic schema rollback: never deliberately downgrade through upgrade. A failure after the switch stops services but retains the new release settings and volumes. A [rollback](docs/hosting.md#roll-back-to-the-retained-release) restores the backup to a fresh instance with the current reviewed compatible CLI, requires the backup source and retained images to match the receipt, and never executes backed-up source or an old installer. Exact recovery of v0.6.0 installations is unproven. Rollback does not modify the existing installation; a failed restore stays quarantined. Do not use a restored site for normal writes until acceptance checks pass, and take a new backup after accepting. Retained images, receipts and backups increase exposure if the host is compromised; keep them access-controlled and keep backups encrypted.

These checks detect mix-ups and authenticate only the lock digest you verified. They cannot authenticate an untrusted checkout, workstation or backup. Review the source and origins before running either.

New installations use the Alpine PostgreSQL 18 database image. Installations on the legacy Debian PostgreSQL 18 image are not upgraded across that distribution boundary: ordinary `upgrade` refuses them. The explicit `./heritage migrate-database --instance OLD --to NEW` creates a fresh Alpine installation with its own volumes and the same settings and origin; keep the original installation, its release images, backup and previous receipt for rollback, stop the new instance before starting the original, and never run both or point the proxy at both. Do not mix database images and volumes, retag images or edit `.local` to bypass the boundary.

The web service is the only ingress. Only administrators can request a quick backup, with current password confirmation. The dedicated internal worker can read the database and media. It has no Docker socket or host directory mount, and the web application receives only progress and a timestamp. The API and PostgreSQL stay on an internal Docker network. Keep the web source download available. Do not put secrets or family materials in the release list. Disable logging of invite paths, sensitive headers, bodies and query strings at any outer proxy. Apply connection and request limits there, especially when exposing a site outside a private network.
