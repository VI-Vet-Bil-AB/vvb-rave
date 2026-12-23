//! Check digits of payment numbers: mod 10 (Luhn) for Swedish OCR numbers,
//! Bankgiro and PlusGiro numbers and the amount on a payment slip; mod 97
//! (ISO 7064) for IBANs and RF creditor references (ISO 11649).

/// Whether the digits `s` end in a right Luhn (mod 10) check digit.
pub fn luhn(s: &str) -> bool {
    if s.len() < 2 || !s.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let sum: u32 = s
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| {
            let d = u32::from(b - b'0');
            if i % 2 == 1 {
                let d2 = d * 2;
                if d2 > 9 { d2 - 9 } else { d2 }
            } else {
                d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

/// The Luhn check digit for the digits `s`.
#[cfg(test)]
pub fn luhn_digit(s: &str) -> char {
    (b'0'..=b'9').map(char::from).find(|d| luhn(&format!("{s}{d}"))).unwrap_or('0')
}

/// Letters and digits as ISO 7064 mod 97 counts them (A = 10 … Z = 35), the
/// rest of `s` taken mod 97; `None` for other characters.
fn mod97(s: &str) -> Option<u32> {
    let mut rest: u32 = 0;
    for c in s.chars() {
        let v = c.to_digit(36)?;
        rest = if v >= 10 { (rest * 100 + v) % 97 } else { (rest * 10 + v) % 97 };
    }
    Some(rest)
}

/// IBAN lengths by country (the SEPA countries and their neighbours; a
/// country not listed may be 15 to 34 long).
const IBAN_LENGTHS: &[(&str, usize)] = &[
    ("AD", 24), ("AT", 20), ("BE", 16), ("BG", 22), ("CH", 21), ("CY", 28), ("CZ", 24), ("DE", 22), ("DK", 18), ("EE", 20),
    ("ES", 24), ("FI", 18), ("FO", 18), ("FR", 27), ("GB", 22), ("GI", 23), ("GL", 18), ("GR", 27), ("HR", 21), ("HU", 28),
    ("IE", 22), ("IS", 26), ("IT", 27), ("LI", 21), ("LT", 20), ("LU", 20), ("LV", 21), ("MC", 27), ("MT", 31), ("NL", 18),
    ("NO", 15), ("PL", 28), ("PT", 25), ("RO", 24), ("SE", 24), ("SI", 19), ("SK", 24), ("SM", 27), ("VA", 22), ("UA", 29),
];

/// The length of an IBAN of `country`, if known.
pub fn iban_length(country: &str) -> Option<usize> {
    IBAN_LENGTHS.iter().find(|(c, _)| *c == country).map(|(_, n)| *n)
}

/// Whether `s` (upper case, no spaces) is an IBAN: two letters, two check
/// digits, its country's length, mod 97 is 1.
pub fn iban(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() < 15 || b.len() > 34 || !b[..2].iter().all(u8::is_ascii_uppercase) || !b[2..4].iter().all(u8::is_ascii_digit) {
        return false;
    }
    if !b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return false;
    }
    if iban_length(&s[..2]).is_some_and(|n| n != b.len()) {
        return false;
    }
    mod97(&format!("{}{}", &s[4..], &s[..4])) == Some(1)
}

/// Whether `s` (upper case, no spaces) is an RF creditor reference:
/// `RF`, two check digits, 1 to 21 letters or digits, mod 97 is 1.
pub fn rf(s: &str) -> bool {
    let b = s.as_bytes();
    if !(5..=25).contains(&b.len()) || !s.starts_with("RF") || !b[2..4].iter().all(u8::is_ascii_digit) {
        return false;
    }
    if !b[4..].iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return false;
    }
    mod97(&format!("{}{}", &s[4..], &s[..4])) == Some(1)
}

/// Whether `digits` is a Bankgiro number: 7 or 8 digits, Luhn.
pub fn bankgiro(digits: &str) -> bool {
    (7..=8).contains(&digits.len()) && luhn(digits)
}

/// Whether `digits` is a PlusGiro number: 2 to 8 digits, Luhn.
pub fn plusgiro(digits: &str) -> bool {
    (2..=8).contains(&digits.len()) && luhn(digits)
}

/// A Bankgiro number as written: `NNN-NNNN` or `NNNN-NNNN`.
pub fn format_bankgiro(digits: &str) -> String {
    let (a, b) = digits.split_at(digits.len() - 4);
    format!("{a}-{b}")
}

/// A PlusGiro number as written: pairs from the right, the check digit after
/// a dash (`12 34 56-7`; a lone first digit joins the next pair: `477 92 02-3`).
pub fn format_plusgiro(digits: &str) -> String {
    let (body, check) = digits.split_at(digits.len() - 1);
    let mut groups: Vec<&str> = Vec::new();
    let mut end = body.len();
    while end > 0 {
        let start = end.saturating_sub(2);
        groups.push(&body[start..end]);
        end = start;
    }
    groups.reverse();
    if groups.len() > 1 && groups[0].len() == 1 {
        let first = format!("{}{}", groups[0], groups[1]);
        let rest = groups[2..].join(" ");
        return if rest.is_empty() { format!("{first}-{check}") } else { format!("{first} {rest}-{check}") };
    }
    format!("{}-{check}", groups.join(" "))
}

/// An IBAN or RF reference in groups of four (`SE45 5000 0000 …`).
pub fn in_fours(s: &str) -> String {
    s.as_bytes().chunks(4).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn luhn_numbers() {
        assert!(luhn("50505056") && luhn("1234567897") && luhn("18"));
        assert!(!luhn("50505057") && !luhn("1234567890") && !luhn("") && !luhn("5") && !luhn("12a4"));
        assert_eq!(luhn_digit("123456789"), '7');
    }

    #[test]
    fn ibans() {
        // The example IBANs of the registry (generic, not real accounts).
        assert!(iban("SE4550000000058398257466"));
        assert!(iban("DE89370400440532013000"));
        assert!(iban("GB82WEST12345698765432"));
        assert!(iban("FI2112345600000785"));
        assert!(!iban("SE4550000000058398257467"), "check digits");
        assert!(!iban("SE455000000005839825746"), "Sweden's length");
        assert!(!iban("se4550000000058398257466"), "upper case only");
        assert!(!iban("SE45"));
    }

    #[test]
    fn rf_references() {
        assert!(rf("RF18539007547034"));
        assert!(rf("RF712348231"));
        assert!(!rf("RF19539007547034"));
        assert!(!rf("RF18"));
        assert!(!rf("XX18539007547034"));
    }

    #[test]
    fn giro_numbers() {
        assert!(bankgiro("50505056") && bankgiro("1234566"));
        assert!(!bankgiro("50505057") && !bankgiro("123456789"));
        assert!(plusgiro("12345674") && plusgiro("18"));
        assert!(!plusgiro("12345675"));
        assert_eq!(format_bankgiro("50505056"), "5050-5056");
        assert_eq!(format_bankgiro("1234566"), "123-4566");
        assert_eq!(format_plusgiro("12345674"), "123 45 67-4");
        assert_eq!(format_plusgiro("1234566"), "12 34 56-6");
        assert_eq!(format_plusgiro("18"), "1-8");
        assert_eq!(in_fours("SE4550000000058398257466"), "SE45 5000 0000 0583 9825 7466");
    }
}
