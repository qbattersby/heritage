# Moving a tree with GEDCOM

[Français](gedcom.fr.md) · [Ancestry](#ancestry) · [MyHeritage](#myheritage) · [Import a copy](#import-a-copy) · [Export a tree](#export-a-tree) · [Field coverage](#what-transfers) · [Other downloads](#choose-the-right-file)

GEDCOM is a text file for moving **one tree** between genealogy programs. Heritage reads and writes a subset of [FamilySearch GEDCOM 5.5.1](https://gedcom.io/specifications/ged551.pdf). Only a Heritage administrator can import or export a tree. The copy is independent. Changes on either site stay there.

**Keep the original file, its media and a [complete site backup](hosting.md#back-up-and-test-a-restore).** An import can succeed while omitting unsupported fields. There is no field-by-field loss report. Check [what transfers](#what-transfers) before you move a tree.

## Get your GEDCOM file

Download your tree from the service that holds it. You never need to give Heritage your password for that service. Keep the download private, even if the online tree hides living people. Record the date of the export, the number of people and a few details you can check afterward.

### Ancestry

1. Sign in as the tree owner. Choose your tree under **Trees**.
2. In the left toolbar, choose **More** (three dots), then **Tree Settings**.
3. Under **Manage your tree**, choose **Export tree** and confirm with **Export**. If the download is already available, go straight to the next step.
4. Choose **Download Your GEDCOM File**. Extract the ZIP archive and locate the `.ged` file.

Ancestry can include references to hosted media. Save the original photos and documents separately. Heritage does not retrieve them from Ancestry. [Ancestry’s export instructions](https://redir.ancestry.help/hc/en-gb/articles/53933352542867-Uploading-and-Downloading-Trees)

### MyHeritage

1. Sign in to the family site. Open **Family tree** and select **Manage Trees**.
2. Find the right tree and choose **Export to GEDCOM** beside its name.
3. Review the photo option and choose **Begin the export**. Save the resulting GEDCOM file.

The photo option includes links. Keep separate copies of the images you want to preserve. [MyHeritage’s export instructions](https://www.myheritage.com/help/en/articles/12851866-how-do-i-download-export-a-gedcom-file-of-my-family-tree-from-my-family-site)

If you use the desktop **Family Tree Builder** instead, open your project, choose **File** then **Export GEDCOM** and select a destination. The wizard can save photos in a separate folder and limit the export to selected people. [Family Tree Builder instructions](https://www.myheritage.com/help/en/articles/12851975-how-do-i-export-a-gedcom-file-from-the-family-tree-builder)

### Other genealogy software

Use the program’s GEDCOM export. Choose **5.5.1** and **UTF-8** when offered. A provider’s project backup, raw DNA download, spreadsheet or PDF cannot be imported as a tree. Renaming a file or editing its version number does not convert it.

To check a download, open a copy in a local text editor. Look for `2 VERS 5.5.1` under `1 GEDC` and `1 CHAR UTF-8` near the top. These declarations help identify the format. They cannot guarantee that every field will transfer. If the version or encoding differs, ask the original program to export a compatible copy.

## Import a copy

1. Check the size of the extracted `.ged` or `.gedcom` text file. The import limit is **25 MiB**. If it is larger, use the original program’s branch export where available. Cutting the text file into pieces can break family links and citations.
2. In **Your family trees**, choose **New tree**. Open it and leave it empty. Even a single source, family, person or media item prevents import.
3. Select the tree name to open **Tree menu**, then **Import a GEDCOM file**. Choose the file. In **Confirm GEDCOM import**, check the filename and destination tree before selecting **Import**.
4. Record the counts of people, families, sources and citations in the completion message. Compare them with the original. Check the details below before inviting anyone or continuing your research.

An import creates records in a single database transaction. It cannot merge trees, update an existing record or overwrite a populated tree. Only one of two simultaneous imports into an empty tree can succeed. A failed database write rolls back the import. If you lose the connection, reopen the tree to check whether it was saved before you retry.

### Check the imported tree

1. Search for a person with a distinctive name. Check accents, alternate names, dates and a note against the original. Open the parents and children to check the links, including adoptive or foster relationships.
2. Open a birth and a shared family event such as a marriage. Follow each citation to its source and compare the page or line. Several references to the same register may refer to different pages.
3. In **Tree menu**, choose **Review tree**. Inspect missing citations and repeated links. If something is missing, look for it in the original export before changing the new tree.
4. Attach saved originals to the right people under **Profile**, **Edit**, **Media**, then **Upload a file**. Review notes, contact details and records of living people before [inviting a reader](guide.md#invite-someone). The original site’s privacy settings do not transfer.
5. Once satisfied, [make a backup](hosting.md#back-up-and-test-a-restore). If you need to test another export, create a separate empty tree. Keep the first copy until you know which records to retain.

## Export a tree

Open **Tree menu** and choose **Export GEDCOM (.ged)**. The download includes the supported records in the entire tree, even when you are looking at a single branch. The filename comes from the tree name.

**Review the file before sharing.** Heritage does not automatically hide living people. The file can include names, dates, locations, religion, notes and citation details. A display filter in **Places** has no effect on this file. To share just one family, consider a [printed sheet](#choose-the-right-file) after checking its contents.

### Check a round trip

Import the download into a second empty tree or a test project in the receiving program. Check a person and a family event, then follow each citation to its source. Inspect a multi-line note, an accent, an approximate date and a non-birth relationship if present. Compare the facts and links even if the counts match.

For example, the [fictional exchange fixture](../tests/gedcom.test.cjs) contains three people, one family, two sources and four citations. August Reed’s birth in Montréal on 14 March 1930 has two citations to the same register, one on page 12, line 9 and another on page 15. Both should remain. Check his adopted relationship and the family’s approximate marriage date, `ABT 1928`. The marriage has one citation with reliability 3 and another with no score.

## What transfers

| Record | On import | On export |
| --- | --- | --- |
| Identifiers | People, families and sources receive new internal IDs. GEDCOM references connect records within the file. | Valid, unique imported references are reused. Others receive new file references. |
| Names | The first `NAME` supplies given names and surname, preferring `GIVN` and `SURN`. Prefix, suffix and nickname are read. A later `NAME` marked `TYPE birth` supplies a surname between slashes. | The main name includes its components. A distinct birth surname gets a second name. Additional aliases do not round-trip. |
| Sex and religion | `M`, `F`, `U` and the extension `X` are supported. Missing or blank sex becomes **Unknown**. Heritage recognizes `Catholic`, `Jewish` and `Muslim` in `RELI` regardless of case. Other values become neutral. | Unknown sex becomes `U`. Non-binary becomes `X`. Neutral religion is omitted. |
| Families | `HUSB` and `WIFE` identify up to two partners. `CHIL` links children. A marriage event sets the family type to marriage, otherwise the type is unknown. | Partners fill the two GEDCOM slots, including for same-sex couples. Person records link back with `FAMS` and `FAMC`. Civil union and partnership type labels are lost. |
| Parentage | A child’s `FAMC` can include `PEDI` with birth, adopted, foster or unknown. Missing pedigree defaults to birth. | Non-birth values are written explicitly. Check how the receiving program interprets the links. |
| Events | Recorded date text, place, description, notes and event citations travel together. An approximate sort date can be derived from the text. | The recorded date text is written. Descriptions use `TYPE`, or the value of `OCCU` and `EDUC`. See [event types](#event-types). |
| Sources | Title, author, publication, repository name and notes are read. A missing title becomes “Untitled source”. An inline source description creates a new source. | Each source gets a record. Identical repository names share a repository record containing the name only. |
| Event citations | A source reference can carry one page or locator (`PAGE`) and one reliability score (`QUAY`) from 0 to 3. Identical references to the same source and page on one event are combined. | Each citation links to its source. Zero is preserved. A missing score stays absent. |
| Notes | Person, family, event and source notes are combined as text on their records. Shared notes become separate copies. | Long lines and line breaks use `CONC` and `CONT`. The original shared-note links are lost. |

### Event types

- **Personal events** have dedicated tags for birth, baptism, death, burial, cremation, occupation, residence, education, emigration, immigration and naturalization.
- **Family events** have dedicated tags for marriage, banns, engagement, divorce and annulment.
- **Other** includes generic `EVEN` records. Personal tags `CHR`, `ADOP`, `BARM`, `BASM`, `BLES`, `CHRA`, `CONF`, `FCOM`, `ORDN`, `CENS`, `PROB`, `WILL`, `GRAD` and `RETI`, and family tags `CENS`, `DIVF`, `MARC`, `MARL`, `MARS` and `RESI`, become named events. A census, for example, exports as `EVEN` with a description. Its original tag changes. An adoption event alone does not set a child’s pedigree.

## Limits

The exchange omits attached media, saved OCR text, profile contact fields, source links attached directly to a person or name, citation transcripts, repository call numbers and unsupported program-specific fields. A note can still contain contact information. Accounts, permissions, bookmarks, tasks and revisions stay outside GEDCOM.

### When an import stops

If Heritage reports a line number, inspect that line and its parent record in a local text editor. Fix a copy or export again from the original program. Keep personal records out of bug reports.

| What to check | Examples |
| --- | --- |
| Import unavailable | Sign in as an administrator. Open a new, empty tree. Keep the existing tree intact. |
| File too large | Check the extracted size against 25 MiB. If a smaller file still fails, ask the host operator to check the reverse proxy’s upload limit. |
| File structure | Use UTF-8 and include at least one person. A file starting with `0 HEAD` must end with `0 TRLR`. Check for skipped levels, missing IDs, duplicate IDs and broken source references. |
| People | Use at most one `SEX` per person. Unsupported values stop the import. Negated `BIRT N`, `DEAT N` and `MARR N` cannot become facts. |
| Family links | Check for repeated family members, more than two partners, mismatched person and family links, unsupported pedigree values or a person recorded as their own ancestor. An ancestor may legitimately occur on separate branches. |
| Citations | A cited event needs a valid source reference or a non-empty description. Repeated page or quality fields, invalid scores and conflicting scores for the same event, source and page stop the import. |

## Choose the right file

| Goal | Where to go | Result |
| --- | --- | --- |
| Move a tree | Administrator · **Tree menu** then **Export GEDCOM (.ged)** | One tree’s supported records |
| Print a cited record | Any reader · **Profile** then **More** | Individual profile or a family group sheet for a linked family |
| Save one transcription | Any reader · open a gallery image, choose **Read text (OCR)** then **Download .txt** | The text currently in the panel |
| Analyse a selection | Editor or administrator · **Research** then **Tasks**, or **Tree menu** then **Timeline** | Filtered results in CSV |
| Follow up on findings | Editor or administrator · **Tree menu** then **Review tree** and **Download results** | Text with names and record IDs |
| Keep private research | Editor or administrator · **Research** then **Private log**, **Files** and **Download research** | A JSON file to reopen for this tree. Save it before leaving or reloading. |
| Recover the installation | Administrator · **Account** then **Backups** and **Create backup**, followed by `./heritage collect` on the host | [A site archive](hosting.md#back-up-and-test-a-restore) with accounts, access, database, referenced media and application source. Save private research files separately. |

## Developer checks

From a compiled API workspace, run `node --test /absolute/path/to/tests/gedcom.test.cjs`. The ordinary checks use fictional records in memory.

Set `GEDCOM_TEST_DOCKER=1` for a separate PostgreSQL check. It requires the pinned PostgreSQL 18.7 image already on your local Docker engine. It runs the migrations against a disposable database bound to loopback, verifies concurrent imports and rollback, then removes its own container. It does not use the application's database connection. Add `GEDCOM_TEST_LARGE=1` to include the 13,419-person example and compare every citation after another import.
