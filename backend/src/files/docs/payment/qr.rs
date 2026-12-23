//! Payment QR codes on invoices, from what the OCR worker decoded
//! (`crate::ocr::qr`):
//!
//! - **EPC QR** (GiroCode, EPC069-12, the SEPA credit transfer QR): lines
//!   `BCD`, version `001`/`002`, character set, `SCT`, BIC, name, IBAN,
//!   amount (`EUR12.50`), purpose, structured reference (RF), text.
//! - **The Swedish invoice QR** (UsingQR, the JSON Swedish banks' apps
//!   read): `{"uqr":1,"tp":1,"nme":"Example AB","cid":"…","iref":"…",
//!   "idt":"20261201","ddt":"20261231","due":1250.5,"cur":"SEK","pt":"BG",
//!   "acc":"5050-5056"}`. Read leniently: keys in any case, numbers as
//!   numbers or text, dates with or without dashes, `pt` `BG`, `PG`, `IBAN`.
//!
//! Each value is checked as the text's are (IBAN mod 97, Bankgiro and
//! PlusGiro Luhn, RF mod 97); one that fails is left out, the rest kept.

use chrono::NaiveDate;
use serde_json::Value;

use super::checks;
use super::{Account, AccountKind, Amount, Details, Reference, ReferenceKind};

/// The details in one QR code's text, if it is a payment QR.
pub fn read(payload: &str, today: NaiveDate) -> Option<Details> {
    let p = payload.trim_start_matches('\u{feff}').trim();
    if p.starts_with("BCD") {
        return epc(p);
    }
    if p.starts_with('{') {
        return uqr(p, today);
    }
    None
}

fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase()
}

/// A reference as given: RF when it is one, an OCR number when its digits
/// carry a Luhn digit, else as it is.
fn reference(value: &str) -> Option<Reference> {
    let v = value.trim();
    if v.is_empty() || v.chars().count() > 140 {
        return None;
    }
    let compact = clean(v);
    if checks::rf(&compact) {
        return Some(Reference { kind: ReferenceKind::Rf, value: compact });
    }
    if compact.chars().all(|c| c.is_ascii_digit()) && (2..=25).contains(&compact.len()) && checks::luhn(&compact) {
        return Some(Reference { kind: ReferenceKind::Ocr, value: compact });
    }
    Some(Reference { kind: ReferenceKind::Other, value: v.to_string() })
}

fn epc(p: &str) -> Option<Details> {
    let lines: Vec<&str> = p.split('\n').map(|l| l.trim_end_matches('\r')).collect();
    if lines.len() < 7 || lines[0] != "BCD" || !matches!(lines[1], "001" | "002") || !matches!(lines[3], "SCT" | "INST") {
        return None;
    }
    let line = |i: usize| lines.get(i).map(|l| l.trim()).unwrap_or_default();
    let iban = clean(line(6));
    let bic = Some(clean(line(4))).filter(|b| (8..=11).contains(&b.len()));
    let account = checks::iban(&iban).then_some(Account { kind: AccountKind::Iban, number: iban, bic });
    let amount = {
        let a = line(7);
        let (cur, num) = if a.len() > 3 && a[..3].chars().all(|c| c.is_ascii_uppercase()) { a.split_at(3) } else { ("EUR", a) };
        num.trim().parse::<f64>().ok().filter(|v| *v > 0.0).map(|value| Amount { value, currency: cur.to_string() })
    };
    let reference = reference(line(9)).or_else(|| reference(line(10)));
    let payee = Some(line(5).to_string()).filter(|n| !n.is_empty());
    Some(Details { due_date: None, amount, account, reference, payee })
}

fn uqr(p: &str, today: NaiveDate) -> Option<Details> {
    let v: Value = serde_json::from_str(p).ok()?;
    let obj = v.as_object()?;
    let get = |key: &str| obj.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v);
    get("uqr")?;
    let text = |key: &str| -> Option<String> {
        match get(key)? {
            Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        }
    };
    let due_date = text("ddt").and_then(|d| {
        let digits: String = d.chars().filter(char::is_ascii_digit).collect();
        NaiveDate::parse_from_str(&digits, "%Y%m%d").ok()
    });
    let due_date = due_date.filter(|d| super::plausible_due(*d, today));
    let amount = text("due")
        .and_then(|a| crate::files::docs::store::parse_decimal(&a))
        .filter(|v| *v > 0.0)
        .map(|value| Amount { value, currency: text("cur").map(|c| c.to_uppercase()).filter(|c| c.len() == 3).unwrap_or_else(|| "SEK".into()) });
    let account = match (text("pt").map(|t| t.to_uppercase()), text("acc")) {
        (Some(pt), Some(acc)) => {
            let digits: String = acc.chars().filter(char::is_ascii_digit).collect();
            match pt.as_str() {
                "BG" if checks::bankgiro(&digits) => Some(Account { kind: AccountKind::Bankgiro, number: digits, bic: None }),
                "PG" if checks::plusgiro(&digits) => Some(Account { kind: AccountKind::Plusgiro, number: digits, bic: None }),
                "IBAN" if checks::iban(&clean(&acc)) => {
                    let bic = text("bc").map(|b| clean(&b)).filter(|b| (8..=11).contains(&b.len()));
                    Some(Account { kind: AccountKind::Iban, number: clean(&acc), bic })
                }
                _ => None,
            }
        }
        _ => None,
    };
    let reference = text("iref").and_then(|r| reference(&r));
    let payee = text("nme");
    Some(Details { due_date, amount, account, reference, payee })
}
