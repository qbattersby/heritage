# Contributing to Heritage

Bug reports, documentation fixes, and pull requests are welcome. Use the **Issues** tab to report a bug or suggest a feature. For a larger change, open an issue first to discuss the approach.

Issues, pull requests, and their attachments are public. Use fictional examples, including any screenshots, logs, or sample records. Keep real family records, photos, GEDCOM exports, private URLs, and credentials out of GitHub. Follow the [security policy](SECURITY.md) to report a vulnerability privately.

## Open a pull request

1. [Fork the repository](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/working-with-forks/fork-a-repo), clone your fork, and create a branch for your change.
2. Keep the change focused and run the checks below. For a visible change, try it with the [fictional preview](tests/preview/README.md).
3. Push your branch to your fork and open a pull request against Heritage’s default branch. Describe the change, link the issue if there is one, and list the checks you ran. A draft is welcome if you want feedback while you work.
4. Mark the pull request ready for review when you’re done. GitHub will request a review from @qbattersby.

## Run the local checks

From the repository root, use Node.js 22.23.1 and Python 3.11 or later. These checks use the source tree and fictional fixtures.

```sh
./heritage --help
python3 -B -m unittest discover -s tests -p 'test_*.py'
python3 -IB scripts/release.py
npm exec --yes --ignore-scripts --package=pnpm@12.23.0 -- npm run preview:build
npm test
npm exec --yes --ignore-scripts --package=pnpm@12.23.0 -- python3 -IB tests/run-api.py
npm --prefix mcp ci --ignore-scripts --no-audit --no-fund
npm --prefix mcp test
```

The API check compiles a temporary copy and tests authentication races, record access and GEDCOM handling. It uses an in-memory database.

If you add, move, or remove a file, update `release-files.txt` so the source download matches the repository. After staging your changes, run `git ls-files | LC_ALL=C sort | diff -u release-files.txt -` to check it.

## Test an installation

Pull requests also run an installation test on a fresh GitHub-hosted runner. To reproduce it locally, use a **fresh throwaway checkout and a disposable local Docker engine** with the [installer prerequisites](README.md). The test refuses an existing `.local` path. Never run untrusted code on a machine with access to real installations.

```sh
npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/playwright install chromium
python3 -IB tests/run-installation.py --disposable
```

The test creates a fictional owner and viewer, starts a backup in the administrator’s browser, collects it with the CLI and compares its source with the checkout. Each restore verifies accounts, trees, media and revoked access before testing passkeys, administrator actions or editor permissions. Playwright uses a virtual authenticator. The test stops its installations and leaves the files, images and volumes on the disposable machine.

Heritage and contributions to this repository are licensed under the [GNU Affero General Public License v3.0 only](LICENSE).
