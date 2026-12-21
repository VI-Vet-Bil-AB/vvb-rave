import { describe, expect, it } from "vitest";
import { decodeSnippet, detectSnippetType, isEmailFile, isSnippetFile, looksLikeHtmlDocument, SNIPPET_TYPES, snippetFile, snippetLanguage } from "../chatSnippet";

const type = (id: string) => SNIPPET_TYPES.find((t) => t.id === id)!;

describe("chat snippets", () => {
  it("guesses JSON, scripts, XML, HTML and diffs, else plain text", () => {
    expect(detectSnippetType('{"a": [1, 2]}').id).toBe("json");
    expect(detectSnippetType("{ not json").id).toBe("text");
    expect(detectSnippetType("#!/usr/bin/env python3\nprint(1)").id).toBe("python");
    expect(detectSnippetType("#!/bin/bash\necho hi").id).toBe("shell");
    expect(detectSnippetType('<?xml version="1.0"?><a/>').id).toBe("xml");
    expect(detectSnippetType("<!DOCTYPE html><html></html>").id).toBe("html");
    expect(detectSnippetType("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b").id).toBe("diff");
    expect(detectSnippetType("just some words").id).toBe("text");
  });

  it("names the file after the title and type, as text", async () => {
    const auto = snippetFile("", '{"ok": true}', "auto");
    expect(auto.name).toBe("snippet.json");
    expect(auto.type).toBe("text/plain");
    expect(await auto.text()).toBe('{"ok": true}');
    expect(snippetFile("deploy log", "x", type("log")).name).toBe("deploy log.log");
    expect(snippetFile("main.rs", "fn main() {}", type("rust")).name).toBe("main.rs");
    // A title with an extension of text keeps it when the type is detected.
    expect(snippetFile("config.toml", "a = 1", "auto").name).toBe("config.toml");
    expect(snippetFile("v1.2 notes", "hello", "auto").name).toBe("v1.2 notes.txt");
    // No paths or odd characters in the name.
    expect(snippetFile("../etc/pass:wd", "x", type("text")).name).toBe("-etc-pass-wd.txt");
  });

  it("shows text files in place by type or name, never big ones", () => {
    expect(isSnippetFile("text/plain", "snippet.txt", 120)).toBe(true);
    expect(isSnippetFile("application/json", "a.json", null)).toBe(true);
    expect(isSnippetFile("application/octet-stream", "main.py", 300)).toBe(true);
    expect(isSnippetFile(null, "Dockerfile", 300)).toBe(true);
    expect(isSnippetFile("application/octet-stream", "photo.bin", 300)).toBe(false);
    expect(isSnippetFile("application/pdf", "report.pdf", 300)).toBe(false);
    expect(isSnippetFile("text/plain", "huge.log", 300 * 1024)).toBe(false);
    expect(snippetLanguage("main.rs")).toBe("Rust");
    expect(snippetLanguage("notes.txt")).toBeNull();
  });

  it("reads UTF-8 text and refuses binary", () => {
    const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
    expect(decodeSnippet(enc("﻿å\r\nä\rö"))).toBe("å\nä\nö");
    expect(decodeSnippet(new Uint8Array([0xff, 0xfe, 0x00, 0x41]).buffer)).toBeNull();
    expect(decodeSnippet(enc("a\u0000b"))).toBeNull();
  });
});

describe("emails posted to a channel (#191)", () => {
  const mail = '<!DOCTYPE html>\n<html><head><title>ALARM</title></head><body><p>High CPU on web-1</p></body></html>';

  it("takes a text/html file for an email, whatever its name", () => {
    expect(isEmailFile("text/html", "ALARM: \"High CPU\" in EU (Ireland)")).toBe(true);
    expect(isEmailFile("text/html; charset=utf-8", "Weekly report")).toBe(true);
    expect(isEmailFile("application/xhtml+xml", "page.xhtml")).toBe(true);
    expect(isEmailFile("text/html", null)).toBe(true);
  });

  it("takes a whole HTML document for an email when its type does not say so", () => {
    expect(isEmailFile("application/octet-stream", "ALARM: High CPU", mail)).toBe(true);
    expect(isEmailFile(null, "Your invoice", mail)).toBe(true);
    expect(isEmailFile("text/plain", "Welcome", "\uFEFF  <!-- generated -->\n<html lang=\"en\"><body>Hi Alex</body></html>")).toBe(true);
    // Not fetched yet: only the type counts.
    expect(isEmailFile("application/octet-stream", "ALARM: High CPU")).toBe(false);
  });

  it("leaves code, HTML fragments and files named as code as snippets", () => {
    expect(isEmailFile("text/plain", "snippet.html", mail)).toBe(false);
    expect(isEmailFile("text/plain", "index.htm", mail)).toBe(false);
    expect(isEmailFile("text/plain", "notes.txt", mail)).toBe(false);
    expect(isEmailFile("text/plain", "snippet", '<div class="card">\n  <p>Hi</p>\n</div>\n')).toBe(false);
    expect(isEmailFile("text/plain", "snippet", "<?xml version=\"1.0\"?>\n<config/>\n")).toBe(false);
    expect(isEmailFile("application/javascript", "main", 'const html = "<html>";\n')).toBe(false);
    expect(isEmailFile("text/x-python", "deploy", "def f():\n    return '<!DOCTYPE html>'\n")).toBe(false);
    expect(isEmailFile("text/markdown", "README", "# Title\n\n<html> is a tag.\n")).toBe(false);
  });

  it("sniffs only the start of the text", () => {
    expect(looksLikeHtmlDocument("<!doctype html><title>x</title>")).toBe(true);
    expect(looksLikeHtmlDocument("<HTML>\n<body></body></HTML>")).toBe(true);
    expect(looksLikeHtmlDocument("<html5-player></html5-player>")).toBe(false);
    expect(looksLikeHtmlDocument("Hello\n<!DOCTYPE html>")).toBe(false);
  });
});
