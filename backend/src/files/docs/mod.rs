//! Document fields (design "documents", part 5): what Paperless-ngx keeps
//! per document, on Files' files. The routes are `crate::routes::files_docs`,
//! the agents' tools `crate::mcp::tools::files_docs`.
//!
//! - [`store`]: the rows (migration V158): the user's document types,
//!   correspondents and custom field definitions; each file's document
//!   date, correspondent, type, ASN, custom field values and notes.
//! - [`date`]: the document date read from a file's text.
//! - [`rules`]: rules that set fields, tag or move a file when it is added.
//! - [`auto`]: the date and the rules, once per new file, after its text is read.
//! - [`Doc`]: what the Files search (`crate::files::query`) matches.

pub mod auto;
pub mod date;
pub mod rules;
pub mod store;
#[cfg(test)]
mod tests;

use std::collections::HashMap;

use rusqlite::Connection;

pub use store::{DocError, DocSummary};

/// A file's document fields as the search matches them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Doc {
    /// The document date, 00:00 UTC.
    pub date: Option<i64>,
    /// Lower case.
    pub correspondent: Option<String>,
    pub doc_type: Option<String>,
    pub asn: Option<i64>,
    /// (field name lower case, kind, value lower case, number).
    pub fields: Vec<(String, String, String, Option<f64>)>,
}

/// Every file's [`Doc`] (those with any field).
pub fn all_docs(conn: &Connection) -> store::R<HashMap<i64, Doc>> {
    let mut out: HashMap<i64, Doc> = store::all_summaries(conn)?
        .into_iter()
        .map(|(id, s)| {
            let d = Doc {
                date: s.date.as_deref().and_then(store::date_epoch),
                correspondent: s.correspondent.map(|c| c.to_lowercase()),
                doc_type: s.doc_type.map(|t| t.to_lowercase()),
                asn: s.asn,
                fields: Vec::new(),
            };
            (id, d)
        })
        .collect();
    for (id, values) in store::all_values(conn)? {
        let d = out.entry(id).or_default();
        for v in values {
            let num = match v.kind.as_str() {
                "number" | "monetary" => v.value.parse::<f64>().ok(),
                _ => None,
            };
            d.fields.push((v.name.to_lowercase(), v.kind, v.value.to_lowercase(), num));
        }
    }
    Ok(out)
}

