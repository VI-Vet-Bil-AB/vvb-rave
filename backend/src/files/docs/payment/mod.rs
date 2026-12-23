//! Payment details read from invoices (docs/files.md, "Payment details"):
//! the due date, the amount to pay, the account to pay to, the payment
//! reference and the payee, written to document fields of their own.
//!
//! Detectors each give what they find ([`Details`]); per field the first
//! answer that passed its checks wins, in this order: QR codes ([`qr`]:
//! EPC/GiroCode, the Swedish invoice QR), the payment slip's machine line
//! ([`slip`]), then the text ([`text`]): Bankgiro/PlusGiro after their
//! labels, IBAN and RF anywhere, and the values after their labels in
//! [`vocab`]. No country setting: what an invoice carries decides.
//!
//! [`apply`] writes them, never over a value the user set; [`found`] keeps
//! what was found per file for its details' *Payment* section.

pub mod apply;
pub mod checks;
pub mod found;
pub mod qr;
pub mod run;
pub mod slip;
pub mod text;
pub mod vocab;
#[cfg(test)]
mod tests;

use chrono::{Datelike, NaiveDate};

/// Text read at most: invoices are short; the slip is at the foot.
const MAX_TEXT: usize = 200_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountKind {
    Bankgiro,
    Plusgiro,
    Iban,
}

/// An account to pay to.
#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub kind: AccountKind,
    /// Digits (Bankgiro, PlusGiro) or the IBAN, upper case, no spaces.
    pub number: String,
    /// IBAN: the bank's BIC, when given.
    pub bic: Option<String>,
}

impl Account {
    /// As written in the field: `Bankgiro 5050-5056`, `PlusGiro 123 45 67-4`,
    /// `IBAN SE45 5000 0000 0583 9825 7466 (BIC ESSESESS)`.
    pub fn display(&self) -> String {
        match self.kind {
            AccountKind::Bankgiro => format!("Bankgiro {}", checks::format_bankgiro(&self.number)),
            AccountKind::Plusgiro => format!("PlusGiro {}", checks::format_plusgiro(&self.number)),
            AccountKind::Iban => match &self.bic {
                Some(bic) => format!("IBAN {} (BIC {bic})", checks::in_fours(&self.number)),
                None => format!("IBAN {}", checks::in_fours(&self.number)),
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReferenceKind {
    /// A Swedish OCR number (digits with a Luhn check digit).
    Ocr,
    /// An RF creditor reference (ISO 11649).
    Rf,
    /// Any other reference (as printed).
    Other,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Reference {
    pub kind: ReferenceKind,
    pub value: String,
}

impl Reference {
    /// As written in the field: the OCR number's digits, an RF reference in
    /// groups of four, another as it is.
    pub fn display(&self) -> String {
        match self.kind {
            ReferenceKind::Rf => checks::in_fours(&self.value),
            _ => self.value.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Amount {
    pub value: f64,
    /// ISO 4217, or empty (the field's currency).
    pub currency: String,
}

/// What one detector (or all, merged) found.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Details {
    pub due_date: Option<NaiveDate>,
    pub amount: Option<Amount>,
    pub account: Option<Account>,
    pub reference: Option<Reference>,
    pub payee: Option<String>,
}

impl Details {
    pub fn is_empty(&self) -> bool {
        self.due_date.is_none() && self.amount.is_none() && self.account.is_none() && self.reference.is_none() && self.payee.is_none()
    }
}

/// A due date not years from `today`.
pub(crate) fn plausible_due(d: NaiveDate, today: NaiveDate) -> bool {
    d.year() >= today.year() - 5 && d.year() <= today.year() + 3
}

fn date_at_start(s: &str, today: NaiveDate) -> Option<NaiveDate> {
    super::date::at_start(s, today)
}

/// Where a value was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// A QR code (EPC/GiroCode, the Swedish invoice QR).
    Qr,
    /// The payment slip's machine line.
    Slip,
    /// The text (after a label, or an IBAN/RF found anywhere).
    Text,
}

impl Source {
    pub fn key(self) -> &'static str {
        match self {
            Source::Qr => "qr",
            Source::Slip => "slip",
            Source::Text => "text",
        }
    }
}

/// Per field, where its value was found.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sources {
    pub due_date: Option<Source>,
    pub amount: Option<Source>,
    pub account: Option<Source>,
    pub reference: Option<Source>,
    pub payee: Option<Source>,
}

/// The details found and where each came from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Found {
    pub details: Details,
    pub sources: Sources,
}

impl Found {
    /// Per field, the first part that has it.
    fn merge(parts: Vec<(Source, Details)>) -> Found {
        let mut out = Found::default();
        for (src, p) in parts {
            macro_rules! take {
                ($f:ident) => {
                    if out.details.$f.is_none() && p.$f.is_some() {
                        out.details.$f = p.$f;
                        out.sources.$f = Some(src);
                    }
                };
            }
            take!(due_date);
            take!(amount);
            take!(account);
            take!(reference);
            take!(payee);
        }
        out
    }

    /// Strong enough to be written to the fields without asking, whatever
    /// the document's type: an account (every detector checks its check
    /// digits) or a value from a QR code or the payment slip's line, and
    /// an amount or a due date with it.
    pub fn strong(&self) -> bool {
        let s = &self.sources;
        let machine = [s.due_date, s.amount, s.account, s.reference, s.payee].iter().any(|x| matches!(x, Some(Source::Qr | Source::Slip)));
        (self.details.account.is_some() || machine) && (self.details.amount.is_some() || self.details.due_date.is_some())
    }
}

/// The payment details of an invoice whose text is `text` and whose QR
/// codes say `qr_codes` (their decoded texts), each field from the first
/// detector that has it.
#[cfg(test)]
pub fn read(text: &str, qr_codes: &[String], today: NaiveDate) -> Details {
    read_found(text, qr_codes, today).details
}

/// [`read`], with where each value came from.
pub fn read_found(text: &str, qr_codes: &[String], today: NaiveDate) -> Found {
    let text = match text.char_indices().nth(MAX_TEXT) {
        Some((i, _)) => &text[..i],
        None => text,
    };
    let mut parts: Vec<(Source, Details)> = qr_codes.iter().filter_map(|p| qr::read(p, today)).map(|d| (Source::Qr, d)).collect();
    if !text.trim().is_empty() {
        parts.push((Source::Slip, slip::read(text)));
        parts.push((Source::Text, text::giro(text)));
        parts.push((Source::Text, text::iban_rf(text)));
        parts.push((Source::Text, text::labelled(text, today)));
    }
    Found::merge(parts)
}
