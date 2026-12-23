//! Document fields through the router (`routes::files_docs`): the lists,
//! a file's fields, notes and ASN, bulk changes, the search operators and
//! the date sort, rules and the date read on new files.

use super::*;
use serde_json::json;

async fn upload_one(e: &Env, query: &str, name: &str, bytes: &[u8]) -> i64 {
    let (status, body) = e.upload(query, &[("file", Some(name), bytes)]).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["files"][0]["id"].as_i64().unwrap()
}

async fn ok(e: &Env, method: &str, uri: &str, body: Option<serde_json::Value>) -> serde_json::Value {
    let (status, v) = e.json(method, uri, body).await;
    assert!(status.is_success(), "{method} {uri}: {status} {v}");
    v
}

fn id_named(list: &serde_json::Value, name: &str) -> i64 {
    list.as_array().unwrap().iter().find(|t| t["name"] == name).unwrap()["id"].as_i64().unwrap()
}

#[tokio::test]
async fn lists_are_managed_and_checked() {
    let e = env(|_| {});
    let l = ok(&e, "GET", "/api/files/document-fields", None).await;
    assert_eq!(l, json!({ "types": [], "correspondents": [], "fields": [] }));
    let l = ok(&e, "POST", "/api/files/document-fields/types", Some(json!({ "name": "Invoice" }))).await;
    let invoice = id_named(&l["types"], "Invoice");
    let (status, body) = e.json("POST", "/api/files/document-fields/types", Some(json!({ "name": "invoice" }))).await;
    assert_eq!((status, code(&body)), (StatusCode::CONFLICT, "DOC_NAME_TAKEN"));
    let (status, body) = e.json("POST", "/api/files/document-fields/colours", Some(json!({ "name": "Red" }))).await;
    assert_eq!((status, code(&body)), (StatusCode::NOT_FOUND, "DOC_NOT_FOUND"));
    let l = ok(&e, "PATCH", &format!("/api/files/document-fields/types/{invoice}"), Some(json!({ "name": "Faktura" }))).await;
    assert_eq!(l["types"][0]["name"], "Faktura");
    ok(&e, "POST", "/api/files/document-fields/correspondents", Some(json!({ "name": "Example Energy" }))).await;
    let l = ok(&e, "POST", "/api/files/document-fields/fields", Some(json!({ "name": "Status", "kind": "select", "options": ["Open", "Paid"] }))).await;
    let status_field = id_named(&l["fields"], "Status");
    let (status, body) = e.json("POST", "/api/files/document-fields/fields", Some(json!({ "name": "Colour", "kind": "colour" }))).await;
    assert_eq!((status, code(&body)), (StatusCode::BAD_REQUEST, "DOC_INVALID"));
    let l = ok(&e, "PATCH", &format!("/api/files/document-fields/fields/{status_field}"), Some(json!({ "options": ["Open", "Paid", "Disputed"] }))).await;
    assert_eq!(l["fields"][0]["options"], json!(["Open", "Paid", "Disputed"]));
    let l = ok(&e, "DELETE", &format!("/api/files/document-fields/fields/{status_field}"), None).await;
    assert_eq!(l["fields"], json!([]));
    let l = ok(&e, "DELETE", &format!("/api/files/document-fields/types/{invoice}"), None).await;
    assert_eq!(l["types"], json!([]));
    let (status, _) = e.json("DELETE", &format!("/api/files/document-fields/types/{invoice}"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let e = env(|c| c.files_enabled = false);
    let (status, body) = e.json("GET", "/api/files/document-fields", None).await;
    assert_eq!((status, code(&body)), (StatusCode::NOT_FOUND, "FILES_DISABLED"));
}

#[tokio::test]
async fn a_files_fields_notes_and_asn_and_the_list_shows_them() {
    let e = env(|_| {});
    let a = upload_one(&e, "", "a.pdf", b"%PDF-1.4 a").await;
    let b = upload_one(&e, "", "b.pdf", b"%PDF-1.4 b").await;
    let c = upload_one(&e, "", "c.pdf", b"%PDF-1.4 c").await;
    let l = ok(&e, "POST", "/api/files/document-fields/types", Some(json!({ "name": "Invoice" }))).await;
    let invoice = id_named(&l["types"], "Invoice");
    let l = ok(&e, "POST", "/api/files/document-fields/fields", Some(json!({ "name": "Amount", "kind": "monetary", "currency": "SEK" }))).await;
    let amount = id_named(&l["fields"], "Amount");

    let empty = ok(&e, "GET", &format!("/api/files/{a}/document"), None).await;
    assert_eq!((empty["date"].clone(), empty["fields"].clone(), empty["notes"].clone()), (json!(null), json!([]), json!([])));
    let d = ok(
        &e,
        "PATCH",
        &format!("/api/files/{a}/document"),
        Some(json!({ "date": "2026-11-28", "correspondent": "Example Energy", "type_id": invoice, "asn": 1, "fields": [{ "field_id": amount, "value": "1 250,50" }] })),
    )
    .await;
    assert_eq!((d["date"].as_str(), d["correspondent"].as_str(), d["doc_type"].as_str(), d["asn"].as_i64()), (Some("2026-11-28"), Some("Example Energy"), Some("Invoice"), Some(1)));
    assert_eq!((d["fields"][0]["value"].as_str(), d["fields"][0]["currency"].as_str()), (Some("1250.50"), Some("SEK")));
    let (status, body) = e.json("PATCH", &format!("/api/files/{a}/document"), Some(json!({ "date": "28/11/2026" }))).await;
    assert_eq!((status, code(&body)), (StatusCode::BAD_REQUEST, "DOC_INVALID"));
    let (status, body) = e.json("PATCH", &format!("/api/files/{b}/document"), Some(json!({ "asn": 1 }))).await;
    assert_eq!((status, code(&body), body["error"]["detail"].as_str()), (StatusCode::CONFLICT, "DOC_ASN_TAKEN", Some("a.pdf")));
    assert_eq!(ok(&e, "GET", "/api/files/document-fields/next-asn", None).await["asn"], 2);
    // A bad value changes nothing (one transaction).
    let (status, _) = e.json("PATCH", &format!("/api/files/{a}/document"), Some(json!({ "asn": 3, "fields": [{ "field_id": amount, "value": "lots" }] }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(ok(&e, "GET", &format!("/api/files/{a}/document"), None).await["asn"], 1);
    // null clears; absent stays.
    let d = ok(&e, "PATCH", &format!("/api/files/{a}/document"), Some(json!({ "asn": null }))).await;
    assert_eq!((d["asn"].clone(), d["doc_type"].as_str()), (json!(null), Some("Invoice")));

    // Notes.
    let d = ok(&e, "POST", &format!("/api/files/{a}/notes"), Some(json!({ "body": "Paid by card" }))).await;
    assert_eq!((d["notes"][0]["body"].as_str(), d["notes"][0]["author"].as_str()), (Some("Paid by card"), Some(USER)));
    let note = d["notes"][0]["id"].as_i64().unwrap();
    let d = ok(&e, "DELETE", &format!("/api/files/{a}/notes/{note}"), None).await;
    assert_eq!(d["notes"], json!([]));

    // Bulk: a type and a correspondent on several (folders left out).
    let folder = ok(&e, "POST", "/api/files/folders", Some(json!({ "name": "Bills" }))).await["id"].as_i64().unwrap();
    let r = ok(&e, "POST", "/api/files/documents/bulk", Some(json!({ "ids": [b, c, folder], "type_id": invoice, "correspondent": "Example Bank" }))).await;
    assert_eq!(r["updated"], 2);
    let (status, _) = e.json("POST", "/api/files/documents/bulk", Some(json!({ "ids": [b, c], "asn": 5 }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "an ASN is per file");

    // The list carries the summary; the date sort uses the document date.
    ok(&e, "PATCH", &format!("/api/files/{b}/document"), Some(json!({ "date": "2025-01-01" }))).await;
    let list = ok(&e, "GET", "/api/files?sort=date", None).await;
    let items = list["items"].as_array().unwrap();
    let order: Vec<&str> = items.iter().map(|i| i["name"].as_str().unwrap()).collect();
    assert_eq!(order, ["Bills", "b.pdf", "a.pdf", "c.pdf"], "folders first, then by document date (c: today)");
    let b_item = items.iter().find(|i| i["name"] == "b.pdf").unwrap();
    assert_eq!((b_item["document"]["doc_type"].as_str(), b_item["document"]["correspondent"].as_str()), (Some("Invoice"), Some("Example Bank")));
    assert!(items.iter().find(|i| i["name"] == "Bills").unwrap().get("document").is_none());

    // Search operators.
    for (q, want) in [
        ("type:invoice", vec!["a.pdf", "b.pdf", "c.pdf"]),
        ("correspondent:bank", vec!["b.pdf", "c.pdf"]),
        ("correspondent:\"example energy\"", vec!["a.pdf"]),
        ("field:amount:>1000", vec!["a.pdf"]),
        ("amount>1000", vec!["a.pdf"]),
        ("date:2026-11", vec!["a.pdf"]),
        ("before:2026 type:invoice", vec!["b.pdf"]),
        ("type:pdf", vec!["a.pdf", "b.pdf", "c.pdf"]),
    ] {
        let mut got = names(&e.search(q).await);
        got.sort();
        assert_eq!(got, want, "{q}");
    }
    ok(&e, "PATCH", &format!("/api/files/{c}/document"), Some(json!({ "asn": 7 }))).await;
    assert_eq!(names(&e.search("asn:7").await), ["c.pdf"]);
    // Without a document date, the date operators use the date the file
    // last changed, as the Date sort does (not when it was uploaded).
    let old = upload_one(&e, "", "old.txt", b"old").await;
    e.db().execute("UPDATE files SET created_at = strftime('%s', 'now'), modified_at = 1577836800 WHERE id = ?1", [old]).unwrap();
    assert_eq!(names(&e.search("before:2021-01-01").await), ["old.txt"]);
    assert!(names(&e.search("after:2021-01-01 old").await).is_empty());

    // Folders have no document.
    let (status, _) = e.json("GET", &format!("/api/files/{folder}/document"), None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn new_files_get_their_date_from_the_text_and_the_rules_run_once() {
    let e = env(|_| {});
    let inbox = ok(&e, "POST", "/api/files/folders", Some(json!({ "name": "Scans" }))).await["id"].as_i64().unwrap();
    let bills = ok(&e, "POST", "/api/files/folders", Some(json!({ "name": "Bills" }))).await["id"].as_i64().unwrap();
    let l = ok(&e, "POST", "/api/files/document-fields/types", Some(json!({ "name": "Invoice" }))).await;
    let invoice = id_named(&l["types"], "Invoice");
    let l = ok(&e, "POST", "/api/files/document-fields/correspondents", Some(json!({ "name": "Example Energy" }))).await;
    let energy = id_named(&l["correspondents"], "Example Energy");
    let (status, body) = e.json("POST", "/api/files/document-rules", Some(json!({ "name": "Bad", "conditions": [], "actions": [] }))).await;
    assert_eq!((status, code(&body)), (StatusCode::BAD_REQUEST, "DOC_INVALID"));
    let rule = ok(
        &e,
        "POST",
        "/api/files/document-rules",
        Some(json!({
            "name": "Energy bills",
            "conditions": [{ "kind": "folder", "folder_id": inbox }, { "kind": "text", "value": "Example Energy" }],
            "actions": [{ "kind": "type", "id": invoice }, { "kind": "correspondent", "id": energy }, { "kind": "move", "id": bills }]
        })),
    )
    .await;
    assert_eq!(ok(&e, "GET", "/api/files/document-rules", None).await["rules"][0]["name"], "Energy bills");

    let bill = upload_one(&e, &format!("?parent={inbox}"), "bill.txt", "Example Energy AB\nFaktura\nFakturadatum 2026-11-28\nFörfallodatum 2026-12-28\n".as_bytes()).await;
    let other = upload_one(&e, &format!("?parent={inbox}"), "letter.txt", "Hej!\nStockholm den 3 mars 2025\nMed vänlig hälsning".as_bytes()).await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{bill}/document"), None).await;
    assert_eq!((d["date"].as_str(), d["date_auto"].as_bool(), d["doc_type"].as_str(), d["correspondent"].as_str()), (Some("2026-11-28"), Some(true), Some("Invoice"), Some("Example Energy")));
    let f = ok(&e, "GET", &format!("/api/files/{bill}"), None).await;
    assert_eq!(f["file"]["parent_id"], bills, "moved by the rule");
    let d = ok(&e, "GET", &format!("/api/files/{other}/document"), None).await;
    assert_eq!((d["date"].as_str(), d["doc_type"].clone()), (Some("2025-03-03"), json!(null)));

    // Once: a change by hand stays, also after the next reconcile.
    ok(&e, "PATCH", &format!("/api/files/{bill}/document"), Some(json!({ "date": null, "type_id": null }))).await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{bill}/document"), None).await;
    assert_eq!((d["date"].clone(), d["doc_type"].clone()), (json!(null), json!(null)));
    // Read again on request.
    let d = ok(&e, "POST", &format!("/api/files/{bill}/document/read-date"), None).await;
    assert_eq!(d["date"], "2026-11-28");
    let empty = upload_one(&e, "", "empty.txt", b"nothing here").await;
    e.settle().await;
    let (status, body) = e.json("POST", &format!("/api/files/{empty}/document/read-date"), None).await;
    assert_eq!((status, code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "DOC_NO_DATE"));

    let id = rule["id"].as_i64().unwrap();
    let r = ok(&e, "PUT", &format!("/api/files/document-rules/{id}"), Some(json!({ "name": "Off", "enabled": false, "conditions": [{ "kind": "name", "value": "x" }], "actions": [{ "kind": "type", "id": invoice }] }))).await;
    assert_eq!((r["name"].as_str(), r["enabled"].as_bool()), (Some("Off"), Some(false)));
    let r = ok(&e, "DELETE", &format!("/api/files/document-rules/{id}"), None).await;
    assert_eq!(r["rules"], json!([]));
}

#[tokio::test]
async fn invoices_get_their_payment_details_and_the_button_reads_them_again() {
    let e = env(|_| {});
    let l = ok(&e, "POST", "/api/files/document-fields/types", Some(json!({ "name": "Invoice" }))).await;
    let invoice = id_named(&l["types"], "Invoice");
    ok(
        &e,
        "POST",
        "/api/files/document-rules",
        Some(json!({ "name": "Bills", "conditions": [{ "kind": "text", "value": "Faktura" }], "actions": [{ "kind": "type", "id": invoice }] })),
    )
    .await;
    let text = "Example Energi AB\nFaktura\nFörfallodatum 2026-12-28\nAtt betala 1 250,00 kr\nBankgiro 5050-5056\nOCR 1234567890128\n";
    let bill = upload_one(&e, "", "bill.txt", text.as_bytes()).await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{bill}/document"), None).await;
    let field = |d: &serde_json::Value, name: &str| d["fields"].as_array().unwrap().iter().find(|f| f["name"] == name).map(|f| f["value"].as_str().unwrap().to_string());
    assert_eq!(field(&d, "Due date").as_deref(), Some("2026-12-28"));
    assert_eq!(field(&d, "Amount to pay").as_deref(), Some("1250.00"));
    assert_eq!(field(&d, "Payment account").as_deref(), Some("Bankgiro 5050-5056"));
    assert_eq!(field(&d, "Payment reference").as_deref(), Some("1234567890128"));
    assert_eq!(d["payment_auto"].as_array().unwrap().len(), 4);
    assert_eq!(d["correspondent"], json!(null), "the correspondent is not touched");

    // The user's amount stays when it is read again.
    let amount = d["fields"].as_array().unwrap().iter().find(|f| f["name"] == "Amount to pay").unwrap()["field_id"].as_i64().unwrap();
    ok(&e, "PATCH", &format!("/api/files/{bill}/document"), Some(json!({ "fields": [{ "field_id": amount, "value": "1200" }] }))).await;
    let d = ok(&e, "POST", &format!("/api/files/{bill}/document/read-payment"), Some(json!({ "lang": "sv" }))).await;
    assert_eq!(field(&d, "Amount to pay").as_deref(), Some("1200.00"));
    assert_eq!(d["payment_auto"].as_array().unwrap().len(), 3);

    // A deleted field comes back with the button, named in the language shown.
    let due = d["fields"].as_array().unwrap().iter().find(|f| f["name"] == "Due date").unwrap()["field_id"].as_i64().unwrap();
    ok(&e, "DELETE", &format!("/api/files/document-fields/fields/{due}"), None).await;
    let d = ok(&e, "POST", &format!("/api/files/{bill}/document/read-payment"), Some(json!({ "lang": "sv" }))).await;
    assert_eq!(field(&d, "Förfallodatum").as_deref(), Some("2026-12-28"));

    // Not an invoice: nothing read by itself; nothing to read: 422.
    let letter = upload_one(&e, "", "letter.txt", b"Hej!\nAtt betala 99,00 kr").await;
    let empty = upload_one(&e, "", "empty.txt", b"nothing here").await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{letter}/document"), None).await;
    assert_eq!(d["fields"], json!([]));
    let (status, body) = e.json("POST", &format!("/api/files/{empty}/document/read-payment"), Some(json!({}))).await;
    assert_eq!((status, code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "DOC_NO_PAYMENT"));
}

#[tokio::test]
async fn the_payment_section_shows_what_is_found_and_strong_details_are_written_for_any_file() {
    let e = env(|_| {});
    let field = |d: &serde_json::Value, name: &str| d["fields"].as_array().unwrap().iter().find(|f| f["name"] == name).map(|f| f["value"].as_str().unwrap().to_string());
    // Strong (a checked account and an amount) in a file of no type: written.
    let statement = upload_one(&e, "", "statement.txt", "Example Energi AB\nAtt betala 250,00 kr\nBankgiro 5050-5056\nOCR 1234567890128\n".as_bytes()).await;
    // Weak (an amount alone): only shown.
    let letter = upload_one(&e, "", "letter.txt", b"Hej!\nAtt betala 99,00 kr").await;
    let empty = upload_one(&e, "", "empty.txt", b"nothing here").await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{statement}/document"), None).await;
    assert_eq!(field(&d, "Payment account").as_deref(), Some("Bankgiro 5050-5056"));
    assert_eq!(field(&d, "Amount to pay").as_deref(), Some("250.00"));
    let p = ok(&e, "GET", &format!("/api/files/{statement}/document/payment"), None).await;
    assert_eq!(p["file_id"], statement);
    assert_eq!(p["strong"], true);
    let items = p["items"].as_array().unwrap();
    let roles: Vec<&str> = items.iter().map(|i| i["role"].as_str().unwrap()).collect();
    assert_eq!(roles, ["amount", "account", "reference"]);
    assert_eq!((items[1]["copy"].as_str(), items[1]["kind"].as_str(), items[1]["source"].as_str()), (Some("5050-5056"), Some("bankgiro"), Some("text")));
    assert!(items.iter().all(|i| i["saved"] == true));

    let d = ok(&e, "GET", &format!("/api/files/{letter}/document"), None).await;
    assert_eq!(d["fields"], json!([]));
    let p = ok(&e, "GET", &format!("/api/files/{letter}/document/payment"), None).await;
    assert_eq!((p["strong"].as_bool(), p["items"][0]["role"].as_str(), p["items"][0]["saved"].as_bool()), (Some(false), Some("amount"), Some(false)));
    // Saved on request (the section's Save to fields).
    ok(&e, "POST", &format!("/api/files/{letter}/document/read-payment"), Some(json!({ "lang": "en" }))).await;
    let p = ok(&e, "GET", &format!("/api/files/{letter}/document/payment"), None).await;
    assert_eq!(p["items"][0]["saved"], true);

    // Nothing found: an empty list.
    let p = ok(&e, "GET", &format!("/api/files/{empty}/document/payment"), None).await;
    assert_eq!(p, json!({ "file_id": empty, "items": [], "strong": false }));

    // Files read before (nothing kept for them): read when first asked, and
    // kept; nothing written.
    e.db().execute("DELETE FROM user_meta WHERE key LIKE 'files.payment%'", []).unwrap();
    e.db().execute("DELETE FROM file_field_values WHERE file_id = ?1", [statement]).unwrap();
    let p = ok(&e, "GET", &format!("/api/files/{statement}/document/payment"), None).await;
    assert_eq!((p["items"].as_array().unwrap().len(), p["items"][0]["saved"].as_bool()), (3, Some(false)));
    let kept: i64 = e.db().query_row("SELECT COUNT(*) FROM user_meta WHERE key = ?1", [format!("files.payment_found.{statement}")], |r| r.get(0)).unwrap();
    assert_eq!(kept, 1);
    assert_eq!(ok(&e, "GET", &format!("/api/files/{statement}/document"), None).await["fields"], json!([]));

    // A folder: not a document.
    let folder = ok(&e, "POST", "/api/files/folders", Some(json!({ "name": "Bills" }))).await["id"].as_i64().unwrap();
    let (status, _) = e.json("GET", &format!("/api/files/{folder}/document/payment"), None).await;
    assert!(status.is_client_error(), "{status}");
}

#[tokio::test]
async fn a_rule_sets_a_field_from_the_text_and_its_expression_is_checked() {
    let e = env(|_| {});
    let l = ok(&e, "POST", "/api/files/document-fields/fields", Some(json!({ "name": "Customer no", "kind": "string" }))).await;
    let customer = id_named(&l["fields"], "Customer no");
    let rule = |re: &str| json!({ "name": "Customer", "conditions": [{ "kind": "text", "value": "Kundnummer" }], "actions": [{ "kind": "field_text", "id": customer, "value": re }] });
    let (status, body) = e.json("POST", "/api/files/document-rules", Some(rule(r"Kundnummer:?\s*\d+"))).await;
    assert_eq!((status, code(&body)), (StatusCode::BAD_REQUEST, "DOC_REGEX_GROUP"));
    let (status, body) = e.json("POST", "/api/files/document-rules", Some(rule(r"Kundnummer:?\s*(\d+"))).await;
    assert_eq!((status, code(&body)), (StatusCode::BAD_REQUEST, "DOC_REGEX_INVALID"));
    ok(&e, "POST", "/api/files/document-rules", Some(rule(r"Kundnummer:?\s*(\d+)"))).await;
    let f = upload_one(&e, "", "bill.txt", b"Kundnummer: 445566\nTack").await;
    e.settle().await;
    let d = ok(&e, "GET", &format!("/api/files/{f}/document"), None).await;
    assert_eq!(d["fields"][0]["value"], "445566");
}
