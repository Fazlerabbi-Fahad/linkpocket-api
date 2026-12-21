import { describe, expect, it } from "vitest";
import { countWords, parseArticle, sanitizeArticleHtml } from "../src/services/article";
import { createQueue } from "../src/services/queue";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const URL_ = new URL("https://blog.test/posts/1");

const page = (body: string) => `<!doctype html><html><head><title>Post</title>
  <meta name="author" content="Ada Writer"><meta property="og:site_name" content="The Blog">
  <script>window.stolen = true</script></head>
  <body><nav><a href="/">Home</a> <a href="/about">About</a></nav>
  <article><h1>Post</h1>${body}</article><footer>Copyright footer</footer></body></html>`;

const paragraphs = `<p>${words(300)}</p><p>Second paragraph, with a <a href="../other">relative link</a> and more text to read here.</p>`;

describe("parseArticle", () => {
  it("extracts the article, its details and reading time", () => {
    const article = parseArticle(page(paragraphs), URL_)!;
    expect(article.contentHtml).toContain('href="https://blog.test/other"');
    expect(article.contentHtml).not.toContain("Copyright footer");
    expect(article.textContent).toContain("Second paragraph");
    expect(article.textContent).not.toContain("<");
    expect(article.wordCount).toBeGreaterThan(300);
    expect(article.readingTimeMinutes).toBe(2);
    expect(article).toMatchObject({ author: "Ada Writer", siteName: "The Blog" });
  });

  it("strips scripts and other unsafe HTML", () => {
    const unsafe = `
      <script>alert("inline")</script>
      <p onclick="alert(1)" style="position:fixed" class="x" id="y">${words(100)}</p>
      <p><a href="javascript:alert(2)">click me</a> <a href="data:text/html,<script>3</script>">data link</a></p>
      <p><img src="x.png" onerror="alert(4)"><img src="data:image/svg+xml,<svg onload=alert(5)>"></p>
      <p>${words(100)}</p>
      <iframe src="https://evil.test"></iframe><object data="x"></object><embed src="x">
      <form action="https://evil.test"><input name="password"><button>Log in</button></form>
      <svg><script>alert(6)</script></svg><style>body{display:none}</style>
      <meta http-equiv="refresh" content="0;url=https://evil.test">`;
    const { contentHtml, textContent } = parseArticle(page(unsafe), URL_)!;

    expect(contentHtml).not.toMatch(/<(script|iframe|object|embed|form|input|button|svg|style|meta|link)\b/i);
    expect(contentHtml).not.toMatch(/\son\w+=|style=|class=|id=|javascript:|data:/i);
    expect(textContent).not.toContain("alert(");
    expect(contentHtml).toContain('src="https://blog.test/posts/x.png"');
    expect(contentHtml).toContain('referrerpolicy="no-referrer"');
  });

  it("returns null when there is nothing to read", () => {
    expect(parseArticle("<html><body></body></html>", URL_)).toBeNull();
    expect(parseArticle(page("<p>Too short.</p>"), URL_)).toBeNull();
    expect(parseArticle("", URL_)).toBeNull();
  });
});

describe("sanitizeArticleHtml", () => {
  it("opens web links in a new tab without a referrer", () => {
    expect(sanitizeArticleHtml('<a href="https://a.test">a</a>')).toBe(
      '<a href="https://a.test" target="_blank" rel="noopener noreferrer">a</a>',
    );
  });

  it.each([
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href=" javascript:alert(1)">x</a>',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  ])("neutralises %s", (html) => {
    expect(sanitizeArticleHtml(html)).not.toMatch(/javascript:|<script|<[^>]*\sonerror=[^"]*>/i);
  });
});

describe("countWords", () => {
  it("counts words, including in text without spaces", () => {
    expect(countWords("Hello, world! It's 2026.")).toBe(4);
    expect(countWords("私は本を読みます")).toBeGreaterThan(2);
  });
});

describe("queue", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("never runs more than the limit at once, and runs everything", async () => {
    const queue = createQueue({ concurrency: 2, timeoutMs: 1_000 });
    let running = 0;
    let peak = 0;
    let done = 0;
    for (let i = 0; i < 6; i++) {
      queue.push(String(i), async () => {
        peak = Math.max(peak, ++running);
        await sleep(10);
        running--;
        done++;
      }, () => {});
    }
    await queue.onIdle();
    expect({ peak, done }).toEqual({ peak: 2, done: 6 });
  });

  it("times out a stuck job and moves on; failures do not stop it", async () => {
    const queue = createQueue({ concurrency: 1, timeoutMs: 30 });
    const errors: string[] = [];
    let aborted = false;
    let ran = false;
    const onError = (e: unknown) => errors.push((e as Error).message);
    queue.push("stuck", (signal) => new Promise(() => signal.addEventListener("abort", () => (aborted = true))), onError);
    queue.push("throws", async () => { throw new Error("boom"); }, onError);
    queue.push("after", async () => { ran = true; }, onError);
    await queue.onIdle();
    expect(errors).toEqual(["Job timed out", "boom"]);
    expect({ aborted, ran }).toEqual({ aborted: true, ran: true });
  });

  it("does not queue the same waiting job twice, and has a size limit", async () => {
    const queue = createQueue({ concurrency: 1, timeoutMs: 1_000, maxWaiting: 1 });
    let runs = 0;
    const job = async () => { await sleep(5); runs++; };
    queue.push("a", job, () => {}); // starts
    expect(queue.push("b", job, () => {})).toBe(true); // waits
    expect(queue.push("b", job, () => {})).toBe(true);
    expect(queue.push("c", job, () => {})).toBe(false);
    await queue.onIdle();
    expect(runs).toBe(2);
  });
});
