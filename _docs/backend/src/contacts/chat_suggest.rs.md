<!-- METADATA: {"source_path": "backend/src/contacts/chat_suggest.rs", "source_sha": "ae67ebf1f2268df6ca478e1455ea1aae4380270a", "extraction_quality": "regex_fallback", "model": "gpt-5-mini", "generated_at": "2026-12-28T02:47:49Z", "doc_type": "file"} -->
<details>
<summary>Documentation Metadata (click to expand)</summary>

```json
{
  "doc_type": "file_overview",
  "file_path": "backend/src/contacts/chat_suggest.rs",
  "source_hash": "c4d659f31e6a07d4d387495c5a49d6eef01c6416f7f8b2f78fc030235295576c",
  "last_updated": "2026-12-28T02:45:43.166876+00:00",
  "git_sha": "ae67ebf1f2268df6ca478e1455ea1aae4380270a",
  "tokens_used": 6924,
  "complexity_score": 5,
  "estimated_review_time_minutes": 21,
  "external_dependencies": [
    "use std::collections::{BTreeSet, HashMap, HashSet};",
    "use rusqlite::{params, Connection, OptionalExtension};",
    "use serde::Serialize;",
    "use super::duplicates::{self, Phone, Prepared, Reason, LIKELY, MAX_BUCKET, POSSIBLE};",
    "use crate::db;",
    "use crate::db::contacts::Contact;"
  ]
}
```

</details>

[Documentation Home](../../../README.md) > [backend](../../README.md) > [src](../README.md) > [contacts](./README.md) > **chat_suggest.rs**

---

# chat_suggest.rs

> **File:** `backend/src/contacts/chat_suggest.rs`

