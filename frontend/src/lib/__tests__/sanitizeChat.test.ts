import { describe, expect, it } from "vitest";
import { misleadingHost, QUOTE_COLOUR_ATTR, sanitizeChatHtml, sanitizeHtml } from "@/lib/sanitize";

const dom = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = sanitizeChatHtml(html);
  return div;
};

describe("sanitizeChatHtml", () => {
  it("strips scripts, images and event handlers", () => {
    const d = dom('<p onclick="x()">hi</p><script>alert(1)</script><img src="https://example.com/a.png" onerror="alert(2)"><svg><g onload="x()"/></svg>');
    expect(d.querySelector("script, img, svg")).toBeNull();
    expect(d.innerHTML).not.toMatch(/onclick|onerror|onload|alert/);
    expect(d.querySelector("p")?.textContent).toBe("hi");
  });

  it("keeps code blocks and simple formatting", () => {
    const d = dom('<pre><code class="language-rust">fn main() {}\n</code></pre><b>bold</b> <em>em</em> <del>gone</del><ul><li>one</li></ul><blockquote>q</blockquote>');
    expect(d.querySelector("pre > code")?.textContent).toBe("fn main() {}\n");
    // A code block keeps only its language (for colours); no other class anywhere.
    expect(d.querySelector("code")?.getAttribute("class")).toBe("language-rust");
    expect(d.querySelectorAll("[class]")).toHaveLength(1);
    expect(d.querySelectorAll("b, em, del, ul li, blockquote")).toHaveLength(5);
  });

  it("drops classes but a code block's language", () => {
    const d = dom('<pre><code class="hljs language-py evil">x</code></pre><code class="language-js">y</code><b class="language-js">b</b><span class="x">s</span><code class="xlanguage-js">z</code>');
    const codes = d.querySelectorAll("code");
    expect(codes[0].getAttribute("class")).toBe("language-py");
    expect(codes[1].getAttribute("class")).toBe("language-js");
    expect(codes[2].hasAttribute("class")).toBe(false);
    expect(d.querySelector("b")?.hasAttribute("class")).toBe(false);
  });

  it("keeps a bridged card's fields table, without its attributes", () => {
    const d = dom('<blockquote><b>Pipeline #1 passed</b><table style="x" onclick="y()"><tr><td><strong>Branch</strong><br>main</td><td><strong>Commit</strong><br>abc</td></tr></table><sup>ci | Dec 08</sup></blockquote>');
    expect([...d.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["Branchmain", "Commitabc"]);
    expect(d.querySelector("table")?.attributes).toHaveLength(0);
    expect(d.querySelector("blockquote > sup")?.textContent).toBe("ci | Dec 08");
  });

  it("turns a card's hex colour on a quote into its bar, and nothing else", () => {
    const d = dom(`<blockquote ${QUOTE_COLOUR_ATTR}="#2EB886"><b>Pipeline #1 passed</b></blockquote><blockquote>plain</blockquote>`);
    const [card, plain] = [...d.querySelectorAll("blockquote")];
    expect(card.getAttribute("style")).toBe("border-left-color:#2EB886;border-left-width:3px");
    expect(card.style.borderLeftColor).not.toBe("");
    // The bridge's attribute itself is not passed on.
    expect(card.hasAttribute(QUOTE_COLOUR_ATTR)).toBe(false);
    expect(plain.attributes).toHaveLength(0);
  });

  it("drops a quote colour that is not a strict #rrggbb, or not on a quote", () => {
    for (const bad of ["red", "#f00", "#2eb886;background:url(x)", "#2eb886 x", "#2eb88g", "#2eb8861", "rgb(0,0,0)", "var(--x)"]) {
      const d = dom(`<blockquote ${QUOTE_COLOUR_ATTR}="${bad}">q</blockquote>`);
      expect(d.querySelector("blockquote")?.attributes, bad).toHaveLength(0);
    }
    const d = dom(
      `<p ${QUOTE_COLOUR_ATTR}="#a30200">p</p><span ${QUOTE_COLOUR_ATTR}="#a30200">s</span><a href="https://example.com" ${QUOTE_COLOUR_ATTR}="#a30200">a</a><blockquote style="border-left-color:#a30200;background:red">q</blockquote><blockquote data-mx-color="#a30200" data-other="#a30200">r</blockquote>`,
    );
    expect(d.querySelectorAll(`[${QUOTE_COLOUR_ATTR}], [style], [data-mx-color], [data-other]`)).toHaveLength(0);
  });

  it("forces link attributes and allows only http(s) and mailto", () => {
    const d = dom(
      '<a href="https://example.com/x" target="_self" rel="opener">web</a><a href="mailto:bob@example.com">mail</a><a href="javascript:alert(1)">js</a><a href="/relative">rel</a>',
    );
    const [web, mail, js, rel] = [...d.querySelectorAll("a")];
    for (const a of [web, mail]) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(web.getAttribute("href")).toBe("https://example.com/x");
    expect(js.hasAttribute("href")).toBe(false);
    expect(rel.hasAttribute("href")).toBe(false);
    expect(js.hasAttribute("target")).toBe(false);
  });

  it("drops styles and colours from span/font, the reply fallback, and unknown tags to text", () => {
    const d = dom(
      '<mx-reply><blockquote>quoted reply</blockquote></mx-reply><span style="color:red" data-mx-color="#f00">red</span><font color="red">f</font><marquee>cell</marquee><h2>Head</h2>',
    );
    expect(d.textContent).not.toContain("quoted reply");
    expect(d.querySelector("span")?.attributes).toHaveLength(0);
    expect(d.querySelector("font")?.attributes).toHaveLength(0);
    expect(d.querySelector("marquee")).toBeNull();
    expect(d.textContent).toContain("cell");
    expect(d.querySelector("h2")?.textContent).toBe("Head");
  });

  it("shows the real host after link text that names another address", () => {
    const d = dom('<a href="https://evil.example/x">https://bank.example/login</a> <a href="https://example.com/a">example.com/a</a> <a href="https://www.example.org/">example.org</a> <a href="https://evil.example">Click here</a>');
    const [bad, same, www, words] = Array.from(d.querySelectorAll("a"));
    expect(bad.textContent).toBe("https://bank.example/login (evil.example)");
    expect(bad.getAttribute("title")).toBe("https://evil.example/x");
    expect(same.textContent).toBe("example.com/a");
    expect(www.textContent).toBe("example.org");
    expect(words.textContent).toBe("Click here");
    expect(misleadingHost("www.bank.example", "https://matrix.to/#/@mallory:evil.example")).toBe("matrix.to");
    expect(misleadingHost("Anna", "https://matrix.to/#/@anna:example.com")).toBeNull();
  });

  it("does not change how mail HTML is sanitized", () => {
    sanitizeChatHtml('<a href="https://example.com">x</a>');
    expect(sanitizeHtml('<a href="https://example.com" style="color:red">x</a>')).toBe('<a href="https://example.com" style="color: red">x</a>');
  });
});
