# Review Heritage locally

This preview serves the compiled Heritage app with two fictional trees. Use the build tools, including Python 3.11+, Node 22.23.1 and pnpm 12.23.0. The first build may download packages. No family service, account or backup is needed.

Build the client from the repository root. The build creates a separate copy from the release file list.

```sh
npm run preview:build
```

Start each role in its own terminal.

| Role | Command |
| --- | --- |
| Owner | `npm run preview` |
| Guest | `npm run preview:guest` |

The launchers check the files and hashes recorded by the most recent preview build. Previous builds remain available in `.build`. To review one of them, use `npm run preview -- --dist /absolute/path/to/dist`. Restart the preview to load a different build or updated lesson files.

Open [the owner library](http://127.0.0.1:4183/trees) or [the guest library](http://127.0.0.1:4184/trees). The addresses work on this computer while the corresponding processes run. Pass `-- --port 4193` if the default port is in use.

Choose the **Heritage** logo for **Family trees**. Select the tree name to open the **Tree menu** or use the three dots in full screen. Your picture or the person icon at the top right opens the account menu with **Account**, **Appearance**, **Language** and **Sign out**. The owner can inspect the two fictional accounts under **People & access**. If this tree has a person set as **Me**, choose **My profile** to open their record.

## Read the illustrated lesson

Open the [English lesson](http://127.0.0.1:4183/guide#en) or the [French lesson](http://127.0.0.1:4183/guide#fr). Use **English** or **Français** to switch languages. Guests can [read the same lesson](http://127.0.0.1:4184/guide). From disk, open `docs/lesson.html` with the checkout in place.

## Find the right August Reed

1. In [Meadow Family](http://127.0.0.1:4183/trees/sample), open **Find person** and enter `August Reed`. Look for the man born in **1930**. His son, also named August, was born in 1960.
2. Open **Profile**. The older August married Émilie Porter. Expand **Meadow register** under his Montréal birth entry and look for page 12, line 9.
3. Under **Media**, open **The harbour at dusk**. Zoom in, choose **Fit** and move to **The old barn**. Return to the same profile to open the postcard in a separate tab.
4. Use **Show connection** to trace the recorded links with Arlo Reed. Open **Places** as the owner to explore events on the map. The [Full Ancestry Tree](http://127.0.0.1:4183/trees/ancestry) adds another generation of ancestors.

For a walkthrough, start with [the illustrated family guide](../../docs/guide.md) or [le guide en français](../../docs/guide.fr.md). You can also [ask the research MCP](../../mcp/README.md) about August’s birth. Changes in the owner preview stay separate from the MCP working copy.

## Try a citation in the owner preview

Open [Meadow Family as the owner](http://127.0.0.1:4183/trees/sample). **Hints** (the leaf) checks the **Whole tree**. On narrow screens and in full screen, you’ll also find **Hints** in the **Tree menu**. Guests and the workspace viewer have no Hints controls. The check runs on demand using this tree’s existing sources. It never guesses missing facts or writes automatically.

1. Find `August 1930`, open **Profile** and choose **Person hints**. Open the **Death** hint.
2. Check the same-name warning. The father was born in 1930 and the son in 1960. Compare Kingston and 2006 with the death notice on page 8 of **Meadow archive index**.
3. Choose **Review citation** and enter `Page 8` under **Page or reference**. **Cancel** leaves the event unchanged. **Add citation** links the source to this event only.
4. After **Citation added**, choose **View event**. Look for **Page 8** under **Death**. The citation lasts until the owner preview restarts.

To leave the example available for someone else, use **Save for later** or **Dismiss** instead. **Saved** and **Dismissed** reset when you leave or reload the tree. See the [English walkthrough](../../docs/guide.md#review-a-hint) or the [French walkthrough](../../docs/guide.fr.md#examiner-un-indice).

## Review a map search without leaving Heritage

Use the [owner preview](http://127.0.0.1:4183/trees/sample) and find `August 1930`. Guests and the workspace viewer have no map search controls.

1. Open **Profile**. Select the underlined Toronto location for his 1959 occupation. Check **Recorded place** and choose **Cancel**.
2. Open **Contact** and select the fictional address on rue des Épreuves. The **Recorded address** dialog includes the apartment number. Press **Escape** to return.
3. Choose **View places**, then **List** on a phone. In **Localities**, open Montréal and select its underlined heading. In **Regions**, open Ontario and select Toronto on the 1959 event. Cancel each review.

The review stays local. **Open in Google Maps** sends the displayed text to Google in a new tab, even in the preview. Google offers **Street View** where it has imagery. To test confirmation without contacting Google, run `node tests/browser/check-map-links.cjs`. It intercepts the new tab’s request in Chrome and WebKit.

## Review an agent’s changes in Heritage

The [workspace preview](http://127.0.0.1:4180/trees) shows only the fictional Meadow Family. The browser is a viewer. An agent can save changes through the [read/write MCP](../../mcp/README.md) while the preview is running.

After building the browser app, prepare a **new** practice directory from the repository root. Skip these setup commands if you already have a working copy and the MCP dependencies.

```sh
npm --prefix mcp ci --ignore-scripts
node mcp/workspace.mjs init "$HOME/Heritage Practice" --demo
```

To try an example without connecting a model, run `node mcp/demo-write.mjs "$HOME/Heritage Practice"` once on the fresh copy. Start the viewer with the same absolute directory.

```sh
node tests/preview/server.cjs --workspace "$HOME/Heritage Practice"
```

1. Open [the library](http://127.0.0.1:4180/trees) and check the revision on the Meadow Family card.
2. Open the tree, use **Find person** and select **Profile**. Check **Notes** for biographies, research questions and the pages that support them. Open **Life events** to check each citation.
3. After an agent saves or undoes a change, refresh the page and reopen the profile. Refresh the library to confirm the new revision.

**When a birth year is missing on a card**, search by name and compare the relatives. The viewer leaves conflicting dates off the card. Open **Profile** and look for **Multiple entries**, then compare the events and citations on the timeline.

Use invented details only. The viewer checks the entire original practice tree. It accepts the current example and the earlier version that predates the Meadow archive index. Recovery preserves the saved version. It rejects offline snapshots, including a copy of the demo opened as a snapshot. Stopping the viewer preserves the practice directory and its [backups](../../mcp/README.md#recover-a-backup), which default to a separate folder beside it.

## Photography in the example

The two tree covers are photographs by [Simon Wilkes](https://unsplash.com/photos/py3Uw1QbK6A) and [Dianne Hines](https://unsplash.com/photos/NRByNPrwbT0). [Noha Badawi](https://unsplash.com/photos/cTLtj39gfdg) photographed the desk in the exercise. The gallery uses a [harbour by Simone Muzzi](https://unsplash.com/photos/A_qM8BNczA8) and a [barn by Tandem X Visuals](https://unsplash.com/photos/IaXHYaZWv6c). The dates, locations and stories in the exercise are invented. See [photo credits and terms](../../NOTICES.md#photographs-and-examples).

The nine synthetic portraits are fictional adults created for these local examples. The server serves individual views of `portraits.jpg` for the sample records. The client build excludes these faces and the practice gallery. It shows a saved portrait or initials for a person.

## What stays local

Use invented details only. The owner can try adding a relative, changing names, and adding events and sources. These edits are shared by tabs on **that port** and disappear when its process stops. Guest requests cannot edit the demo or open owner research. The two processes use separate copies of the example families.

The demo leaves account changes, invitations, uploads, contact edits, removals, exports and imports unavailable. The library footer and tree menu have a **Source code** download. **Sign out** ends the fictional session in this browser. Restart the listener or open a fresh browser profile to start another session. Browser preferences can persist on the local origin.

Stop each process with Control-C. Restart after rebuilding the app. Restarting resets only the in-memory owner and guest previews.

## Check both roles

```sh
node tests/preview/check.cjs
```

Pass the compiled directory as the final argument when testing a different build. The check opens temporary loopback ports, reads the example families and their records, verifies access restrictions, tries changes on a throwaway copy, then closes both listeners. Install Playwright with `npm ci --ignore-scripts`, install Chromium and WebKit with `npx playwright install chromium webkit`, then run `npm run test:browser` to exercise the compiled client.

With the MCP dependencies installed, run `node tests/preview/check-workspace.cjs` to check the separate viewer, including saved edits, source references, undo and rejection of other snapshots. It creates and removes its own fictional test directories.
