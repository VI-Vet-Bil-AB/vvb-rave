//! The words the payment details are found by, and the names of the fields
//! they are written to, in Rave's interface languages (and a few more that
//! invoices come in). Data, not code: a word missing for a language is a
//! line here. Lower case; a label matches as a whole word (or the start of
//! one when it is longer than four letters), case ignored.
//!
//! Kept here rather than in the frontend's translations: the server reads
//! the invoices (also with no browser open), and the words are what
//! invoices print, not what Rave shows.

/// Labels before the due date.
pub const DUE: &[&str] = &[
    // Swedish
    "förfallodatum", "förfallodag", "förfallodagar", "förfaller", "betala senast", "betalas senast", "sista betalningsdag", "sista betalningsdatum",
    "oss tillhanda senast", "tillhanda senast", "oss tillhanda", "tillhanda", "betalningsvillkor förfallodatum",
    // English
    "due date", "payment due date", "payment due", "date due", "due by", "pay by", "please pay by", "payable by",
    // German
    "fälligkeitsdatum", "fällig am", "fällig bis", "fällig", "zahlbar bis", "zahlungsziel", "zahlbar am",
    // Finnish
    "eräpäivä", "erääntymispäivä", "maksettava viimeistään",
    // Danish
    "forfaldsdato", "sidste rettidige betalingsdag", "betales senest", "betalingsfrist",
    // Norwegian
    "forfallsdato", "forfallsdag", "betalingsfrist",
    // Dutch
    "vervaldatum", "uiterste betaaldatum", "te betalen vóór", "te betalen voor",
    // French
    "date d'échéance", "date d’échéance", "échéance", "à payer avant le", "payable avant le", "date limite de paiement",
    // Italian
    "data di scadenza", "scadenza", "da pagare entro", "pagabile entro",
    // Spanish
    "fecha de vencimiento", "vencimiento", "fecha límite de pago", "pagar antes de",
    // Portuguese
    "data de vencimento", "data limite de pagamento", "pagar até",
    // Russian
    "срок оплаты", "оплатить до", "оплата до", "дата оплаты",
];

/// Labels of the amount to pay, strongest first: one of these wins over any
/// of [`AMOUNT_WEAK`], whichever comes first in the text.
pub const AMOUNT: &[&str] = &[
    // Swedish
    "att betala", "belopp att betala", "summa att betala", "totalt att betala", "att betala totalt", "betalningsbelopp",
    // English
    "amount due", "total due", "balance due", "amount payable", "total amount due", "total payable", "amount to pay", "please pay",
    // German
    "zu zahlen", "zahlbetrag", "zu zahlender betrag", "rechnungsbetrag", "gesamtbetrag",
    // Finnish
    "maksettava yhteensä", "maksettava summa", "maksettava", "yhteensä maksettava",
    // Danish
    "at betale", "beløb at betale", "i alt at betale", "total at betale",
    // Norwegian
    "å betale", "beløp å betale", "totalt å betale", "sum å betale",
    // Dutch
    "te betalen", "totaal te betalen", "te betalen bedrag",
    // French
    "montant à payer", "net à payer", "total à payer", "montant dû",
    // Italian
    "totale da pagare", "importo da pagare", "netto a pagare",
    // Spanish
    "importe a pagar", "total a pagar", "importe total",
    // Portuguese
    "valor a pagar", "total a pagar", "valor total",
    // Russian
    "итого к оплате", "сумма к оплате", "к оплате", "всего к оплате",
];

/// Labels of a total that say what it is (with VAT, the whole, what was
/// paid): the last one counts, before any of [`AMOUNT_WEAK`].
pub const AMOUNT_TOTAL: &[&str] = &[
    // Swedish
    "totalt belopp", "total belopp", "totalbelopp", "slutsumma", "betalt belopp", "kvittosumma", "totalt inkl. moms", "total inkl. moms",
    "summa inkl. moms", "totalt inkl moms", "total inkl moms", "summa inkl moms",
    // English
    "total amount", "invoice total", "grand total", "amount paid", "total paid", "total incl. vat", "total including vat",
    // German
    "gesamtsumme", "endbetrag", "bruttobetrag",
    // Finnish, Danish, Norwegian, Dutch
    "loppusumma", "totalbeløb", "totalbeløp", "totaalbedrag",
    // French, Italian
    "montant total", "totale fattura",
];

