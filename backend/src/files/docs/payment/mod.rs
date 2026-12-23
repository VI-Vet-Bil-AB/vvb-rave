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
//! [`apply`] writes them, never over a value the user set.

pub mod apply;
pub mod checks;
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

    /// Per field, the first that has it.
    pub fn merge(parts: impl IntoIterator<Item = Details>) -> Details {
        let mut out = Details::default();
        for p in parts {
            out.due_date = out.due_date.or(p.due_date);
            out.amount = out.amount.or(p.amount);
            out.account = out.account.or(p.account);
            out.reference = out.reference.or(p.reference);
            out.payee = out.payee.or(p.payee);
        }
        out
    }
}

/// A due date not years from `today`.
pub(crate) fn plausible_due(d: NaiveDate, today: NaiveDate) -> bool {
    d.year() >= today.year() - 5 && d.year() <= today.year() + 3
}

fn date_at_start(s: &str, today: NaiveDate) -> Option<NaiveDate> {
    super::date::at_start(s, today)
}

/// The payment details of an invoice whose text is `text` and whose QR
/// codes say `qr_codes` (their decoded texts), each field from the first
/// detector that has it.
pub fn read(text: &str, qr_codes: &[String], today: NaiveDate) -> Details {
    let text = match text.char_indices().nth(MAX_TEXT) {
        Some((i, _)) => &text[..i],
        None => text,
    };
    let mut parts: Vec<Details> = qr_codes.iter().filter_map(|p| qr::read(p, today)).collect();
    if !text.trim().is_empty() {
        parts.push(slip::read(text));
        parts.push(text::giro(text));
        parts.push(text::iban_rf(text));
        parts.push(text::labelled(text, today));
    }
    Details::merge(parts)
}
