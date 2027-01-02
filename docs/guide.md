# Heritage user guide

[Français](guide.fr.md) · [Practice](#which-august-reed) · [Explore](#explore-a-branch) · [Print](#copy-or-print-a-record) · [Edit](#make-a-correction) · [Research](#find-a-record) · [Review](#review-the-tree) · [Share](#invite-someone) · [Back up](#move-a-tree-or-keep-a-backup)

If you received an invitation, open your link, sign in or create an account and choose **Join the tree**. If you’re hosting a new site, [set it up first](hosting.md).

| Your access | What you can do |
| --- | --- |
| **Viewer** | Explore an assigned tree, read sources, open originals, read printed text, copy and print records. |
| **Editor** | Also add and update records, attach files, share research, review the tree and undo eligible corrections. |
| **Administrator** | Work across all trees, manage accounts and invitations, create trees, delete records, transfer GEDCOM files and request backups. |

Your role can differ between trees. Everyone with access to a tree can see living people, contact details, notes, sources and photos. Keep records that need a smaller audience in a separate tree. Check the [privacy guidance](../SECURITY.md) before inviting anyone.

## Set up Heritage

1. From the Heritage folder on the host, run `./heritage check`, then `./heritage start`. Open the address it prints. The default address uses HTTP on localhost. To give people access from other devices, follow the [installation instructions](hosting.md#share-over-https) to configure an HTTPS reverse proxy.
2. On the host, run `./heritage setup-code` and keep the code private. In **Set up Heritage**, enter your email, a password of at least 12 characters and the **Setup code**. Select **Create account** to make the first administrator account.
3. In **Your family trees**, choose **New tree** and open it. Select **Add a person** to start with someone you know, or import into the empty tree.

The Heritage logo returns to the tree list. The person icon or your picture opens **Account**, **Appearance**, **Language** and **Sign out**. Choose **English** or **Français** under **Language**. If passkeys are available on your installation, open **Account**, choose **Add a passkey**, enter a name and your current password, then follow the browser prompt. Keep the password for sign-in and passkey management.

![Heritage tree list with two fictional trees and the Try the practice tree button](screenshots/library.jpg)

## Which August Reed?

Find **Try the practice tree** in **Your family trees**. From inside a tree, open the **Tree menu**, then **Tree guide**, to find the same exercise. The four steps use a fictional family and leave your trees untouched. You can also [read the illustrated lesson](lesson.html#en) from a local copy of this repository.

![The practice tree shows two people named August Reed and identifies each by year of birth and partner](screenshots/practice.jpg)

1. Search for `Reed`. Choose August Reed, born in **1930**, whose partner is Émilie Porter.
2. Choose **Profile** to see his birth entry.
3. Under **Birth**, open **Meadow register**. Page 12, line 9 gives **14 March 1930** and Montréal.
4. Choose **Back to tree** to finish. Choose **Choose a tree** to return to the list, or **Find person** if you started in a tree that has people.

## Explore a branch

Use **Find person** to search by name, birth year or both. If people share a name, compare their dates and relatives. Select a result to visit them. Reopen the search with an empty field to see **Recent people** when available. Select another card to preview a relative, then choose **Center** to start a branch from them or **Profile** to open their record. The tree name opens the **Tree menu**. In full screen, use the three dots.

![Tree view with cards and connecting lines for the fictional Reed and Willow families](screenshots/tree.jpg)

| View | What you can do |
| --- | --- |
| **Family** | Scroll to see parents, partners, children and siblings. |
| **Tree** | Drag a blank area to follow branches. Use **Fit** for the whole tree. |
| **Pedigree** or **Fan** | Follow ancestors by row or ring. Use **Ancestor list** to see full names. |
| **Places** | Administrators and Editors can explore event locations. Choose **Open event** to see the recorded wording and sources. |

### Trace a connection

Select a person and choose **Tree menu** then **Show connection**. Choose the other person. Follow the path and open each family record. The path can include partners and adoptive links. A missing link can prevent Heritage from finding a path.

Heritage shows both directions when the wording differs. Choose **Change** under either portrait to search without losing the other person. **Cancel** keeps the pair.

### Narrow a search

Editors and administrators can open **Find person** then **Other names, places & filters**. Try a birth name or nickname, a personal event place, or a filter such as **Uncited life event**. A name and birth year search looks at the person’s displayed birth year. Check the profile for other birth records.

### Check a place

In **Places**, use **Localities** for towns, **Regions** for a wider area and **Unplaced** for unresolved entries. Pins are approximate. To limit this view to historical profiles, open **Filters**, clear **Include people who may be living** and choose **Apply filters**. This changes only the display. Administrators can review a place or contact address before choosing **Open in Google Maps**, which sends the displayed text to Google.

### Return to a record or a date

Editors and administrators can use these tools in the **Tree menu** after selecting someone.

- **Bookmarks & dates**. In **Bookmarks**, pick a profile, family or event and choose **Add bookmark**. Only you see your bookmarks. **Recent changes** shows up to 50 recently modified profiles, including personal event edits. **Calendar** lists birthdays and weddings with full dates. Choose a month to narrow the list.
- **Timeline**. Search by name, place or event. Choose the whole tree, ancestors or descendants, a year range and whether events have citations. Open an event to check its wording and use the return control to resume. **CSV** downloads all matching rows. A shared family event counts once.

## Read a profile

Use **Life events** to find dates, places and citations. Under **Sources**, select an event to jump to its citation. A citation marked **Notes** can be opened for more detail. In **Family**, select a relative to open their profile. **Back to tree** returns you to the branch.

![August Reed’s fictional profile showing relatives, life events and citations](screenshots/person.jpg)

Open a picture under **Media** to view it in the gallery. Use **+** or pinch to zoom. Drag to pan, choose **Fit** to see the whole image, and **Close** to return to the profile.

![A fictional profile’s gallery displaying a photograph of a harbour](screenshots/photo.jpg)

### Follow a citation

Choose **Copy citation** beside a reference to copy its available publication details, page and reliability rating. To work in the opposite direction, choose **Tree menu**, then **Sources**. Select a source’s citation count and open a listed event. Check the actual page before relying on it. A citation count tells you how often the source is used.

### Read printed text from an image

1. In the gallery, choose **Read text (OCR)**. Select **English** or **French** for the document, then **Read image**. The browser processes the image on your device. Use an image of a printed page. Handwriting and PDFs are unsupported.
2. Compare the transcription with the image, especially names and dates. Correct it, then **Copy** or **Download .txt** before closing. **Open original** opens the source file.
3. Editors and administrators can choose **Save and share** to keep one transcription per image for the tree’s editors and administrators. The sharing limit is 20,000 characters. If someone else saved first, keep a local copy and compare their version before trying again. Saving text creates no facts or citations.

### Copy or print a record

In **Profile**, choose **More** to open **Copy and print**. Use **Copy person details** for a text summary or **Print individual profile** for a cited sheet. For someone linked to a family, choose **Print family group sheet**. If several groups appear, select the right **Family**. Check partners, children, shared events and numbered references in the preview, then choose **Print**. Your browser may offer PDF as a destination.

These sheets omit contact fields and notes. Names, dates, places and citations can still identify people. Check the entire output before sharing it, even when you have read-only access.

## Make a correction

Administrators and Editors can open **Profile** and choose **Edit**. Text fields save automatically. Wait for **Changes saved**. To update an event, select its edit button and choose **Save**.

- **Add a person or photo.** Search first. **Tree menu** then **Add a person** starts an unlinked profile. In the profile editor, select the picture at the top to replace a portrait, or **Media** then **Upload a file** to attach a document.
- **Record an event.** Under **Life events**, choose **Add an event**. Enter the type, date and place you know, keep uncertain wording and choose **Save**. Use the family record for a shared event such as a marriage.
- **Cite a source.** In **Tree menu**, choose **Sources** then **Add a source**. Save the title and available publication and repository details. Under the saved event, choose **Cite a source** and select the source. Enter **Page or locator** and choose **Source reliability** if known. Choose **Add citation** to save the link.
- **Link a relative.** In a parent’s editor, open **Quick relatives** and choose **Child**. Check the **Family group**, choose **Existing person** or **New person**, then review the **Relationship** and choose **Save relationship**. Check the other children before changing a family. To link an existing parent, edit the child and use **Parents** then **Add an existing person…** when a slot is available.

### Check or undo a correction

In **Profile**, choose **Revisions**. Check the editor, time and **Before** and **After** values. For the latest eligible correction to the profile or a personal event, choose **Undo correction**, then **Restore previous values**. This creates a new revision. If the record changed, refresh the history and review it again.

Other editors can see earlier values. Coordinate edits, since an ordinary profile save can overwrite a colleague’s work. History covers field corrections recorded since the feature was installed. It cannot restore deleted records or undo changes to family events, links, citations, files or imports.

### Review a hint

Administrators and Editors can open **Hints** for the tree or **Person hints** from a profile. Heritage compares uncited events against lines in the tree’s sources that include the full name, year and locality. Check the person and original record. If the evidence supports the event, choose **Review citation**, enter the page if you know it, then **Add citation**. **Save for later** and **Dismiss** last only for this visit to the tree.

### Find a record

Editors and administrators can open **Research** from a profile or the **Tree menu**. In **Suggestions**, pick an event and check the date and place against the archive’s coverage. **Directory** searches the collections. Links open the provider in a new tab without adding the person’s details. Some archives require an account or payment. Check the original page before citing it.

### Bring archive research into an existing tree

Give your agent the [Heritage setup guide](../mcp/SETUP.md). It can prepare the connection and check access without sending a family record. You choose the tree, keep the connection secret private and approve each change on the server.

For example, if a register lists two sisters on one page, ask the agent to preview just one. Keep a separate identifier for each sister and reuse the same source identifier for the register. Check the name, date, place and page before approving. Repeating the same entry returns `unchanged`. A correction needs a new review. [See a worked example](../mcp/README.md#research-and-review).

### Keep a private log

On a collection, open the **Private log** menu and choose a status such as **Checked**. In **Private note**, record the page, dates, spellings and gaps you checked. In the **Private log** tab, search **This person** or **Whole tree**. These notes stay in this tab. The separate **Search log** shares entries with the tree’s editors and administrators.

**Before reloading or leaving the tree**, choose **Files** then **Download research**. Keep the JSON file private. It contains notes, record IDs and any imported directory. Your server backup cannot recover notes left in a tab.

Use **Files** then **Open file** to reopen the research file for this tree or load the raw [JSON directory by Dan Munz](https://gist.github.com/danmunz/85b7725536aed8730d5b7f25018d78c2). The file limit is 8 MiB. Save your current notes before replacing them. **Findings** appears if the file contains research questions. A matching surname alone cannot identify a relative.

### Share a research task

1. From the relevant profile, choose **Research**, **Tasks**, then **New task**. You can also start with **Shared task** on a suggested resource. Review the proposed details. Your private note stays out of the draft.
2. Ask a specific question, link an event if useful and add the collection and page or link. Set a priority and optional due date. You can take the task, leave it unassigned or keep the current assignee.
3. Choose **Save task**. Current and future editors and administrators of this tree can read and change it. If a colleague has changed the task, copy your notes, cancel and review their version.
4. Keep progress and outcome separate. For example, you can finish searching the fictional Meadow index for “Reed” and “Reid” from 1929 through 1931. Set **Done** and **No record found**. In **Shared notes**, identify the missing month and the register to check next. A missing entry alone cannot rule out the birth.
5. Search tasks and shared notes, filter by **Assigned to me**, **Overdue**, priority or outcome, then open a linked record to verify a lead. **Export CSV** includes matching tasks and shared notes. Keep that file private.

### Review the tree

In **Tree menu**, open **Review tree**. Editors and administrators can filter 17 checks for missing citations, dates or places, unusual ages, inconsistent dates, repeated records or links, namesakes and disconnected branches. Citation coverage counts distinct events with at least one citation. A finding prompts a review and leaves the tree unchanged.

Suppose two fictional people named Rose Martin were born in 1912. Select **Same name and birth year**. Compare parents, partners, children, places and citation coverage. Open each profile to check the original records. Heritage does not merge them.

- Choose **Compare** to open the two records side by side. If three or more records match, choose a different record on either side. Return from a profile to the comparison. **Back to findings** restores your filter and position.
- Use **Multiple birth records** to find more than one birth event on a single profile. If the dates disagree, preserve the source wording and create a shared task with **Conflicting evidence**. Record the competing references and what could resolve them.
- **Download results** saves the filtered findings as text. The file includes names and record IDs.

## Invite someone

As an administrator, open **Tree menu**, then **Members**. Choose **Viewer** for browsing or **Editor** to let a relative add records and photos, correct events, cite evidence and use Hints and Places. Choose an expiry of 1 to 90 days, then **Create invitation link**. Send it privately. The first account to redeem it gets access to this tree, including contact details, living people, photos and sources. Viewers can also find accepted claims in tree search and read excerpts from the evidence, conflicts and reasoning. Heritage does not verify the email address. Check who joined. The expiry applies to the link.

Under **Pending invitations**, choose **Revoke** to cancel an unused link. After someone joins, choose **Remove access** beside their name to remove them from that tree. Open the account menu and choose **People & access** to assign different levels on different trees, suspend an account or promote someone to administrator. Administrators have access to all trees. They manage deletions, GEDCOM files and sharing.

## Move a tree or keep a backup

As an administrator, open a new, empty tree. In **Tree menu**, choose **Import a GEDCOM file** and select a UTF-8 GEDCOM 5.5.1 `.ged` file up to 25 MiB. Keep the original. Import cannot merge trees. Review people, relationships, events and citations after import. **Export GEDCOM (.ged)** in the same menu downloads a subset of that tree, including sensitive names and notes. It omits media files, accounts and permissions. See the [GEDCOM guide](gedcom.md) for file requirements and what transfers.

For all trees, accounts and original media, open **Account**, choose **Create backup** under **Backups**, then confirm with your password. Check the completion time. The newest successful backup replaces the previous quick backup on the server. Run `./heritage collect` privately on the host to keep a separate copy. Encrypt it before storing it off the host. [Test a restore](hosting.md#back-up-and-test-a-restore) under a separate instance name. Check a family link, citation, photo and account permissions before reconnecting a restored site. See [upgrades](hosting.md#upgrade-or-restart) and [account recovery](hosting.md#recover-an-account).

## Find help

Choose **Tree menu** then **Tree guide**. Search for `photo`, `connection` or `zoom` in English, or `photo`, `parenté` or `zoom` in French. Use **Tab** to reach controls and **Escape** to dismiss a panel. On a chart, use **+** and **−** to zoom and **0** to fit. In **Pedigree** and **Fan**, move with the arrow keys and select with **Enter**.

To try corrections offline, the optional [local research workspace](reference.md#local-research-with-mcp) uses a separate working copy. Changes there leave your hosted tree untouched.

The screenshots use fictional examples. See [photography credits](../NOTICES.md).