![Complexity: Medium](https://img.shields.io/badge/Complexity-Medium-yellow) ![Review Time: 21min](https://img.shields.io/badge/Review_Time-21min-blue)

## 📑 Table of Contents


- [Overview](#overview)
- [Dependencies](#dependencies)
- [Architecture Notes](#architecture-notes)
- [Maintenance Notes](#maintenance-notes)
- [Functions and Classes](#functions-and-classes)

---

## Overview

This module implements logic for generating, presenting, and managing contact linking suggestions based on phone-number analysis and duplicate-detection heuristics. It defines configuration constants that control suggestion limits, time windows, and scoring thresholds, and exposes functions to build SQL queries, calculate carried numbers, and produce suggestion lists. The module also integrates with a duplicates helper (imported symbols include Phone, Prepared, Reason, and likelihood constants) and serializes suggestion views for consumption elsewhere in the backend.

In addition to suggestion generation, the file provides persistent operations for dismissed suggestions and established links: listing and setting dismissed items, creating and undoing links, and querying recent or linked contacts. Database access is performed via rusqlite and project-level DB helpers, and several utility functions support view rendering and counting of suggestion candidates according to the configured limits and criteria.

## Dependencies

### External Dependencies

| Module | Usage |
| --- | --- |
| `use std::collections::{BTreeSet, HashMap, HashSet};` | use std::collections::{BTreeSet, HashMap, HashSet}; |
| `use rusqlite::{params, Connection, OptionalExtension};` | use rusqlite::{params, Connection, OptionalExtension}; |
| `use serde::Serialize;` | use serde::Serialize; |
| `use super::duplicates::{self, Phone, Prepared, Reason, LIKELY, MAX_BUCKET, POSSIBLE};` | use super::duplicates::{self, Phone, Prepared, Reason, LIKELY, MAX_BUCKET, POSSIBLE}; |
| `use crate::db;` | use crate::db; |
| `use crate::db::contacts::Contact;` | use crate::db::contacts::Contact; |

## 📁 Directory

This file is part of the **contacts** directory. View the [directory index](./README.md) to see all files in this module.

## Architecture Notes

- Uses rusqlite for direct SQL interactions and OptionalExtension for optional query results.
- Integrates a duplicates analysis submodule (duplicates) to drive matching and scoring logic.
- Exports multiple small functions focused on database-backed operations and serialization (serde::Serialize).
- Defines module-level constants to control thresholds, limits, and time-based retention for suggestions.
- Documentation generated from regex-based extraction for Rust; class/function detection is best-effort.

## Maintenance Notes

- Produce contact link suggestions using suggest, of, and sql functions, guided by duplicate-detection inputs.
- Determine and normalize carried phone numbers via carried_number to support matching logic.
- Manage user actions on suggestions: mark suggestions dismissed (set_dismissed, dismissed), list dismissed entries (dismissed_list), and undo links (undo).
- Create and record confirmed links between contacts with link, and query recent or existing links with recent and linked.
- Provide presentation and introspection APIs: render suggestion views (view) and count available suggestions (count).


---

## Constants

| Name | Type | Value |
| --- | --- | --- |
| `PER_PERSON` | `usize` | `3` |
| `MAX_LINKS` | `usize` | `500` |
| `KEEP_SECS` | `i64` | `30 * 24 * 3600` |
| `MIN_GHOST_DIGITS` | `usize` | `7` |
| `CARRIED` | `i32` | `90` |
| `CARRIED_DOUBT` | `i32` | `60` |
| `CLAIMED_MAX` | `i32` | `LIKELY - 1` |



---

## Functions and Classes


### of

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def of(c):
```

#### Description

Create or produce a chat suggestion value derived from the provided input.

The function uses the single input to build or retrieve the appropriate chat suggestion representation used by the contacts/chat_suggest module.


c is the input context or data from which the chat suggestion is derived; it likely represents a configuration, request context, or candidate data structure that the function consumes to produce the suggestion.

Returns the chat suggestion result computed from the provided input c, typically an object or value representing the suggested chat entry.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `c` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### carried_number

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def carried_number(id, network):
```

#### Description

Determine or produce the carried number associated with a given identifier on a specified network.

The function maps the provided id and network to the corresponding carried number used for that network.


Returns the carried number corresponding to the given id and network (typically as a phone-number string or equivalent), or an empty/None-like value if no carried number is available.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `Unknown` | ✅ | — |
| `network` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### suggest

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def suggest():
```

#### Description

Provides suggested chat contacts or conversation recommendations for the contacts/chat subsystem.

The function likely computes or retrieves a list of suggested chats or contacts to present to the user based on available contact/chat data.

#### Complexity

Not analyzed

---



### sql

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def sql(e):
```

#### Description

Constructs or provides an SQL fragment or query based on the provided argument.

The function is named sql and lives in a chat_suggest-related module, so it is intended to produce SQL used by that feature.


e is the sole input used to influence the generated SQL; its exact expected shape is not specified here but it is the value from which the SQL is derived.

Returns the constructed SQL (likely as a string or query fragment) to be used by the caller.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `e` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### dismissed

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def dismissed(conn):
```

#### Description

Likely checks or retrieves dismissed chat suggestion state for the contacts/chat_suggest subsystem using the provided connection.

The function name and location suggest it determines whether a suggestion has been dismissed or fetches dismissed suggestion entries.


conn is the connection object used to query or modify the underlying data store (e.g., a database connection); its exact type is not specified here.

Returns the result of the check or query indicating dismissed status or dismissed records (the precise return type is not specified).

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### set_dismissed

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def set_dismissed(conn, user_id, contact_id, name, on, now):
```

#### Description

Set or clear the "dismissed" state for a chat suggestion entry relating to a specific contact for a given user.

It records whether the suggestion identified by contact_id and name is marked dismissed (on) and stamps that change with the provided timestamp (now), using the provided database connection (conn).


on is a boolean indicating whether to mark the suggestion dismissed (true) or undismissed (false); now is a timestamp used to record when the change occurred. The other parameters are the database connection (conn), the owning user's id (user_id), the contact's id (contact_id), and the suggestion name (name).

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `user_id` | `Unknown` | ✅ | — |
| `contact_id` | `Unknown` | ✅ | — |
| `name` | `Unknown` | ✅ | — |
| `on` | `Unknown` | ✅ | — |
| `now` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### dismissed_list

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def dismissed_list(conn):
```

#### Description

Fetches the collection of dismissed chat suggestions or entries using the provided connection.

The function likely queries persistent storage to build and return that list for further processing.


conn is the database or storage connection used by the function to perform the query that retrieves dismissed items.

Returns a list/collection of dismissed chat suggestion records retrieved from storage.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### link

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def link(conn, user_id, contact_id, name, batch, now):
```

#### Description

Create or update a link between a user and a contact in the chat suggestion subsystem using the provided database connection.

The function records or modifies the association identified by contact_id and name, optionally as part of a batch operation, and uses the supplied timestamp.


conn is the database connection used to perform the operation; user_id and contact_id identify the user and the contact being linked; name is the label or alias for the link. batch is an indicator or identifier for grouping multiple operations together, and now is a timestamp used to record when the link was created or updated.

Returns the outcome of the database operation, typically indicating success or failure and, on success, the created or updated link record or its identifier.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `user_id` | `Unknown` | ✅ | — |
| `contact_id` | `Unknown` | ✅ | — |
| `name` | `Unknown` | ✅ | — |
| `batch` | `Unknown` | ✅ | — |
| `now` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### undo

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def undo(conn, id, now):
```

#### Description

Reverts or rolls back a previously applied suggestion or change identified by id, using the provided database connection and current timestamp.

It performs whatever cleanup or state update is necessary to undo that suggestion in the chat_suggest context.


conn is the database connection or transaction handle used to apply the undo; id is the identifier of the suggestion or record to be undone; now is the current timestamp used for any time-based updates or auditing.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `id` | `Unknown` | ✅ | — |
| `now` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### recent

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def recent(conn, now):
```

#### Description

Retrieve recent chat-related data or suggestions using the provided database connection and the current time.

The function gathers recent items relevant to chat suggestion logic based on the moment represented by now.


conn is the database connection or context used to query stored chat data; now is the current time value used to determine which items are considered recent.

Returns the collection of recent chat entries or suggestions determined from the database for the given time.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `now` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### linked

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def linked(conn):
```

#### Description

Performs the operation to produce or fetch "linked" chat-related data using the provided connection.

Given the module path, it likely generates or queries linked contact/chat suggestions for use in the chat suggestion subsystem.


conn is a database or service connection object used by the function to run queries or access persisted data needed to determine linked chat/contact suggestions.

Returns the result of the lookup or computation (e.g., a collection of linked contacts or suggestion records) appropriate for the chat suggestion feature.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### view

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def view(conn, people, now):
```

#### Description

Render or produce a view of suggested chat contacts using the given database connection, a collection of people, and the current time.

It assembles the information needed to present chat suggestions in the contacts/chat_suggest context.


conn is the database connection or context used to fetch or reference persistent data; people is a list or iterable of person records to be considered for suggestions; now is the current timestamp used for any time-based filtering or display logic.

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `people` | `Unknown` | ✅ | — |
| `now` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



### count

![Type: Sync](https://img.shields.io/badge/Type-Sync-green)

#### Signature

```rust
def count(conn, people):
```

#### Description

Count records related to the provided people using the given connection.

The function performs a counting operation based on the supplied connection and people arguments.


conn is the connection or handle used to perform the query or operation; people is the collection or identifier(s) of person records to be counted.

Returns the numeric count of matching records (an integer).

#### Parameters

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `conn` | `Unknown` | ✅ | — |
| `people` | `Unknown` | ✅ | — |

#### Complexity

Not analyzed

---



---

## Navigation

**↑ Parent Directory:** [Go up](./README.md)

---

*This documentation was automatically generated by AI ([Woden DocBot](https://github.com/marketplace/ai-document-creator)) and may contain errors. It is the responsibility of the user to validate the accuracy and completeness of this documentation.*
