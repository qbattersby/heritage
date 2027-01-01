# Heritage

**Your own private family tree website. Ask your agent to set it up, then invite the people you trust.**

Keep the photos, family stories and evidence behind each connection on a computer you control. Explore a branch, compare two people with the same name, or open a birth record to see where a date came from. Choose English or French on a phone or a desktop.

**[Documentation](https://tools.battersby.ca/heritage/docs/)** · [Self-hosting guide](https://tools.battersby.ca/heritage/docs/install/) · [Latest release](https://github.com/qbattersby/heritage/releases/latest)

[Offline guide](docs/guide.md) · [Guide en français](docs/guide.fr.md) · [Hosting and recovery](docs/hosting.md) · [Technical reference](docs/reference.md) · [Contribute](CONTRIBUTING.md)

[![A fictional family in Heritage’s tree view](docs/screenshots/tree.jpg)](docs/guide.md#explore-a-branch)

## What you can do in Heritage

Open a tree and select its name for **Tree menu**. In full screen, use the three dots. To try the controls without touching a real tree, [find the right August Reed](docs/guide.md#which-august-reed) in the fictional practice family.

| I want to… | Start here |
| --- | --- |
| Find someone and follow a branch | [Find person](docs/guide.md#explore-a-branch) accepts names and birth years. Explore Family, Tree, Pedigree or Fan. **Show connection** traces a family path and explains the relationship in both directions when they differ. |
| Check a claim | [Read a profile](docs/guide.md#read-a-profile). Open an event citation or select a citation count in **Tree menu** under **Sources** to see which records use it. |
| Read a scan | Open a gallery image and choose [Read text (OCR)](docs/guide.md#read-printed-text-from-an-image) for printed English or French. Review the text on your device before copying, downloading or sharing it. |
| Give a relative a copy | In **Profile**, select **More** to [copy details or print](docs/guide.md#copy-or-print-a-record) an individual profile or a family group sheet with citations. Review the names and dates before sharing. |
| Trace a family through time | Editors can explore event locations in **Places**, filter **Timeline** by branch or period, and revisit [bookmarks, recent changes and anniversaries](docs/guide.md#return-to-a-record-or-a-date). |
| Document a search | Editors can [keep a private log](docs/guide.md#keep-a-private-log) or [share a task](docs/guide.md#share-a-research-task) with a question, reference, due date and outcome, including a search that found nothing. |
| Check the tree | Editors can [review 17 kinds of findings](docs/guide.md#review-the-tree), compare possible duplicates side by side and check missing citations. The checks never change or merge records. |
| Correct an entry | Editors can [edit people, relationships and events](docs/guide.md#make-a-correction) and [undo eligible corrections](docs/guide.md#check-or-undo-a-correction) to profile and personal event fields. Deletions require a backup for recovery. |
| Move or protect my work | Administrators can [exchange selected fields in GEDCOM](docs/gedcom.md) or [back up the installation](docs/hosting.md#back-up-and-test-a-restore) with accounts, original uploads and application source. |

## Ask an agent to install Heritage

Open this folder with a coding agent on the computer that will host the tree. Give it this prompt.

> Set up my own private family tree website using this copy of Heritage. Read the README and SECURITY.md. Check for an existing installation first. Run `./heritage check` and, for a new local installation, `./heritage start`. Keep it on localhost. Show me the address, how I can privately claim the first account, add a passkey and make a backup. Leave passwords, setup codes, .local files and family records to me. Ask before changing a running installation, connecting another service or making anything reachable from another device.

An agent is optional. Heritage runs on its own. It comes with a practice exercise and tools for organizing research. You supply the family records. There is no subscription, paid records catalogue or automatic upload to a model.

## Install it yourself

Use a local Docker Engine 28 or newer with Linux containers, Compose v2.24 or newer and Python 3.11 or newer with a POSIX shell. Run inside Linux, macOS or a Linux environment such as WSL2. Keep the project on a filesystem with Unix file permissions. By default, Heritage builds its five images from this checkout. Plain `./heritage check` and building need Buildx with the Docker container driver; building also needs internet access for base images and packages. When building images, Heritage generates the source archive internally from `release-files.txt`; do not create a tarball. Backups copy the source archive from the running release instead of regenerating it. Heritage creates a temporary builder, then removes it and its cache once the images are loaded. Allow additional disk space during the build. Existing Docker caches stay untouched.

From the extracted project folder, run these commands.

```sh
./heritage check
./heritage start
```

Build locally by default. A release with prebuilt images includes `heritage-vX.Y.Z-images.json` and its signed attestation `image-lock.jsonl`, available on the [releases page](https://github.com/qbattersby/heritage/releases). Use them only after you have [verified the image lock and its digest](docs/releasing-images.md#verify-on-a-trusted-workstation) on a trusted workstation. Verify the SPDX bundles with the exact predicate `https://spdx.dev/Document/v2.3`.

[Pulling is opt-in](docs/hosting.md#optional-verified-prebuilt-images): `check --images pull` takes the verified lock pair. Only a new `start`, `restore`, `upgrade` or `migrate-database` in pull mode and stopped `repull` may download missing locked images.

Open the setup address printed by `start`, normally [http://localhost:4387/signup](http://localhost:4387/signup). If the host has no browser, [open an SSH tunnel](docs/hosting.md#start-on-one-computer) and use that same `localhost` address on your computer. In a private terminal on the host, run `./heritage setup-code`. Enter the code on the setup screen, choose your email and a unique password, then select **Create account**. The first account is an administrator. The code stops working once the account exists.

1. For one computer, stay on localhost. For access from other devices, [set up HTTPS](docs/hosting.md#share-over-https) and sign in at your chosen address before adding a passkey. Passkeys are tied to the hostname.
2. Open **Account** and choose **Add a passkey**. Keep your password in a password manager for recovery and sensitive changes.
3. Choose **Try the practice tree** or **New tree**. Add a person or [import a GEDCOM file](docs/gedcom.md) into an empty tree.
4. In **Account**, open **Backups**, select **Create backup** and confirm your password. Wait for **Last successful backup** to show the new completion time. Then run `./heritage collect` on the host. Encrypt the file before storing a copy off this computer.

If the port is busy, choose another with `./heritage start --port 4388` on first run. For a running installation use `./heritage configure --port 4388`. If a stopped site’s port has been taken, free its old port and start the site before changing it. Run `./heritage status` to see its address.

## Give each relative the right access

There is no fixed limit on accounts or administrators. Each member can edit one tree, view another and have no access to the rest. Start everyone with the least access they need.

| Role | Access |
| --- | --- |
| **Viewer** | Browse an assigned tree, including living people, contact details, photos and sources. Copy, print and read text from images locally. |
| **Editor** | Everything a Viewer can do on that tree. Add and edit people, events and sources. Add family links and citations, upload photos, share transcriptions, and use research and review tools. |
| **Administrator** | All trees. Manage accounts and invitations, create trees, manage deletions, exchange GEDCOM files and request backups. |

To invite someone, open a tree and choose **Tree menu**, **Members**, select a role and expiry, then **Create invitation link**. Send the single-use link privately. Whoever redeems it first gets access, including information about living people. Use **People & access** to update assignments, promote administrators, suspend an account or end its sessions. [Read the sharing guide](docs/guide.md#invite-someone).

## Keep your work

In **Account**, administrators can choose **Create backup** and enter their current password. Check the completion time before leaving. The latest successful quick backup stays on the host. It replaces the previous quick backup. Run `./heritage collect` on the host to save a separate file. There is no browser download of account data.

The command line can also create a separate backup directly.

```sh
./heritage status
./heritage backup
./heritage stop
./heritage start
```

The database and original uploads live in Docker volumes. The private `.local/` directory connects this checkout to those volumes. Keep both. A Git clone alone cannot recover a tree. Backups also include accounts, passkey registrations, access levels and the exact application source. [Test a restore, upgrade the software or recover an account](docs/hosting.md). Before upgrading, keep the reviewed source and local images you trust; upgrade saves a pre-upgrade backup with an image receipt for [rollback](docs/hosting.md#roll-back-to-the-retained-release). Do not use upgrade to downgrade; rollback restores a backup to a fresh instance.

Installations using the earlier Debian PostgreSQL 18 database image are legacy: ordinary `./heritage upgrade` refuses them. Back up first, then migrate explicitly to a fresh Alpine installation with `./heritage migrate-database --instance OLD --to NEW` ([legacy database migration](docs/hosting.md#migrate-a-legacy-debian-database)). Keep the original installation, images and volumes for [rollback](docs/hosting.md#migrate-a-legacy-debian-database): stop the new instance and start the original on its unchanged release. Do not run both or point users at both.

[![A fictional profile with a citation and links to relatives](docs/screenshots/person.jpg)](docs/guide.md#read-a-profile)

## Research a relative

Open **Research** on a profile to [find archives](docs/guide.md#find-a-record) by place, period and event. Suppose the 1930 birth register lists two people with the same name. Record the volume and pages you checked, compare relatives and cite the relevant entry on the event.

**Tasks** are saved for the tree’s editors and administrators. **Private log** stays in this tab. Use **Files** then **Download research** before reloading or leaving the tree. A site backup cannot recover notes you kept only in the browser.

## Research with an agent

A good first task is to turn a family document into proposed facts with page references, flag conflicts and let you decide what to save. Review the evidence before adding a connection. Sharing private records with a hosted model sends data beyond your server.

The optional [local research workspace](mcp/README.md) supports reviewed changes, citations and undo using fictional examples. It is separate from the hosted database. Installing Heritage does not grant an agent live access to your tree.

### Connect your agent to a hosted tree

Already running [Heritage v0.8.0 over HTTPS](docs/hosting.md)? Copy this into your agent:

> Set up Heritage using https://github.com/qbattersby/heritage/blob/v0.8.0/mcp/SETUP.md. Walk me through the private steps, check the connection and stop. Don't change any records.

Your agent prepares the client. You choose the tree, keep the connection secret out of chat and review each proposed change. Repeating the same cited entry leaves the tree unchanged. [How it works](mcp/README.md#hosted-archive-upserts)

## Help improve Heritage

[Report a bug, suggest a feature or submit a pull request](CONTRIBUTING.md). Please use fictional examples. [Report security concerns privately](SECURITY.md). For development, the [fictional preview](tests/preview/README.md) lets you try the interface without a family database.

Every installation includes a **Source code** download for the version it runs.

<sub>Based on <a href="https://github.com/Jyok1m/heirloom">Heirloom by Joachim Jasmin</a> · <a href="LICENSE">AGPL-3.0-only</a> · <a href="NOTICES.md">Credits and changes</a></sub>
