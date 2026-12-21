"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WORDS_PER_MINUTE = void 0;
exports.sanitizeArticleHtml = sanitizeArticleHtml;
exports.countWords = countWords;
exports.parseArticle = parseArticle;
const readability_1 = require("@mozilla/readability");
const dompurify_1 = __importDefault(require("dompurify"));
const jsdom_1 = require("jsdom");
exports.WORDS_PER_MINUTE = 230;
const MIN_WORDS = 20;
// Parsing is synchronous, so very large documents are refused to keep the server responsive.
const MAX_ELEMENTS = 30_000;
const purifier = (0, dompurify_1.default)(new jsdom_1.JSDOM("").window);
purifier.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.hasAttribute("href")) {
        if (/^https?:/i.test(node.getAttribute("href"))) {
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
        }
    }
    if (node.tagName === "IMG") {
        // Only web images; no data: or other schemes.
        if (!/^https?:/i.test(node.getAttribute("src") ?? ""))
            node.remove();
        else
            node.setAttribute("referrerpolicy", "no-referrer");
    }
});
/** An allowlist: anything not named here (scripts, styles, frames, forms, handlers) is dropped. */
function sanitizeArticleHtml(html) {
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
function countWords(text) {
    let count = 0;
    // Handles languages written without spaces, such as Chinese and Japanese.
    for (const part of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
        if (part.isWordLike)
            count++;
    }
    return count;
}
/** Returns null when the page has no readable article. */
function parseArticle(html, url) {
    // Scripts are not run and subresources are not loaded: both are jsdom's defaults.
    const dom = new jsdom_1.JSDOM(html, { url: url.href, virtualConsole: new jsdom_1.VirtualConsole() });
    try {
        const result = new readability_1.Readability(dom.window.document, { maxElemsToParse: MAX_ELEMENTS }).parse();
        if (!result?.content)
            return null;
        const contentHtml = sanitizeArticleHtml(result.content);
        // Text is taken from the sanitized markup, so it matches what the reader shows.
        const body = new dom.window.DOMParser().parseFromString(contentHtml.replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/g, "$&\n"), "text/html").body;
        const textContent = (body.textContent ?? "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
        const wordCount = countWords(textContent);
        if (wordCount < MIN_WORDS)
            return null;
        return {
            contentHtml,
            textContent,
            wordCount,
            readingTimeMinutes: Math.max(1, Math.ceil(wordCount / exports.WORDS_PER_MINUTE)),
            author: (result.byline ?? "").trim().slice(0, 200),
            siteName: (result.siteName ?? "").trim().slice(0, 200),
        };
    }
    finally {
        dom.window.close();
    }
}