/// Weaker labels of the amount (a total): the last one in the text counts,
/// and only with the amount right after it.
pub const AMOUNT_WEAK: &[&str] = &["totalt", "summa", "total", "gesamt", "summe", "yhteensä", "i alt", "totaal", "totale", "итого", "всего"];

/// Words right after an amount's label that make it some other sum: one
/// without VAT, or the VAT itself (`Totalt exkl. moms`, `Total ex. moms`,
/// `Summa moms`, `Total net`, `Gesamt netto`, `Total HT`).
pub const NOT_TO_PAY: &[&str] = &[
    // Swedish
    "ex", "ex.", "exkl", "exkl.", "exklusive", "utan", "före", "moms", "momsen", "momsbelopp", "netto",
    // English
    "excl", "excl.", "exc.", "excluding", "exclusive", "net", "vat", "tax", "taxes",
    // German
    "ohne", "mwst", "mwst.", "ust", "ust.",
    // Finnish
    "alv", "veroton",
    // Danish, Norwegian
    "ekskl", "ekskl.", "eks", "eks.", "mva",
    // Dutch
    "btw",
    // French, Italian, Spanish, Portuguese
    "hors", "ht", "h.t.", "tva", "sans", "senza", "iva", "imponibile", "sin", "sem",
    // Russian
    "без", "ндс",
];

/// Labels of an OCR number (a Swedish payment reference with a check digit).
pub const OCR: &[&str] = &[
    "ocr-nummer", "ocr-nr", "ocrnummer", "ocr nummer", "ocr-referens", "ocr", "ocr/fakturanummer", "ocr/fakturanr", "ocr/referensnummer",
    "ocr/referensnr", "ocr betalningsref",
];

/// Labels of a payment reference of other kinds.
pub const REFERENCE: &[&str] = &[
    "betalningsreferens", "betalningsref", "referensnummer", "payment reference", "reference number", "verwendungszweck", "zahlungsreferenz",
    "viitenumero", "viite", "kid-nummer", "kid", "betalingsreference", "betalingsreferanse", "betalingskenmerk", "betaalkenmerk",
    "référence de paiement", "référence du paiement", "riferimento di pagamento", "referencia de pago", "referência de pagamento",
    "платёжная ссылка", "номер для оплаты",
];

/// Labels of the payee.
pub const PAYEE: &[&str] = &[
    "betalningsmottagare", "payee", "beneficiary", "zahlungsempfänger", "maksunsaaja", "saaja", "betalingsmodtager",
    "betalingsmottaker", "begunstigde", "bénéficiaire", "beneficiario", "beneficiário", "получатель платежа", "получатель",
];

/// Labels of a Bankgiro number.
pub const BANKGIRO: &[&str] = &["bankgironummer", "bankgironr", "bankgiro nr", "bankgirokonto", "bankgiro", "bankgirot", "bg-nr", "bg nr", "bg"];

/// Labels of a PlusGiro number.
pub const PLUSGIRO: &[&str] = &[
    "plusgironummer", "plusgiro nr", "plusgirokonto", "plusgiro", "postgironummer", "postgirokonto", "postgiro", "pg-nr", "pg nr", "pg",
];

/// Labels of a BIC (SWIFT code).
pub const BIC: &[&str] = &["bic/swift", "swift/bic", "bic", "swift", "swift-kod", "swift code"];

/// Words between a label and its value that are passed over (`OCR-nummer:`,
/// `Bankgiro nr`, `Due date (dd.mm.yyyy)` is not, its value is not after it).
pub const FILLER: &[&str] = &[
    "nr", "nr.", "no", "no.", "number", "nummer", "nro", "n°", "№", "(sek)", "(eur)",
    // Including VAT, also as OCR reads it (`ink. moms`).
    "inkl. moms", "inkl moms", "ink. moms", "ink moms", "incl. vat", "incl vat", "including vat", "inkl. mva", "inkl. mwst.", "inkl. mwst",
];

