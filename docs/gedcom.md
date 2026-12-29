# Moving a tree with GEDCOM

Keep the original file and a full database and media backup. GEDCOM exchanges a subset of the information in a tree. It cannot restore your accounts, permissions, photos or other files.

## Import a copy

Only administrators can import or download an entire tree.

1. Create a new tree. Leave it empty, including people, families, sources and media.
2. Open **Tree menu** and choose **Import a GEDCOM file**. Use a UTF-8 GEDCOM 5.5.1 text file up to 25 MiB.
3. Check a birth date, a parent link, a family event and their sources against the original. Look for the specific page or line in a record.

If you find a problem with the file, correct a copy and try again in another empty tree. An import cannot merge or update existing records. Two simultaneous imports into the same tree cannot both succeed. A failed database write rolls back the entire import. If you lose the connection, reopen the tree to check whether it was saved.

## What transfers

- People and family links retain their file identifiers. A child's `PEDI` value can specify birth, adoption, foster care or unknown.
- Person and family events keep the recorded date, place and notes. Events such as censuses and christenings use a named **Other** event when the app has no dedicated type.
- Citations on those events keep the referenced source, page and reliability from 0 to 3. A missing score stays blank. An inline source description becomes its own source. Identical references on the same event and page are combined. Conflicting reliability scores for that same reference stop the import.
- Sources keep their title, author, publication, repository name and notes. Shared notes become text on each record using them.

The importer rejects missing event sources, inconsistent family links and ancestry cycles. It can also report a line number for a malformed record. Inspect the surrounding lines in a local text editor. Keep private records out of public bug reports.

## Limits

- The format follows a subset of [FamilySearch GEDCOM 5.5.1](https://gedcom.io/specifications/ged551.pdf). Program-specific fields, source links attached directly to a person or name instead of an event, citation transcripts and attached media are outside this exchange. Keep the complete original.
- An omitted or blank `SEX` field and the GEDCOM value `U` are stored as **Unknown** and exported as `SEX U`. The importer preserves `M`, `F` and the non-binary extension `X`. An unsupported value or a second `SEX` field stops the whole import and reports the line. A missing pedigree defaults to birth.
- **Export GEDCOM (.ged)** includes private names, dates, places and notes. Review your copy before sharing it.

## Developer checks

From a compiled API workspace, run `node --test /absolute/path/to/tests/gedcom.test.cjs`. The ordinary checks use fictional records in memory.

Set `GEDCOM_TEST_DOCKER=1` for a separate PostgreSQL check. It requires the pinned PostgreSQL 18.7 image already on your local Docker engine. It runs the migrations against a disposable database bound to loopback, verifies concurrent imports and rollback, then removes its own container. It does not use the application's database connection. Add `GEDCOM_TEST_LARGE=1` to include the 13,419-person example and compare every citation after another import.
