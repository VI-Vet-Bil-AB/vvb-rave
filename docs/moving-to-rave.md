# Coming from Gmail or Outlook

Everything that moves data into Rave or out of it is on one page: Settings → My account →
**Import & export**. Pick where your data is now and the page shows a checklist of what can come
over (mail, contacts, calendars, files, notes, keys), each with the way to bring it. Imports that
are running, wherever they were started, are listed on top with their progress; below the sources
is everything you can take out again.

<p align="center">
  <img src="screenshots/desktop-import-export.webp" alt="Settings, Import &amp; export in the dark theme: sources grouped as an account you sign in to (Gmail, Outlook or Microsoft 365, another IMAP server), an export or archive (Google Takeout, Google Drive, Trilium) and a file (mbox, .eml, Outlook .pst, contacts .vcf and .csv, a calendar .ics, a PGP key), and Take your data out below" width="80%">
</p>

The settings search finds every source and export by name: "gmail", "outlook", "imap", "takeout",
"drive", "mbox", "eml", "pst", "vcf", "csv", "ics", "trilium", "pgp", "export contacts"… and opens
the page at it. Settings → Accounts (for mail), Calendar, Contacts and Notes each have a small
*Import & export* section with their own sources and exports that lead to the same page. The places
that had an import before keep it: the account card, Files → Import, the import button in
Contacts, Settings → Notes and Security → PGP keys.

Sources the server does not offer are left out: mail from accounts and files needs
`FETCH_ACCOUNTS_ENABLED`, Drive and Takeout's files need Files, Trilium needs Notes, PGP keys need
PGP. The public demo shows the page but imports nothing.

## Coming from Gmail

**Mail.** Add your Gmail account (Settings → Accounts → *+ Add* → *Gmail / Google Workspace*). Then *Import & export*
→ *Gmail* shows the account with the same whole-account import as its card: the estimate, then
every message with its labels as tags, read and starred kept, nothing twice. See [Importing a
whole Gmail account](other-accounts.md#importing-a-whole-gmail-account). Without signing in to
Google from Rave, use a Takeout archive instead (below).

**Contacts and calendars.** They are not copied once but sync: connect the Google account with
*Contacts* and *Calendar* ticked. See [Google: tasks, contacts and Drive](other-accounts.md#google-tasks-contacts-and-drive).

**Files.** With Files on, *Google Drive* copies your Drive into a folder in Files (read only at
Google; Docs, Sheets and Slides become Office files). See [Files](files.md).

### Google Takeout

At takeout.google.com choose *Mail*, *Drive*, *Contacts* and *Calendar* and download the zip.
*Import & export* → *Google Takeout* then has a line for each part:

- **Mail**: the zip as it is, or the `.mbox` from its Mail folder (see [Mail from a file](#mail-from-a-file)).
  Labels become tags, the inbox categories too; Spam, Trash, drafts and chats are left out.
- **Files**: the zip again, into a folder in Files.
- **Contacts**: the `.vcf` file in its Contacts folder (*All Contacts.vcf*).
- **Calendars**: each `.ics` file in its Calendar folder, into the calendar you choose.

## Coming from Outlook or Microsoft 365

**Mail.** Add your Microsoft account (*+ Add* → *Outlook / Microsoft 365*); *Import & export* →
*Outlook* then imports every folder you choose. An Outlook data file (`.pst`) is imported as a
file (below).

**Calendars.** They sync from the Microsoft account once it is added with its calendar. Where the
server has no Microsoft sign-in, export the calendar from Outlook as an `.ics` file and import it.

**Contacts.** In Outlook: *People* → *Manage* → *Export contacts*, then import the `.csv` file
here. Outlook's layout is known; a contact already here only gets what it lacks.

## Another mail server (IMAP)

Add the account, then import every folder you choose, placed like the folders here (Inbox, Sent,
Archive…). Calendars and address books come from a calendar & contacts account (CalDAV/CardDAV:
Nextcloud, iCloud, Fastmail). See [Importing a whole account from another server](other-accounts.md#importing-a-whole-account-from-another-server).

## Mail from a file

*mbox* (Thunderbird, Apple Mail, mutt, or a zip of such files), *.eml* (one message or a zip), an
*Outlook .pst* file and a *Google Takeout* archive are read by the same import:

1. **Choose the file**: *Upload from this device* sends it in chunks with its progress; a broken
   connection or *Pause* keeps what arrived, and choosing the same file again goes on where it
   stopped. *Choose in Files* reads a file already in Files where it is (nothing is copied). Files
   the administrator put on the server for you, and earlier uploads, are listed with *Import*.
2. **Check the plan**: the file's folders, ticked or not, and where each goes here (a new folder is
   marked *new*; Takeout's mail goes by its Gmail labels). *Put them under a folder* places
   everything under one folder. The size of the mail is compared with the room in your mailbox;
   when it may not fit, *Start anyway* starts it all the same (messages already here are skipped,
   so it may still fit).
3. **Start**, or *Count only* to read the file and count what would come without storing anything.

Each import then shows its progress (messages or bytes read, the folder being read), what it
brought (imported, here already, left out and why), and *Stop*, *Resume* and *Remove*. One import
runs at a time and goes on in the background. Details and the API are in
[Importing mail from a file](other-accounts.md#importing-mail-from-a-file-takeout-mbox-outlook).

## Other files

- **Contacts (.vcf, .csv)**: as the import in Contacts; a CSV file of a layout Rave does not know
  asks which column is which. See [Contacts](contacts.md).
- **Calendar file (.ics)**: the events go into the calendar you choose; events already here (by
  their UID) are skipped, so the same file can be imported again. To follow a calendar that keeps
  changing, subscribe to its link instead (Settings → Accounts → *+ Add* → *Calendar subscription (ICS)*).
- **Trilium**: a zip exported from Trilium (the top note with all its descendants). See
  [Notes](notes.md).
- **PGP key**: imported, generated and exported in Settings → Security → PGP keys.

## Taking your data out

The *Take your data out* section lists, per kind:

- **Mail**: a folder as one `.mbox` file (conversations and selected messages from their ⋯
  menu). Any mail app can also copy the whole mailbox over IMAP.
- **Contacts**: all contacts as vCard (`.vcf`) or CSV.
- **Calendars**: any calendar app copies them over CalDAV with an app password (Settings → Apps &
  access).
- **Files**: any WebDAV app copies them with an app password (Settings → Apps & access).
- **Notes**: every note as Markdown in a zip.
- **PGP keys**: the public part of each key, from Settings → Security → PGP keys.
