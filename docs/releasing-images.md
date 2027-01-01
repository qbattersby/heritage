# Releasing container images

Operator runbook for the manual `.github/workflows/release-images.yml` workflow in the canonical `qbattersby/heritage` repository. Do not run this workflow from a fork or reuse a fork's artifacts or attestations.

Dispatch the workflow on the exact protected stable tag ref `vMAJOR.MINOR.PATCH` on `main`. The operator selects the ref; the GitHub ref event supplies the full 40-character commit SHA (`GITHUB_SHA`). The workflow does not accept a separate SHA, select or bump a next version, or accept prereleases or version build metadata.

## Publication status

Use prebuilt images only from a release after verifying the image lock and digest on a trusted workstation. A release with prebuilt images includes `heritage-vX.Y.Z-images.json` and its signed attestation `image-lock.jsonl` on the [releases page](https://github.com/qbattersby/heritage/releases). For `v0.7.1`, verify every SPDX bundle with the exact versioned predicate `https://spdx.dev/Document/v2.3`.

Earlier local rehearsal evidence (Linux ARM64 and emulated AMD64, Trivy 0.77.0 database dated 2026-12-31) recorded the four non-database images without High/Critical findings or secrets on both architectures. For the earlier Debian database image, that rehearsal recorded 79 High and 1 Critical package findings across 27 unique advisories, with no fixed versions listed and libxml2 CVE-2026-6653 as the Critical finding.

Those findings apply to the earlier Debian image. The database recipe now targets Alpine PG18. Every release still requires clean scans and native rehearsals on both architectures, with no waivers, exclusions, ignore files, allowlists or severity suppression.

## Image hardening in the recipes

- **Database (`db`)**: pinned Alpine `postgres:18.7-alpine3.24` for new installations and explicitly migrated databases. Earlier Debian `postgres:18.7-trixie` installations are legacy: ordinary `upgrade` refuses them and they move to a fresh Alpine instance with `./heritage migrate-database` ([hosting](hosting.md#migrate-a-legacy-debian-database)). Do not mix database images or reuse the Debian volume with Alpine.
- **Backup (`backup`)**: stateless pinned `postgres:18.7-alpine3.24` keeps matching 18.7 tools, Python, `py3-psycopg` and `USER 1000:1000`. It removes and asserts no gosu and keeps the `0700` `/backups` directory.
- **API and migration (`api`, `migrate`)**: pinned `node:22-alpine3.24` uses signed apk for `openssl` and `ca-certificates`; only final stages inherit `stripped-node`, which drops npm/npx. Build stages keep npm/pnpm and final stages keep `USER node` without compiler packages.
- **App (`app`)**: root is used only during build to remove pinned nginx and the geoip, image-filter, njs and xslt modules, upgrade packages, install `nginx>=1.30.9` and preserve `/etc/nginx/nginx.conf`. It returns to `USER 101:101`, runs `nginx -t` and keeps the existing UID 101 runtime protections.

## Before dispatch

- Confirm PR checks are green on the exact commit. The release workflow does not replicate the pull-request test matrix.
- Confirm the actual native `amd64` and `arm64` rehearsal has passed after the latest change, with clean rescans. Do not rely on earlier runs, mocks or local substitutes.
- Complete the privacy, licence and release review: no family data, credentials, `.env`, `.local`, backups, caches or unreviewed files in the source archive, images, logs, SBOMs, lock or attestations. `release-files.txt` governs the source archive; automation is not a privacy approval.
- Check GHCR package ownership and permissions before the first staging step. Confirm the acting owner/token can write all five `ghcr.io/qbattersby/heritage-{db,backup,api,migrate,app}` packages and that each package is linked to the canonical repository as required.
- **Only when `release=true`**, the owner must pre-create a unique, **empty** reviewed draft GitHub Release (no existing assets), non-prerelease, with the exact tag `vX.Y.Z` and `target_commitish` set to the exact full commit SHA from the selected ref. Do not use a branch name.
- Confirm the protected `release` environment gates GHCR staging and authenticated smoke checks, and the protected `public-pulls` environment gates anonymous public pull checks after visibility has been changed. The workflow never changes package visibility.
- Optional but recommended: enable GitHub **immutable releases** if required. It is an opt-in repository/organization setting and is not provided automatically by this workflow.

## Dispatch and gates

1. Manually dispatch the workflow on the exact tag ref on `main`.
   - `release=false` runs the build and checks and retains **internal Actions artifacts only**. Do not touch GHCR, package visibility or a draft release. Actions artifacts can be downloaded by repository readers, so this is not a private or confidential channel.
   - `release=true` performs one **fresh rebuild** in its own run. Do not expect artifacts from an earlier `false` or failed run to be promoted, and do not run a second release attempt to overwrite state.
2. The build runs natively for `linux/amd64` and `linux/arm64` in a matrix with filtered job contexts and least-privilege permissions. Build jobs do not receive release-write or visibility authority.
3. Each platform build uses Buildx to produce OCI output with minimal provenance. Trivy **0.77.0** (SHA-pinned) scans are blocking for HIGH/CRITICAL vulnerabilities and detected secrets. Scanner coverage must include the pnpm workspaces `app` (`heritage-app`), `api` (`heritage-api`) and `migrate` (`heritage-migrate`), plus all five final images. Generate the pnpm workspace SPDX SBOM for workspace verification and final SPDX SBOMs for the built images; the final SPDX documents are inputs to the signed bundles, not standalone release assets. Then run the local smoke checks. Never bypass a scanner failure. Stop on any failure.
4. Under protected `release` approval, stage each OCI layout with crane **v0.22.1** as `crane push --index <layout> ghcr.io/qbattersby/heritage-<component>@sha256:<index-digest>`. Push to the exact `repo@digest` target; there is no `--by-digest` flag. Do not create version or `latest` tags yet. A digest upload is immediately visible without authentication when the package is public, including on prior releases, so never assume staging is private; upload only digests that have passed local checks.
5. Under protected `release` approval, run authenticated native smoke checks against the staged digests for both architectures. Stop on failure.
6. **First-time owner gate 1 — manual visibility.** The workflow never changes visibility. On the first release only, and only after explicit owner approval, the owner manually changes the visibility of each of the five packages (`db`, `backup`, `api`, `migrate`, `app`). This is **irreversible**. Complete all five visibility changes before moving to the next gate. Later releases already have public packages and skip this gate.
7. **Owner gate 2 — `public-pulls`.** On the first release this is a separate owner gate available only after all five packages are public; it is also required on every later release. Once approved, the workflow verifies **anonymously** (no token or registry login) that all **ten exact platform child manifests** (five components × two architectures) can be fetched by their exact digests. Do not rely on tags or index-only checks. Stop if any pull fails. Visibility approval is not approval of `public-pulls`.
8. **After the anonymous pulls pass**, GitHub attest v4 produces the **27 attestation bundles**: 1 source provenance (`archive`), 1 image-lock provenance (`image-lock`), 5 index provenance (`<component>-index`), 10 platform-child provenance (`<component>-<amd64|arm64>`) and 10 platform-child SPDX bundles (`<component>-<amd64|arm64>-sbom`). `scripts/release_attest.py` verifies each action bundle and saves it as `out/bundles/<id>.jsonl`, for example `archive.jsonl`, `image-lock.jsonl`, `api-index.jsonl`, `api-amd64.jsonl` and `api-amd64-sbom.jsonl`.
9. Under protected `release` approval, complete the release in this order:
   1. Attach the reviewed release assets to the pre-created draft: source archive `heritage-vX.Y.Z.tar.gz`, source-only `SHA256SUMS`, the image lock `heritage-vX.Y.Z-images.json`, and the 27 signed `<id>.jsonl` attestation bundles. Do not attach standalone SPDX assets; SPDX documents are inside the signed SPDX bundles. Never clobber an existing asset.
   2. Push the bare version tag `X.Y.Z` (no leading `v`) to each of the five image indexes.
   3. Publish the non-prerelease release with its exact tag.
   4. Update only the registry image tag `latest` if `vX.Y.Z` is the newest stable release. Never move `latest` for an older backfill. This runbook does not assign or claim GitHub's release `latest` status.

`SHA256SUMS` covers **only** the source archive. The image lock is separate and is never added to `SHA256SUMS`.

## Verify on a trusted workstation

Download the release assets and matching bundles to a trusted workstation. Verify the exact source archive and its checksum first:

```sh
shasum -a 256 -c SHA256SUMS
```

Use `sha256sum -c SHA256SUMS` on Linux/WSL. Continue only if the source archive reports `OK`.

Run these checks as an **independent offline-roots test** before relying on the release: use a clean workstation, independently obtained trust roots and checked `gh` installation, and only downloaded assets and `--bundle` files rather than release-supplied tooling or roots. Record the result; stop on failure.

```sh
gh attestation verify ./heritage-vX.Y.Z.tar.gz \
  --repo qbattersby/heritage \
  --bundle ./archive.jsonl \
  --predicate-type https://slsa.dev/provenance/v1 \
  --signer-workflow qbattersby/heritage/.github/workflows/release-images.yml \
  --source-ref refs/tags/vX.Y.Z \
  --source-digest FULL_COMMIT_SHA

gh attestation verify ./heritage-vX.Y.Z-images.json \
  --repo qbattersby/heritage \
  --bundle ./image-lock.jsonl \
  --predicate-type https://slsa.dev/provenance/v1 \
  --signer-workflow qbattersby/heritage/.github/workflows/release-images.yml \
  --source-ref refs/tags/vX.Y.Z \
  --source-digest FULL_COMMIT_SHA
```

Verify indexes, platform children and SPDX bundles by exact digest:

```sh
gh attestation verify "oci://ghcr.io/qbattersby/heritage-api@sha256:INDEX_DIGEST" \
  --repo qbattersby/heritage \
  --bundle ./api-index.jsonl \
  --predicate-type https://slsa.dev/provenance/v1 \
  --signer-workflow qbattersby/heritage/.github/workflows/release-images.yml \
  --source-ref refs/tags/vX.Y.Z \
  --source-digest FULL_COMMIT_SHA

gh attestation verify "oci://ghcr.io/qbattersby/heritage-api@sha256:CHILD_DIGEST" \
  --repo qbattersby/heritage \
  --bundle ./api-amd64.jsonl \
  --predicate-type https://slsa.dev/provenance/v1 \
  --signer-workflow qbattersby/heritage/.github/workflows/release-images.yml \
  --source-ref refs/tags/vX.Y.Z \
  --source-digest FULL_COMMIT_SHA

gh attestation verify "oci://ghcr.io/qbattersby/heritage-api@sha256:CHILD_DIGEST" \
  --repo qbattersby/heritage \
  --bundle ./api-amd64-sbom.jsonl \
  --predicate-type https://spdx.dev/Document/v2.3 \
  --signer-workflow qbattersby/heritage/.github/workflows/release-images.yml \
  --source-ref refs/tags/vX.Y.Z \
  --source-digest FULL_COMMIT_SHA
```

Replace `FULL_COMMIT_SHA` with the full 40-character release commit SHA and the digest placeholders with the lock values. Confirm all five indexes, ten children and 27 bundles. For `v0.7.1`, use `v0.7.1` for `vX.Y.Z`, `710d408c2d2ef729f3ddefc6847567e480362957` for `FULL_COMMIT_SHA` and the exact predicate `https://spdx.dev/Document/v2.3` for all ten SPDX bundles. Stop on any unexpected signer, source, ref, digest, predicate or bundle count.

## Image lock and installer use

Treat the lock and its digest as untrusted until verified out of band. **Authenticate and hash the exact lock bytes before parsing or using the JSON**; never copy a `--lock-sha256` value from the lock itself, a chat message or an example. The installer also checks the raw lock digest before JSON parsing.

```sh
# After gh attestation verification of the exact lock bytes:
shasum -a 256 ./heritage-vX.Y.Z-images.json
```

Use `sha256sum ./heritage-vX.Y.Z-images.json` on Linux/WSL. Obtain the lock only from the canonical release and verify its attestation before use. Transfer the exact `heritage-vX.Y.Z-images.json` file and the digest you verified over an authenticated, encrypted channel (for example, SSH/SCP to the target host). Preserve the bytes exactly; do not reformat, re-encode or edit the lock. Recheck the hash on the target host before use.

```sh
./heritage check --images pull --image-lock ./heritage-vX.Y.Z-images.json --lock-sha256 VERIFIED_HEX
./heritage start --images pull --image-lock ./heritage-vX.Y.Z-images.json --lock-sha256 VERIFIED_HEX
```

The lock must name all five `ghcr.io/qbattersby/heritage-<component>` repositories with both platform manifest and config digests, plus the matching tag, commit and source archive. The installer never fetches or authenticates the lock. See [verified prebuilt images](hosting.md#optional-verified-prebuilt-images).

Local image identity depends on the Docker image store. A classic Docker image store uses the **config digest** as the image ID, so verify the locked config digest there. Docker 29's containerd image store uses the **manifest digest plus a single matching descriptor**, so require exactly one matching descriptor and reject missing, multiple or mismatched descriptors. Do not apply the classic image-ID/config equivalence to a containerd-store image. In both stores verify the locked repository digest, platform and labels.

## Limitations and stop conditions

- **Non-atomic, exclusive writer; partial alias recovery.** GitHub Releases, GHCR digests, tags and package visibility are not one transaction. Run one release at a time with one exclusive writer; never dispatch concurrently or edit state manually during a run. If version or `latest` alias updates fail partway, stop and reconcile the partial alias state manually with one exclusive writer before any retry.
- **No clobber recovery.** Existing assets, tags, digests, drafts or visibility changes are not overwritten; the workflow fails closed instead of clobbering. There is no automated rollback or recovery. Reusing a version after failure is allowed only if the rebuilt images and lock have **identical digests** to the already published, staged or attested content; if any digest differs, stop and publish a new patch version.
- **Visibility is irreversible.** The workflow never changes visibility. First-release visibility is an explicit, owner-approved manual action on each of the five packages and cannot be made private again. It is a separate gate before owner approval of `public-pulls`. Digest uploads to any already-public package, including prior releases, are immediately public.
- **Internal artifacts are readable.** Actions artifacts from `release=false` can be downloaded by repository readers; treat them as public to readers and never place secrets or private data in them.
- **Privacy review is prerequisite.** Confirm source, images, logs, SBOMs (including SPDX inside signed bundles), lock, bundles and attestations are approved for disclosure. A passing pipeline does not approve private data, licensing or notices.
- **PR checks are not replicated.** Require green pull-request checks on the exact commit; this workflow's build, scan and smoke checks do not replace them.
- **Scanner limits and no bypass.** Trivy HIGH/CRITICAL and secret gates are point-in-time checks, not proof of safety or completeness. They can miss unfixed, lower-severity, runtime, configuration, licence or novel issues; SPDX and attestations are provenance artifacts, not certifications. Never bypass a finding with filters, exclusions, severity changes, ignore files, allowlists or secret suppression; fix and rescan, then rerun the actual native rehearsal after the change.
- **Tools and runtime unverified.** This runbook does not independently verify action/tool pins (including Trivy 0.77.0, crane v0.22.1, GitHub attest v4 and runner images), downloads or runtime behavior. Confirm current workflow pins and runner availability before relying on them; an unexpected tool or runtime stops the release.
- **Immutable releases are opt-in.** GitHub release immutability is not guaranteed unless enabled separately. Without it, published release assets and tags may remain mutable.
