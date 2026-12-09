import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import MarkdownBody from "./markdown.tsx";

test("markdown renders formatting but never raw HTML", () => {
  const html = renderToStaticMarkup(<MarkdownBody text={'# Title\n\n**bold** <script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))'} />);
  expect(html).toContain("<h1>Title</h1>");
  expect(html).toContain("<strong>bold</strong>");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("javascript:");
});