/// Document type names that make a file an invoice (lower case): its
/// payment details are read when its text is.
pub const INVOICE_TYPES: &[&str] = &[
    "invoice", "invoices", "bill", "bills", "faktura", "fakturor", "fakturaer", "rechnung", "rechnungen", "lasku", "laskut", "factuur",
    "facturen", "facture", "factures", "fattura", "fatture", "factura", "facturas", "fatura", "faturas", "счёт", "счет", "счета",
];

/// The fields the payment details are written to, by role.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    Due,
    Amount,
    Account,
    Reference,
    Payee,
}

impl Role {

    /// Its key where the field ids are kept.
    pub fn key(self) -> &'static str {
        match self {
            Role::Due => "due",
            Role::Amount => "amount",
            Role::Account => "account",
            Role::Reference => "reference",
            Role::Payee => "payee",
        }
    }

    /// The kind of field it is.
    pub fn kind(self) -> &'static str {
        match self {
            Role::Due => "date",
            Role::Amount => "monetary",
            _ => "string",
        }
    }

    /// The name a new field gets, in the user's language (English when Rave
    /// has no such language).
    pub fn name(self, lang: &str) -> &'static str {
        let names = FIELD_NAMES.iter().find(|(l, _)| *l == lang).unwrap_or(&FIELD_NAMES[0]).1;
        names[self as usize]
    }
}

/// Field names by interface language: due date, amount to pay, payment
/// account, payment reference, payee.
const FIELD_NAMES: &[(&str, [&str; 5])] = &[
    ("en", ["Due date", "Amount to pay", "Payment account", "Payment reference", "Payee"]),
    ("sv", ["Förfallodatum", "Att betala", "Betalkonto", "Betalningsreferens", "Betalningsmottagare"]),
    ("da", ["Forfaldsdato", "Beløb at betale", "Betalingskonto", "Betalingsreference", "Betalingsmodtager"]),
    ("de", ["Fälligkeitsdatum", "Zu zahlender Betrag", "Zahlungskonto", "Zahlungsreferenz", "Zahlungsempfänger"]),
    ("es", ["Fecha de vencimiento", "Importe a pagar", "Cuenta de pago", "Referencia de pago", "Beneficiario"]),
    ("fi", ["Eräpäivä", "Maksettava summa", "Maksutili", "Maksuviite", "Maksunsaaja"]),
    ("fr", ["Date d'échéance", "Montant à payer", "Compte de paiement", "Référence de paiement", "Bénéficiaire"]),
    ("it", ["Data di scadenza", "Importo da pagare", "Conto di pagamento", "Riferimento di pagamento", "Beneficiario"]),
    ("nb", ["Forfallsdato", "Beløp å betale", "Betalingskonto", "Betalingsreferanse", "Betalingsmottaker"]),
    ("nl", ["Vervaldatum", "Te betalen bedrag", "Betaalrekening", "Betalingskenmerk", "Begunstigde"]),
    ("pt", ["Data de vencimento", "Valor a pagar", "Conta de pagamento", "Referência de pagamento", "Beneficiário"]),
    ("ru", ["Срок оплаты", "Сумма к оплате", "Счёт для оплаты", "Платёжная ссылка", "Получатель платежа"]),
];

/// Whether a document type of this name is an invoice.
pub fn is_invoice_type(name: &str) -> bool {
    let n = name.trim().to_lowercase();
    INVOICE_TYPES.contains(&n.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_in_every_language() {
        assert_eq!(FIELD_NAMES.len(), 12);
        for (lang, names) in FIELD_NAMES {
            assert!(names.iter().all(|n| !n.is_empty() && n.chars().count() <= 128), "{lang}");
        }
        assert_eq!(Role::Due.name("sv"), "Förfallodatum");
        assert_eq!(Role::Payee.name("xx"), "Payee");
        assert!(is_invoice_type(" Faktura ") && is_invoice_type("INVOICE") && is_invoice_type("Rechnung") && !is_invoice_type("Receipt"));
    }

    #[test]
    fn labels_are_lower_case() {
        for list in [DUE, AMOUNT, AMOUNT_TOTAL, AMOUNT_WEAK, NOT_TO_PAY, OCR, REFERENCE, PAYEE, BANKGIRO, PLUSGIRO, BIC, INVOICE_TYPES] {
            for w in list {
                assert_eq!(*w, w.to_lowercase(), "{w}");
            }
        }
    }
}
