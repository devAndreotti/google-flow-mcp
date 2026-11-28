// Evidence bundle written whenever a registered UI element cannot be found, so the next fix takes minutes:
// screenshot.png, page.html (sanitized), interactive.txt (visible controls with role/label/icon/path) and report.json.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import type { StrategyAttempt } from "./selectors.js";
import { VERSION } from "./version.js";

let diagnosticsDirectory: string | undefined;

export function setDiagnosticsDirectory(directory: string): void {
  diagnosticsDirectory = directory;
}

export function redact(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
    .replace(/[\w.+-]+%40[\w-]+(?:\.[\w-]+)+/gi, "<email>");
}

export interface BundleContext {
  key: string;
  purpose: string;
  attempts: StrategyAttempt[];
  missingScope?: string;
  note?: string;
}

/** Runs in the page: a compact, text-only "accessibility tree" of the visible interactive controls. */
function interactiveSummary(): string[] {
  // Only anonymous callbacks in here: this function is serialized into the page, where bundler helpers do not exist.
  const selector = 'button, a[href], [role="button"], [role="radio"], [role="tab"], [role="switch"], [role="menuitem"], [role="option"], [role="dialog"], [contenteditable="true"], textarea, input, label';
  return [...document.querySelectorAll(selector)].filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  }).slice(0, 250).map((element) => {
    const box = element.getBoundingClientRect();
    const icons = [...element.querySelectorAll("mat-icon, i, .google-symbols")].map((node) => node.textContent?.trim()).join(",");
    const parts: string[] = [];
    let current = element.parentElement;
    for (let depth = 0; current && depth < 8; depth += 1, current = current.parentElement) {
      const roleName = current.getAttribute("role");
      if (current.tagName.includes("-") || roleName) parts.push(`${current.tagName.toLowerCase()}${roleName ? `[${roleName}]` : ""}`);
    }
    return [
      element.tagName.toLowerCase(),
      `role=${element.getAttribute("role") ?? ""}`,
      `aria-label=${(element.getAttribute("aria-label") ?? "").slice(0, 60)}`,
      `icons=${icons}`,
      `text=${((element as HTMLElement).innerText ?? "").trim().replace(/\s+/g, " ").slice(0, 60)}`,
      `class=${String(element.getAttribute("class") ?? "").slice(0, 80)}`,
      `box=${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`,
      `checked=${element.getAttribute("aria-checked") ?? element.getAttribute("aria-pressed") ?? ""}`,
      (element as HTMLButtonElement).disabled ? "DISABLED" : "",
      `in=${parts.join(" < ")}`,
    ].join(" | ");
  });
}

/** Runs in the page: the document without scripts, styles, SVG paths or signed media URLs. */
function sanitizedHtml(): string {
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("script, style, svg, link, noscript, iframe").forEach((node) => node.remove());
  clone.querySelectorAll("img, video, source").forEach((node) => {
    for (const attribute of ["src", "poster", "srcset"]) {
      if (node.hasAttribute(attribute)) node.setAttribute(attribute, "REDACTED");
    }
  });
  clone.querySelectorAll("a[href]").forEach((node) => {
    const href = node.getAttribute("href") ?? "";
    if (/accounts\.google\.com|[?&](?:Email|authuser)=/i.test(href)) node.setAttribute("href", "REDACTED");
  });
  return clone.outerHTML.replace(/<!--[\s\S]*?-->/g, "").replace(/ _ng[a-z0-9-]+=""/g, "").slice(0, 600_000);
}

export async function writeDiagnosticBundle(page: Page, context: BundleContext): Promise<string | undefined> {
  if (!diagnosticsDirectory) return undefined;
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const directory = path.join(diagnosticsDirectory, `ui-changed-${context.key}-${stamp}`);
    await mkdir(directory, { recursive: true });
    const bounded = async <T>(work: Promise<T>, fallback: T): Promise<T> => Promise.race([
      work.catch(() => fallback),
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), 15_000)),
    ]);
    await bounded(page.screenshot({ path: path.join(directory, "screenshot.png"), fullPage: false, timeout: 15_000 }).then(() => true), false);
    const html = await bounded(page.evaluate(sanitizedHtml), "");
    if (html) await writeFile(path.join(directory, "page.html"), redact(html), "utf8");
    const controls = await bounded(page.evaluate(interactiveSummary), []);
    await writeFile(path.join(directory, "interactive.txt"), `${redact(controls.join("\n"))}\n`, "utf8");
    const report = {
      when: new Date().toISOString(),
      mcpVersion: VERSION,
      url: page.url(),
      title: redact(await bounded(page.title(), "")),
      language: await bounded(page.locator("html").getAttribute("lang"), null),
      viewport: page.viewportSize(),
      userAgent: await bounded(page.evaluate(() => navigator.userAgent), ""),
      selector: context.key,
      purpose: context.purpose,
      ...(context.missingScope ? { missingScope: context.missingScope } : {}),
      strategiesTried: context.attempts,
      ...(context.note ? { note: context.note } : {}),
      openDialogs: await bounded(page.locator('[role="dialog"], [role="alertdialog"], mat-dialog-container').evaluateAll((nodes) =>
        nodes.filter((node) => (node as HTMLElement).offsetParent !== null).map((node) => ((node as HTMLElement).innerText ?? "").replace(/\s+/g, " ").slice(0, 200))), []).then((texts) => texts.map(redact)),
      howToFix: "Compare interactive.txt/page.html with the strategies above, update that entry in src/selectors.ts, add the HTML as a fixture under tests/fixtures and run `npm test` then `npm run doctor`.",
    };
    await writeFile(path.join(directory, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return directory;
  } catch {
    return undefined;
  }
}
