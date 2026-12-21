import { describe, expect, it, vi } from "vitest";
import { colourCodeIn, highlightTokens, knownLanguage, languageOfFile, loadHighlighter, tokenLines } from "../syntax";

describe("syntax colours", () => {
  it("colours a known language or alias, never plain text, logs or Mermaid", async () => {
    const hl = await loadHighlighter();
    expect(knownLanguage(hl, "rs")).toBe("rs");
    expect(knownLanguage(hl, "Python")).toBe("python");
    expect(knownLanguage(hl, "txt")).toBeNull();
    expect(knownLanguage(hl, "log")).toBeNull();
    expect(knownLanguage(hl, "mermaid")).toBeNull();
    expect(knownLanguage(hl, "no-such-language")).toBeNull();
    const tokens = highlightTokens(hl, "rust", 'fn main() {\n    let s = "hi";\n}')!;
    expect(tokens.map((t) => t.text).join("")).toBe('fn main() {\n    let s = "hi";\n}');
    expect(tokens.find((t) => t.text === "fn")?.cls).toBe("hl-keyword");
    expect(tokens.find((t) => t.text === '"hi"')?.cls).toBe("hl-string");
    expect(highlightTokens(hl, "text", "fn main()")).toBeNull();
  });

  it("splits runs into lines", () => {
    expect(tokenLines([{ text: "a\nb", cls: "x" }, { text: "c", cls: "" }, { text: "\n", cls: "" }])).toEqual([
      [{ text: "a", cls: "x" }],
      [{ text: "b", cls: "x" }, { text: "c", cls: "" }],
      [],
    ]);
  });

  it("colours code blocks in HTML in place, keeping their text, once", async () => {
    const hl = await loadHighlighter();
    const root = document.createElement("div");
    root.innerHTML = '<pre><code class="language-python">def f(): return 1</code></pre><pre><code>def g(): pass</code></pre>';
    colourCodeIn(root, hl);
    const [py, plain] = Array.from(root.querySelectorAll("code"));
    expect(py.textContent).toBe("def f(): return 1");
    expect(py.querySelector(".hl-keyword")?.textContent).toBe("def");
    expect(plain.querySelector("span")).toBeNull();
    const html = root.innerHTML;
    colourCodeIn(root, hl);
    expect(root.innerHTML).toBe(html);
  });

  it("takes a file's extension as its language", () => {
    expect(languageOfFile("src/main.rs")).toBe("rs");
    expect(languageOfFile("Dockerfile")).toBe("dockerfile");
    expect(languageOfFile("")).toBeNull();
  });
});

describe("guessing a language", () => {
  it("guesses code it is fairly sure of, and leaves prose plain", async () => {
    const { guessLanguage } = await import("../syntax");
    const hl = await loadHighlighter();
    expect(guessLanguage(hl, "def area(w, h):\n    return w * h\n\nif __name__ == '__main__':\n    print(area(2, 3))\n")).toBe("python");
    expect(guessLanguage(hl, "Hi all, the meeting moves to Thursday at ten. Bring the plans and the budget for next year.")).toBeNull();
    expect(guessLanguage(hl, "short")).toBeNull();
    // Long prose scores in some language, but has no code punctuation.
    const prose = "We moved the meeting to Thursday at ten, and the plans are in the shared folder. ".repeat(40);
    expect(guessLanguage(hl, prose)).toBeNull();
  });

  it("takes a TypeScript test full of `key: value` for TypeScript, not YAML", async () => {
    const { guessLanguage } = await import("../syntax");
    const hl = await loadHighlighter();
    const ts = [
      'import { describe, expect, it } from "vitest";',
      'import { mergeConfig } from "../src/config";',
      "",
      'describe("layout", () => {',
      '  it("merges", () => {',
      "    const config = mergeConfig({",
      "      columns: 3,",
      "      font: 12,",
      '      title: "Hall",',
      "      weather: true,",
      "    });",
      "    expect(config.columns).toBe(3);",
      "  });",
      "});",
    ].join("\n");
    expect(guessLanguage(hl, ts)).toBe("typescript");
    const rs = "use std::fmt;\n\npub struct Point {\n    x: i32,\n    y: i32,\n}\n\nimpl fmt::Display for Point {\n    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {\n        write!(f, \"({}, {})\", self.x, self.y)\n    }\n}\n";
    expect(guessLanguage(hl, rs)).toBe("rust");
    expect(guessLanguage(hl, "server:\n  port: 8080\n  hosts:\n    - a.example.com\n    - b.example.com\nlogging:\n  level: debug\n")).toBe("yaml");
  });

  it("guesses HTML and XML by their first tag, and not Markdown or code with a tag in it", async () => {
    const { guessLanguage } = await import("../syntax");
    const hl = await loadHighlighter();
    // An alarm mail as a bridge passes it on: the whole HTML document.
    const mail = [
      "<!DOCTYPE html>",
      '<html lang="en"><head><meta charset="utf-8"><title>ALARM: High CPU</title></head>',
      "<body>",
      '  <table style="width:100%"><tr><td><b>Alarm name:</b></td><td>High CPU on web-1</td></tr>',
      "  <tr><td><b>State change:</b></td><td>OK -&gt; ALARM</td></tr></table>",
      '  <p>Sent by <a href="https://example.com/alarms">example.com</a></p>',
      "</body></html>",
    ].join("\n");
    expect(guessLanguage(hl, mail)).toBe("xml");
    expect(guessLanguage(hl, '<!-- report -->\n<table border="1">\n  <tr><td>a</td><td>b</td></tr>\n</table>\n')).toBe("xml");
    expect(guessLanguage(hl, '<?xml version="1.0"?>\n<config>\n  <entry key="port">8080</entry>\n</config>\n')).toBe("xml");
    const md = "# Notes\n\nSee the <b>bold</b> part and the [link](https://example.com).\n\n- one\n- two\n";
    expect(guessLanguage(hl, md)).not.toBe("xml");
    const ts = 'import { render } from "react-dom";\n\nexport function App() {\n  return <div className="app">Hello</div>;\n}\n';
    expect(guessLanguage(hl, ts)).not.toBe("xml");
  });

  it("loads the highlighter again after the chunk failed, instead of failing until a reload", async () => {
    vi.resetModules();
    let fail = true;
    vi.doMock("../syntaxCore", async (importOriginal) => {
      if (fail) throw new Error("chunk failed");
      return importOriginal();
    });
    try {
      const fresh = await import("../syntax");
      await expect(fresh.loadHighlighter()).rejects.toThrow();
      expect(fresh.highlighter()).toBeNull();
      fail = false;
      const hl = await fresh.loadHighlighter();
      expect(fresh.knownLanguage(hl, "rs")).toBe("rs");
    } finally {
      vi.doUnmock("../syntaxCore");
      vi.resetModules();
    }
  });
});
