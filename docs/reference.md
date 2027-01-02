# Technical reference

To put a tree on your own computer or server, start with the [self-hosting guide](hosting.md). The developer tools below are optional.

## Architecture and performance

### Where your records live

The [Compose configuration](https://github.com/qbattersby/heritage/blob/main/compose.yaml) runs four services. A separate migration job prepares the database before the API starts.

| Service | Responsibility |
| --- | --- |
| Web app | Nginx serves the React interface and forwards requests to the API. Point your HTTPS proxy at the web app. |
| API | NestJS checks the session and tree permissions, reads and writes records, and handles media. |
| Database | PostgreSQL stores the trees, accounts, access grants and shared research. |
| Backup worker | The worker reads the database and referenced originals to create the latest quick backup. It has read-only access to the media. |

The database, original uploads and quick backup occupy separate Docker volumes. Keep the installation’s private `.local/` directory with the checkout. A copy of the source alone cannot recover your records. Store encrypted backup copies off the host and test a restore.

### Why the first visit takes longer

When you open a tree, Heritage loads the people and links needed to draw it. **Find person** can then match a name in the browser. Opening a detailed profile, viewing a photo or reading printed text requires additional data. The server checks access to the tree before sending the initial records. The [web configuration](https://github.com/qbattersby/heritage/blob/main/application/apps/heritage-app/nginx.conf) marks that response private and tells caches not to store it.

In a test with a fictional tree, gzip compression and a dedicated tree request reduced the data transferred from opening the tree through the first matching name.

| Measurement | Before optimization | With compression and a dedicated tree request |
| --- | ---: | ---: |
| Transferred through first match | 5.77 MB | 1.36 MB |
| Median time on the same computer | 405 ms | 344 ms |
| Median time at a simulated 10 Mbps and 40 ms latency | 5.16 s | 1.51 s |

The test used 13,419 fictional people in many small families without photos. The server was running and the user was signed in. Each trial used a fresh browser context. There were eight local trials and four with network throttling. The timings exclude a fixed 600 ms pause before typing. To investigate a slow site, measure opening the tree, looking up a second name and loading an original image separately.

### Compatibility with earlier names

- `HERITAGE_MODE` and `HERITAGE_SETUP_CODE` take precedence when present; `HEIRLOOM_MODE` and `HEIRLOOM_SETUP_CODE` remain accepted when the new names are absent.
- Browser preferences use the new `heritage-theme`, `heritage-lang` and `heritage-collapsed-<tree>` keys.
- Backups use `.heritage`; existing `.heirloom` backups remain supported. The release source check rejects both suffixes.
- Research snapshots accept both `heritage-research/v1` and legacy `heirloom-research/v1`; research books continue to use `heritage-research-book/v1`.

## Local research with MCP

The optional Model Context Protocol (MCP) server lets a compatible client inspect a research file or edit a separate working copy. It has no automatic connection to your hosted database. The fictional exercise below runs without a model or a Heritage account.

The separate [hosted archive connector](../mcp/README.md#hosted-archive-upserts) can publish reviewed person and evidence changes to one existing tree. It requires an HTTPS site, a dedicated Editor grant and independent owner approval for each change.

### Connect your agent to a hosted tree

[Back up and upgrade](hosting.md#upgrade-or-restart) before connecting. On v0.8.0, send your agent this message:

> Set up Heritage using https://github.com/qbattersby/heritage/blob/v0.8.0/mcp/SETUP.md. Walk me through the private steps, check access and stop. Don't change any records.

1. **Your agent** prepares the client with your permission. `node mcp/config.mjs --hosted` prints a client entry containing no credentials.
2. **You** run `./heritage archive setup` on the host and `node mcp/connect.mjs` on the client computer. Paste the private JSON into that hidden prompt, never into chat.
3. **Your agent** calls `get_archive_connection`. Check the tree ID and expiry. This check reads no family records.

For a real record, the agent calls `preview_archive_upsert` and shows the evidence. You run `./heritage archive approve PREVIEW_ID` on the host. The agent can then apply that exact preview with `apply_archive_upsert` and check `get_archive_upsert_status`. Keep the same archive, person and source keys on later runs. Never use a name alone to identify someone.

### Check the example without editing

Use Node.js 22.23.1 or later. From the project root in a development copy, install the MCP dependencies and validate the bundled Meadow Family example.

```sh
npm --prefix mcp ci --ignore-scripts
node mcp/validate.mjs --demo
```

Expect 28 people, 11 family groups, 56 events, five sources and eight citations. Validation checks the file’s structure. It cannot tell you whether a person is correctly identified or whether a note is safe to share.

### Try a change on a fictional copy

Choose a new directory outside the project. The following exercise saves six changes, including Clara Reed’s birth and a citation to household 27, line 4. Run it once on a fresh copy.

```sh
node mcp/workspace.mjs init "$HOME/Heritage Practice" --demo
node mcp/demo-write.mjs "$HOME/Heritage Practice"
node mcp/workspace.mjs status "$HOME/Heritage Practice"
```

Look for revision 1, 29 people and `backupVerified: true`. To check an existing copy again, run only the last command. Its compressed `.heritage` backups are stored beside the working directory by default. They contain research data and are unencrypted. They cannot restore the website.

### Choose what a client can see

Run `node mcp/config.mjs` to print the read-only demo configuration. To print the editor configuration for the example above, run the following command.

```sh
node mcp/config.mjs --workspace "$HOME/Heritage Practice"
```

The command leaves client settings unchanged. A connected client may retain results or send them to a service. Limit it to the tools it needs and keep private records out of unapproved clients. Review the proposed changes and affected relatives. Corrections and undo require the owner to confirm the exact preview in a local terminal. Previews expire after 15 minutes and become invalid when the connection closes or the revision changes.

See the [workspace walkthrough](https://github.com/qbattersby/heritage/blob/main/mcp/README.md) for file formats, confirmation and recovery.

## Development and testing

### Open a fictional preview

Use a separate development checkout with Python 3.11 or later, Node.js 22.23.1 and pnpm 12.23.0. From its root, prepare the test dependencies and build the browser app. The first build may download packages.

```sh
npm ci --ignore-scripts
npm run preview:build
npm run preview
```

Open `http://127.0.0.1:4183/trees` on that computer. In a second terminal, run `npm run preview:guest` and open `http://127.0.0.1:4184/trees`. The two previews use separate temporary data. Check that the guest can find August Reed and open his birth citation without seeing editing tools. Stop each preview with Ctrl+C.

### Choose a check

After rebuilding the preview, run the check that matches your change. The browser scripts need the matching Playwright browsers. If they are missing, run `./node_modules/.bin/playwright install chromium webkit` from the project root.

| Command | What it checks |
| --- | --- |
| `npm test` | Initial asset sizes, queries, tree reads, regional data and layout |
| `node tests/browser/check-guide.cjs` | Practice exercise, guide search and keyboard navigation |
| `node tests/browser/check-review.cjs` | Tree checks and comparison with fictional conflicts |
| `npm run test:performance` | Entry size, large-tree interactions and repeated navigation |
| `npm --prefix mcp test` | Research tools and workspace recovery after installing the MCP dependencies |

Use a disposable Docker engine for installation and restore tests. Keep family records, credentials and private links out of bug reports. See [contributing](https://github.com/qbattersby/heritage/blob/main/CONTRIBUTING.md) and the [security policy](https://github.com/qbattersby/heritage/blob/main/SECURITY.md).

## Latest release

Open the [latest Heritage release on GitHub](https://github.com/qbattersby/heritage/releases/latest) to read what changed and check for upgrade instructions. Under **Assets**, download the `heritage-*.tar.gz` archive and `SHA256SUMS` from that same release.

- **First installation.** [Prepare your computer](hosting.md#prepare-your-computer), then [verify the download](hosting.md#download-and-verify-heritage) before extracting it.
- **Existing site.** Run `./heritage status` in your installation folder. Note your installed version and keep its archive. [Test a backup restore](hosting.md#back-up-and-test-a-restore) before [upgrading Heritage](hosting.md#upgrade-or-restart).

Publishing a release on GitHub leaves your installation unchanged.
