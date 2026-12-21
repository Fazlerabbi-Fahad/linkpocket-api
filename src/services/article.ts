import { Readability } from "@mozilla/readability";
import createDOMPurify from "dompurify";
import { JSDOM, VirtualConsole } from "jsdom";

export type ExtractedArticle = {
  contentHtml: string;
  textContent: string;
  wordCount: number;
  readingTimeMinutes: number;
  author: string;
  siteName: string;
};

export const WORDS_PER_MINUTE = 230;
const MIN_WORDS = 20;
// Parsing is synchronous, so very large documents are refused to keep the server responsive.
const MAX_ELEMENTS = 30_000;

const purifier = createDOMPurify(new JSDOM("").window);

purifier.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.hasAttribute("href")) {
    if (/^https?:/i.test(node.getAttribute("href")!)) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  }
  if (node.tagName === "IMG") {
    // Only web images; no data: or other schemes.
    if (!/^https?:/i.test(node.getAttribute("src") ?? "")) node.remove();
    else node.setAttribute("referrerpolicy", "no-referrer");
  }
});

/** An allowlist: anything not named here (scripts, styles, frames, forms, handlers) is dropped. */
export function sanitizeArticleHtml(html: string): string {
  return purifier.sanitize(html, {
    ALLOWED_TAGS: [
      "a", "abbr", "b", "blockquote", "br", "caption", "cite", "code", "dd", "del", "div", "dl", "dt", "em",
      "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd", "li", "mark",
      "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strong", "sub", "sup", "table", "tbody",
      "td", "tfoot", "th", "thead", "time", "tr", "u", "ul", "var",
    ],
    // No class, id or style, so page content cannot restyle or impersonate the app.
    ALLOWED_ATTR: ["href", "src", "alt", "title", "width", "height", "colspan", "rowspan", "datetime", "target", "rel", "referrerpolicy"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  });
}

export function countWords(text: string): number {
  let count = 0;
  // Handles languages written without spaces, such as Chinese and Japanese.
  for (const part of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    if (part.isWordLike) count++;
  }
  return count;
}

/** Returns null when the page has no readable article. */
export function parseArticle(html: string, url: URL): ExtractedArticle | null {
  // Scripts are not run and subresources are not loaded: both are jsdom's defaults.
  const dom = new JSDOM(html, { url: url.href, virtualConsole: new VirtualConsole() });
  try {
    const result = new Readability(dom.window.document, { maxElemsToParse: MAX_ELEMENTS }).parse();
    if (!result?.content) return null;

    const contentHtml = sanitizeArticleHtml(result.content);
    // Text is taken from the sanitized markup, so it matches what the reader shows.
    const body = new dom.window.DOMParser().parseFromString(
      contentHtml.replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/g, "$&\n"),
      "text/html",
    ).body;
    const textContent = (body.textContent ?? "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    const wordCount = countWords(textContent);
    if (wordCount < MIN_WORDS) return null;

    return {
      contentHtml,
      textContent,
      wordCount,
      readingTimeMinutes: Math.max(1, Math.ceil(wordCount / WORDS_PER_MINUTE)),
      author: (result.byline ?? "").trim().slice(0, 200),
      siteName: (result.siteName ?? "").trim().slice(0, 200),
    };
  } finally {
    dom.window.close();
  }
}
