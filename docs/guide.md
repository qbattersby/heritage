# Heritage user guide

[Français](guide.fr.md) · [Set up](#set-up-heritage) · [Practice](#which-august-reed) · [Explore](#explore-a-branch) · [Share](#invite-someone)

## Set up Heritage

1. From the Heritage folder on the host, run `./heritage start`. Open the address it prints. The default address uses HTTP on localhost. To give people access from other devices, follow the [installation instructions](../README.md) to configure an HTTPS reverse proxy.
2. On the host, run `./heritage setup-code` and keep the code private. In **Set up Heritage**, enter your email, a password of at least 12 characters and the **Setup code**. Select **Create account** to make the first administrator account.
3. In **Your family trees**, choose **New tree** and open it. Select **Add a person** to start with someone you know, or import into the empty tree.

The Heritage logo returns to the tree list. The person icon or your picture opens **Account**, **Appearance** and **Sign out**. If passkeys are available on your installation, open **Account**, choose **Add a passkey**, enter a name and your current password, then follow the browser prompt. Keep the password for sign-in and passkey management.

![Heritage tree list with two fictional trees and the Try the practice tree button](screenshots/library.jpg)

## Which August Reed?

Find **Try the practice tree** in **Your family trees**. From inside a tree, open the **Tree menu**, then **Tree guide**, to find the same exercise. The four steps use a fictional family and leave your trees untouched. You can also [read the illustrated lesson](lesson.html#en) from a local copy of this repository.

![The practice tree shows two people named August Reed and identifies each by year of birth and partner](screenshots/practice.jpg)

1. Search for `Reed`. Choose August Reed, born in **1930**, whose partner is Émilie Porter.
2. Choose **Profile** to see his birth entry.
3. Under **Birth**, open **Meadow register**. Page 12, line 9 gives **14 March 1930** and Montréal.
4. Choose **Back to tree** to finish. Choose **Choose a tree** to return to the list, or **Find person** if you started in a tree that has people.

## Explore a branch

Use **Find person** to search by name, birth year or both. If people share a name, compare their dates and relatives. Select a result to visit them. Select another card to preview a relative, then choose **Center** to start a branch from them or **Profile** to open their record. The tree name opens the **Tree menu**. In full screen, use the three dots.

![Tree view with cards and connecting lines for the fictional Reed and Willow families](screenshots/tree.jpg)

| View | What you can do |
| --- | --- |
| **Family** | Scroll to see parents, partners, children and siblings. |
| **Tree** | Drag a blank area to follow branches. Use **Fit** for the whole tree. |
| **Pedigree** or **Fan** | Follow ancestors by row or ring. Use **Ancestor list** to see full names. |
| **Places** | Administrators and Editors can explore event locations. Choose **Open event** to see the recorded wording and sources. |

To see how two people are related, select a person, open the **Tree menu**, choose **Show connection** and pick a starting person. Open a family record to check each step.

## Read a profile

Use **Life events** to find dates, places and citations. Under **Sources**, select an event to jump to its citation. A citation marked **Notes** can be opened for more detail. In **Family**, select a relative to open their profile. **Back to tree** returns you to the branch.

![August Reed’s fictional profile showing relatives, life events and citations](screenshots/person.jpg)

Open a picture under **Media** to view it in the gallery. Use **+** or pinch to zoom. Drag to pan, choose **Fit** to see the whole image, and **Close** to return to the profile.

![A fictional profile’s gallery displaying a photograph of a harbour](screenshots/photo.jpg)

## Make a correction

Administrators and Editors can open **Profile** and choose **Edit**. Text fields save automatically. Wait for **Changes saved**. To update an event, select its edit button and choose **Save**.

- **Cite a source.** Under a saved event, choose **Cite a source**. To create a source first, open **Tree menu**, then **Sources** and **Add a source**.
- **Link a relative.** In a parent’s editor, open **Quick relatives** and choose **Child**. Check the **Family group**, choose **Existing person** or **New person**, then review the **Relationship** and choose **Save relationship**.

### Review a hint

Administrators and Editors can open **Hints** for the tree or **Person hints** from a profile. Heritage compares uncited events against lines in the tree’s sources that include the full name, year and locality. Check the person and original record. If the evidence supports the event, choose **Review citation**, enter the page if you know it, then **Add citation**.

### Find a record

Open **Research** from a profile or the tree menu. In **Suggestions**, pick an event and check the date and place against the archive’s coverage. **Directory** searches all the collections. Suggestions are leads. Check the original page and identify the right person before adding a citation. Opening a link takes you to the provider in a new tab without adding the person’s details.

Use **Files** and **Open file** to add [Dan Munz’s JSON directory](https://gist.github.com/danmunz/85b7725536aed8730d5b7f25018d78c2) or reopen a research file for this tree. Download the raw JSON from the directory page. Heritage checks links locally, skips unsupported addresses and keeps the credits. Some archives require an account or payment.

Choose **Add to log** on a collection. Record the reference, page, date range and spellings you checked. **Log** shows entries for this person. **Findings** appears when the file contains research questions. A matching surname alone cannot identify a relative.

**Before reloading or leaving the tree**, choose **Files** then **Download research**. The log lasts only for this visit. The download contains the tree’s research notes, IDs and any imported directory. Keep it private. Opening a file or recording a result leaves the tree and its citations untouched.

## Invite someone

As an administrator, open **Tree menu**, then **Members**. Choose **Viewer** for browsing or **Editor** to let a relative add records and photos, correct events, cite evidence and use Hints and Places. Choose an expiry, then **Create invitation link**. Send it privately. The first account to redeem it gets access to this tree, including contact details, living people, photos and sources.

Under **Pending invitations**, choose **Revoke** to cancel an unused link. After someone joins, choose **Remove access** beside their name to remove them from that tree. Use **People & access** to assign different levels on different trees, suspend an account or promote someone to administrator. Administrators have access to all trees. They manage deletions, GEDCOM files and sharing.

## Move a tree or keep a backup

As an administrator, open a new, empty tree. In **Tree menu**, choose **Import a GEDCOM file** and select a `.ged` file. Review people, relationships, events and citations after import. **Export GEDCOM (.ged)** in the same menu downloads the selected tree. See the [GEDCOM guide](gedcom.md) for file requirements and what transfers.

For all trees, accounts and original media, open **Account**, choose **Create backup** under **Backups**, then confirm with your password. Check the completion time. The newest successful backup replaces the previous quick backup on the server. Run `./heritage collect` privately on the host to keep a separate copy. [Back up and test a restore](hosting.md#back-up-and-test-a-restore).

For more help, open **Tree guide** and search for `photo`, `connection` or `zoom`. Use **Tab** to reach controls and **Escape** to dismiss a panel.

The screenshots use fictional examples. See [photography credits](../NOTICES.md).
