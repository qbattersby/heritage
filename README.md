# Heritage

**Your own private family tree website. Ask your agent to set it up, then invite the people you trust.**

Keep the photos, family stories and evidence behind each connection on a computer you control. Explore a branch, compare two people with the same name, or open a birth record to see where a date came from. Choose English or French on a phone or a desktop.

**[Documentation](https://tools.battersby.ca/heritage/docs/)** · [Self-hosting guide](https://tools.battersby.ca/heritage/docs/install/) · [Latest release](https://github.com/qbattersby/heritage/releases/latest)

[Offline guide](docs/guide.md) · [Guide en français](docs/guide.fr.md) · [Hosting and recovery](docs/hosting.md) · [Contribute](CONTRIBUTING.md)

[![A fictional family in Heritage’s tree view](docs/screenshots/tree.jpg)](docs/guide.md#explore-a-branch)

## Ask an agent to install Heritage

Open this folder with a coding agent on the computer that will host the tree. Give it this prompt.

> Set up my own private family tree website using this copy of Heritage. Read the README and SECURITY.md. Check for an existing installation first. Run `./heritage check` and, for a new local installation, `./heritage start`. Keep it on localhost. Show me the address, how I can privately claim the first account, add a passkey and make a backup. Leave passwords, setup codes, .local files and family records to me. Ask before changing a running installation, connecting another service or making anything reachable from another device.

An agent is optional. Heritage runs on its own. It comes with a practice exercise and tools for organizing research. You supply the family records. There is no subscription, paid records catalogue or automatic upload to a model.

## Install it yourself

Use a local Docker Engine 28 or newer with Linux containers, Compose v2.24 or newer and Buildx, plus Python 3.11 or newer and a POSIX shell. Run inside Linux, macOS or a Linux environment such as WSL2. Keep the project on a filesystem with Unix file permissions. The first build needs internet access for base images and packages. Buildx must support the Docker container driver. Heritage creates a temporary builder, then removes it and its cache once the images are loaded. Allow additional disk space during the build. Existing Docker caches stay untouched.

From the extracted project folder, run these commands.

```sh
./heritage check
./heritage start
```

Open [localhost on port 4387](http://localhost:4387). In a private terminal on that same computer, run `./heritage setup-code`. Enter the code on the setup screen, choose your email and a unique password, then select **Create account**. The first account is an administrator. The code stops working once the account exists.

1. For one computer, stay on localhost. For access from other devices, [set up HTTPS](docs/hosting.md#share-over-https) and sign in at your chosen address before adding a passkey. Passkeys are tied to the hostname.
2. Open **Account** and choose **Add a passkey**. Keep your password in a password manager for recovery and sensitive changes.
3. Choose **Try the practice tree** or **New tree**. Add a person or [import a GEDCOM file](docs/gedcom.md) into an empty tree.
4. In **Account**, open **Backups**, select **Create backup** and confirm your password. Wait for **Last successful backup** to show the new completion time. Then run `./heritage collect` on the host. Encrypt the file before storing a copy off this computer.

If the port is busy, choose another with `./heritage start --port 4388` on first run. For a running installation use `./heritage configure --port 4388`. If a stopped site’s port has been taken, free its old port and start the site before changing it. Run `./heritage status` to see its address.

## Give each relative the right access

There is no fixed limit on accounts or administrators. Each member can edit one tree, view another and have no access to the rest. Start everyone with the least access they need.

| Role | Access |
| --- | --- |
| **Viewer** | Browse an assigned tree, follow relationships and read profiles, contact details, photos and sources. |
| **Editor** | Everything a Viewer can do on that tree. Add and edit people, events and sources. Add family links and citations, upload photos, replace portraits, and use Hints and Places. |
| **Administrator** | All trees. Manage accounts and invitations, create and delete records and trees, and import and export GEDCOM. |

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

The database and original uploads live in Docker volumes. The private `.local/` directory connects this checkout to those volumes. Keep both. A Git clone alone cannot recover a tree. Backups also include accounts, passkey registrations, access levels and the exact application source. [Test a restore, upgrade the software or recover an account](docs/hosting.md).

[![A fictional profile with a citation and links to relatives](docs/screenshots/person.jpg)](docs/guide.md#read-a-profile)

## Research a relative

Open **Research** on a profile to find archives by place, period and event. Search the built-in directory or open a local JSON directory. Track what you checked in a private research file. [Find a record](docs/guide.md#find-a-record)

## Research with an agent

A good first task is to turn a family document into proposed facts with page references, flag conflicts and let you decide what to save. Review the evidence before adding a connection. Sharing private records with a hosted model sends data beyond your server.

The optional [local research workspace](mcp/README.md) supports reviewed changes, citations and undo using fictional examples. It is separate from the hosted database. Installing Heritage does not grant an agent live access to your tree.

## Help improve Heritage

[Report a bug, suggest a feature or submit a pull request](CONTRIBUTING.md). Please use fictional examples. [Report security concerns privately](SECURITY.md). For development, the [fictional preview](tests/preview/README.md) lets you try the interface without a family database.

Every installation includes a **Source code** download for the version it runs.

<sub>Based on <a href="https://github.com/Jyok1m/heirloom">Heirloom by Joachim Jasmin</a> · <a href="LICENSE">AGPL-3.0-only</a> · <a href="NOTICES.md">Credits and changes</a></sub>
