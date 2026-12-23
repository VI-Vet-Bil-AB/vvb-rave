/** Document fields of Files: the server's types (backend files/docs, routes/files_docs.rs), in one place. */
export type { DocType } from "./generated/DocType";
export type { DocCorrespondent } from "./generated/DocCorrespondent";
export type { DocFieldDef } from "./generated/DocFieldDef";
export type { DocLists } from "./generated/DocLists";
export type { DocSummary } from "./generated/DocSummary";
export type { DocFieldValue } from "./generated/DocFieldValue";
export type { DocNote } from "./generated/DocNote";
export type { FileDocument } from "./generated/FileDocument";
export type { DocChange } from "./generated/DocChange";
export type { DocFieldChange } from "./generated/DocFieldChange";
export type { DocFieldBody } from "./generated/DocFieldBody";
export type { DocFieldPatch } from "./generated/DocFieldPatch";
export type { DocBulkBody } from "./generated/DocBulkBody";
export type { DocBulkResponse } from "./generated/DocBulkResponse";
export type { NextAsnResponse } from "./generated/NextAsnResponse";
export type { DocRule } from "./generated/DocRule";
export type { DocRuleBody } from "./generated/DocRuleBody";
export type { DocRuleCondition } from "./generated/DocRuleCondition";
export type { DocRuleAction } from "./generated/DocRuleAction";
export type { DocRulesResponse } from "./generated/DocRulesResponse";
export type { PaymentDetails } from "./generated/PaymentDetails";
export type { PaymentItem } from "./generated/PaymentItem";

/** The kinds of custom field. */
export const DOC_FIELD_KINDS = ["string", "number", "monetary", "date", "boolean", "url", "select"] as const;
export type DocFieldKind = (typeof DOC_FIELD_KINDS)[number];
