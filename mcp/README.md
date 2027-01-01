# Heritage research

Add a relative, check the evidence and recover a backup. These **fictional exercises** run without an AI model or family login. Your changes stay in a local working copy, separate from the live family site.

[Instructions for agents](AGENT-GUIDE.md) · [Compare places](#compare-place-names) · [Confirm a correction](#confirm-a-correction-or-undo) · [Recover a backup](#recover-a-backup) · [Read-only walkthrough](#which-august-reed)

## Add Clara Reed

Use Node 22.23.1 or later. Run all commands from the repository root. The first run needs a new directory.

```sh
npm --prefix mcp ci --ignore-scripts
node mcp/workspace.mjs init "$HOME/Heritage Practice" --demo
node mcp/demo-write.mjs "$HOME/Heritage Practice"
node mcp/workspace.mjs status "$HOME/Heritage Practice"
```

The first save makes **six changes**. It adds a register, creates Clara Reed, links her to Ellis Reed and Nell Bell, and cites her birth. It also writes a biography and a research question for the older August Reed. The register names Clara’s parents but leaves the relationship type unclear, so the exercise records `UNKNOWN`.

Expect **revision 1**, 29 people, 11 family groups, 57 events, five sources and two notes. The exercise runs once on a fresh copy. To resume later, use `status` and keep the same directory. Node 22 may print a warning about its built-in SQLite support.

### Check the result in Heritage

If needed, [build the browser app](../tests/preview/README.md#review-heritage-locally) with `npm run preview:build`. Start the viewer in a separate terminal.

```sh
node tests/preview/server.cjs --workspace "$HOME/Heritage Practice"
```

1. Open [Meadow Family](http://127.0.0.1:4180/trees/sample). Choose **Find person**, search for **Clara Reed** and open **Profile**. Her 1934 birth cites *Meadow household register, 1934*, Household 27, line 4.
2. Find **August 1930**. In **Notes**, compare his biography with the open question. A job in Toronto in 1959 does not establish where he lived.
3. Refresh after a save and reopen the profile. The [library](http://127.0.0.1:4180/trees) shows the current revision.

The viewer accepts only the fictional example and cannot save changes. The owner and guest previews on ports 4183 and 4184 use separate temporary records.

## Connect an agent

Print the editor configuration without changing your client settings.

```sh
node mcp/config.mjs --workspace "$HOME/Heritage Practice"
```

Merge **heritage-editor** into your client’s `mcpServers` list or use the printed command and arguments for a local stdio server. Select the editor, give the agent the [research guide](AGENT-GUIDE.md) and try this request.

> Check the tree name, origin and revision. Find Clara Reed and verify her parents and birth citation. Preview a research note asking whether the register gives a more precise birth date. Show me the changes and stop before saving.

Look for **Meadow Family**, mode `working-copy`, origin `fictional-demo` and the revision shown by `status`. Authorized additions can be saved through MCP. Each save creates a revision and a verified backup. The server exposes no delete, merge, arbitrary file or owner confirmation tool.

**Limit the agent to MCP access.** A program with shell or file access under your operating system account could bypass local safeguards. A client may keep results or pass them to a model. Use invented details here and keep private family data out of cloud AI services.

## Confirm a correction or undo

Owner confirmation is required for corrections, member replacements, pedigree changes, conflicting birth or death dates and undo. Adding a partner to an existing group with children or shared events also needs review. The new partner could appear as a parent or inherit an existing marriage.

For undo, check the latest entry in `change_history` and ask for `preview_undo` at that revision.

Ask for the exact changes and `previewId`. Keep the agent’s MCP connection open. **Only the owner** runs this command in an interactive terminal, replacing `PREVIEW_ID` with the full ID.

```sh
node mcp/workspace.mjs confirm "$HOME/Heritage Practice" PREVIEW_ID
```

1. Check each change, including affected relatives and shared events. Type the displayed phrase only if you approve. Any other answer cancels confirmation.
2. Ask the agent to call `apply_changes` with that same ID and verify the saved records. Confirmation alone changes no records. Undo adds a new revision and keeps the history.

Previews expire after 15 minutes. If the connection closes, another preview replaces this one or the revision changes, inspect the current state and request a fresh preview. Never ask an agent to confirm for you.

## Recover a backup

Heritage creates a full compressed `.heritage` file using the `heritage-backup/v1` format at initialization and verifies a new one before each save. Saving stops if the latest backup is missing or damaged or the destination is unwritable. Heritage keeps every revision. The `status` command and `tree_summary` both return `backupVerified: true` when the backup matches the current revision byte for byte. This check covers that file only.

Backups created before this format used `.heirloom` files with the `heirloom-backup/v1` format. Existing working copies keep their history and continue to verify those files; new saves use `.heritage` files alongside them. `restore` accepts either format into a new directory, including a legacy file such as `revision-00000001.heirloom`. Do not rename or replace files in an existing backup series.

**After an interruption**, compare `status` with the backup filenames. A newer file can exist even if its save never finished. Restore it to a separate directory for review. Never overwrite the working copy or remove a conflicting file.

**Try a restore without touching the original.** After the Clara exercise, choose a new recovery directory.

```sh
node mcp/workspace.mjs restore "$HOME/Heritage Practice.backups/revision-00000001.heritage" "$HOME/Heritage Recovered"
node mcp/workspace.mjs status "$HOME/Heritage Recovered"
node tests/preview/server.cjs --workspace "$HOME/Heritage Recovered" --port 4182
```

Check for 29 people and two notes. Open [the recovered tree](http://127.0.0.1:4182/trees/sample) and verify Clara’s citation and August’s notes. Recovery starts a new history from the saved data. For a recognized practice tree it preserves the original example as revision 0 and the saved changes as revision 1. A working copy created before the Hints exercise retains its original sources, including when restoring a legacy `.heirloom` backup. The original copy and backups stay intact.

**Plan for disk loss.** The default backup folder sits beside the workspace on the same disk. These files have owner-only permissions and a checksum. Heritage adds no encryption or off-site transfer. To use a separate encrypted disk, choose its location when creating a new copy. Both directories must be new, with existing parents. The disk must support private permissions and hard links.

```sh
node mcp/workspace.mjs init "$HOME/Heritage Second Practice" --demo --backups "/Volumes/Archive/Heritage Practice Backups"
```

For a hosted Heritage site, see [Back up and test a restore](../docs/hosting.md#back-up-and-test-a-restore).

## Which August Reed?

Run `npm --prefix mcp run demo` for a read-only [MCP client and server](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md) walkthrough. The original example stays at **28 people**. To use it in a client, run `node mcp/config.mjs` without arguments. Select **heritage-demo** and check for `fictional-demo` mode.

| Try asking | What to check |
| --- | --- |
| Which August Reed was Émilie Porter’s partner? | The 14 March 1930 birth cites *Meadow register*, Page 12, line 9. The 1960 record lists Diana Willow. |
| Show Arlo Reed’s recorded connection to the older August. | The path goes through the younger August. Each step identifies the family group. |
| Which events in Montréal cite the Meadow register? | The 1930 birth and the 1956 marriage both cite the register. The marriage also cites *Reed family album*, Leaf 1. |
| Where did the older August live in 1967? | The Kingston residence cites *Letters from the lake*, Postcard 4. |
| Which births still need a source for Arlo and two generations of ancestors? | The younger August, Diana Willow, Frank Willow and Elle Quarry have uncited births. A missing citation does not disprove an event. |

The [agent guide](AGENT-GUIDE.md) covers all nine research tools and the additional working-copy tools. Lists return five rows by default and ten at most. The year filter matches years written in a date, including the endpoints of a range.

**Why can siblings have no connection path?** Heritage can group children without recording a parent. In that case `get_family` lists siblings with empty `sharedParentIds`. Only parent, child and partner links count in `trace_connection`.

## Compare place names

Try this with **heritage-demo**. No step changes a record.

1. Ask for `tree_summary` and check **Meadow Family**. Call `list_places` with `{"query":"Montreal"}`. The recorded wording **Montréal, Québec, Canada** appears on eight events. Search checks the original wording and the display label, ignoring accents and case.
2. Copy that row’s `placeId` into `list_places` without the query. This shows all the spellings grouped under that place. A county name might appear in just one spelling. Check the province and country before choosing between namesakes.
3. Give `find_events` that same `placeId` and `sourceTitle` of **Meadow register**. Check both results with `get_event`. The birth cites page 12, line 9. The marriage cites page 207, line 14. To search only the original text, use `place` in `find_events`. Supplying both filters narrows the results to the matching wording within the group.

**Count the whole tree.** Call `list_places` without filters. Follow `nextOffset` until it is null. Each row counts one distinct original wording in `place`. Sum `eventCount` across those rows and add `totals.eventsWithoutPlace` once to recover `totals.events`. Shared events count once. Compare the number of rows to `totals.recordedLabels` and the number of distinct IDs to `totals.placeGroups`. The same `groupEventCount` and `groupLabelCount` repeat on every row for a place. Group and tree counts stay unchanged when filtering.

Each row explains the match in `basis`. Use `kind` to review a `locality`, a broader `area`, an `address` or an `unresolved` entry. A street can share a town’s ID without establishing the building’s position. A `named-area` identifies an area without a reliable point. An `ambiguous` name needs more context. A `conflicting-context` result means no single catalogue entry fits the supplied qualifiers. Both are prompts to inspect the original evidence. The [bundled geographic data](places/README.md) works offline. The index uses event places from the current snapshot or working revision. Contact fields stay outside it. An approved client can see every included event address, so review the file before sharing it.

## Check a file offline

Run `node mcp/validate.mjs --demo` to check the practice file without a client. Expect 28 people, 11 family groups, 56 events, five sources and eight citations.

Using any other tree requires separate approval for both the data and the host. Treat the entire file, working history and any new notes as visible to the approved client. Use `node mcp/validate.mjs --snapshot "/absolute/path/to/reviewed.json"` to check a reviewed file outside Git. The validator reports counts or a structural error without filenames or record values. For example, `events[3].citations[0].sourceId` means the first citation on the fourth event. Validation cannot detect sensitive text.

<details>
<summary>Prepare an approved offline snapshot</summary>

Start from [the fictional example](meadow-family.json). Assign fresh IDs and review names, dates, places and citations. Include only approved people and evidence.

Run `npm --prefix mcp run --silent schema` for the machine-readable JSON Schema. The file must be regular UTF-8 JSON, no larger than 32 MiB. Use the exact format `heritage-research/v1` and one `tree` object with `id`, `name` and ISO date `asOf`. Existing files using the legacy `heirloom-research/v1` format are still accepted. Include all four arrays, even when some are empty.

| Array | Fields |
| --- | --- |
| `persons` | Unique `id`. Optional `firstName`, `lastName`, `birthName`, `nickname`. |
| `unions` | Unique `id`, `partnerIds` and `children`. Each child has `personId` and `pedigree` of `BIRTH`, `ADOPTED`, `FOSTER` or `UNKNOWN`. Preserve separate groups. |
| `events` | Unique `id`, `type`, exactly one of `personId` or `unionId`, and `citations`. Keep the original `dateValue` and `place` when available. Each citation has `sourceId` and may include `page` and `quality` from 0 to 3. |
| `sources` | Unique `id` and `title`. |

Marriage, marriage banns, engagement, divorce and annulment belong to a family group. Birth, death and other personal events belong to a person. Either can have an `OTHER` event. The snapshot omits free-form descriptions.

Omit unknown optional fields. Every reference must resolve within the snapshot. The server rejects duplicate IDs, repeated members within a group, unknown fields and unrecognized file formats. Keep notes, contact details, media, DNA, session data and authentication material out of the file. Never supply a database dump, a GEDCOM export or a raw API response.

For an approved offline client only, replace `--demo` in its argument list with two arguments, `--snapshot` and an absolute path ending in `.json`. Restart the server and verify the tree name, date and **offline-snapshot** mode. Start a fresh process to use a revised file.

If a working copy is separately authorized, use `node mcp/workspace.mjs init "/absolute/path/to/new-copy" --snapshot "/absolute/path/to/reviewed.json"` and print its editor configuration. Check for origin `offline-snapshot`. The original file remains unchanged. The fictional browser viewer rejects these copies.

</details>

## Verify the package

Run `npm --prefix mcp test` for the read-only and editing tests, including both MCP protocols, owner confirmation, stale previews, backups and recovery. The large-tree test uses 13,419 fictional people and 29,388 events.

The MCP package can run independently. In a full checkout, `python3 scripts/sync-places.py --check` verifies that the browser and agent have byte-identical public place data, rules and credits. In the full checkout the tests also compare the bundled JSON with the permitted fields of [the fictional browser tree](../tests/preview/meadow.cjs). After reviewing a fixture change, run `npm --prefix mcp run refresh-demo` and inspect the resulting JSON changes.
