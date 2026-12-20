/// <reference lib="dom" />
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { buildDocx } from "../src/core/docx/fixture";

/**
 * Design guards, run against the production build at phone, tablet and desktop widths:
 * nothing overflows sideways, text is legible on its background (WCAG AA), touch targets are
 * big enough, and the flat black-and-white style is not undone by a stray rounded or glowing
 * component. Motion is switched off so every state is static.
 */
const VIEWPORTS = [
  { name: "phone-small", width: 320, height: 640, touch: true },
  { name: "phone", width: 390, height: 844, touch: true },
  { name: "tablet", width: 768, height: 1024, touch: false },
  { name: "desktop", width: 1280, height: 800, touch: false },
] as const;

const dir = mkdtempSync(join(tmpdir(), "pii-lens-design-"));
const docxPath = join(dir, "letter.docx");
writeFileSync(docxPath, buildDocx());

type State = (page: Page) => Promise<void>;
const STATES: Record<string, State> = {
  initial: () => Promise.resolve(),
  "sample with findings": async (page) => {
    await page.getByRole("button", { name: /load sample/i }).click();
    await expect(page.getByTestId("masked-output")).toBeVisible();
  },
  "every panel open": async (page) => {
    await page.getByRole("button", { name: /load sample/i }).click();
    await expect(page.getByTestId("masked-output")).toBeVisible();
    await page.evaluate(() => {
      document.querySelectorAll("details").forEach((d) => {
        d.open = true;
      });
    });
  },
  "document opened": async (page) => {
    await page.getByLabel("Open a file").setInputFiles(docxPath);
    await expect(page.getByTestId("document-panel")).toContainText("letter.docx");
  },
  "unsupported file": async (page) => {
    const bad = join(dir, "notes.xyz");
    writeFileSync(bad, "nope");
    await page.getByLabel("Open a file").setInputFiles(bad);
    await expect(page.getByTestId("open-error")).toBeVisible();
  },
};

interface Finding {
  readonly text: string;
  readonly ratio: number;
  readonly need: number;
}

/** Contrast of every visible text element against the colour actually behind it. */
async function lowContrast(page: Page): Promise<Finding[]> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
    };
    const lum = (c: readonly number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c[0] ?? 0) + 0.7152 * f(c[1] ?? 0) + 0.0722 * f(c[2] ?? 0);
    };
    const backdrop = (el: Element): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      let out: [number, number, number] = [255, 255, 255];
      for (const l of layers.reverse())
        out = [0, 1, 2].map((i) => (l[i] ?? 0) * l[3] + (out[i] ?? 0) * (1 - l[3])) as [
          number,
          number,
          number,
        ];
      return out;
    };
    const found: { text: string; ratio: number; need: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const el = t.parentElement;
      if (!el || seen.has(el) || !(t.textContent ?? "").trim()) continue;
      seen.add(el);
      if (el.closest("[data-testid=mask-demo], script, style, [hidden]")) continue;
      const box = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (box.width === 0 || box.height === 0 || cs.visibility === "hidden") continue;
      const fg = rgba(cs.color);
      const bg = backdrop(el);
      const mixed = [0, 1, 2].map((i) => (fg[i] ?? 0) * fg[3] + (bg[i] ?? 0) * (1 - fg[3]));
      const a = lum(mixed) + 0.05;
      const b = lum(bg) + 0.05;
      const ratio = Math.max(a, b) / Math.min(a, b);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need)
        found.push({
          text: (t.textContent ?? "").trim().slice(0, 40),
          ratio: +ratio.toFixed(2),
          need,
        });
    }
    return found;
  });
}

for (const vp of VIEWPORTS) {
  test.describe(`${vp.name} (${String(vp.width)}px)`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.touch,
      reducedMotion: "reduce",
    });

    for (const [label, setup] of Object.entries(STATES)) {
      test(`${label}: no sideways scroll, legible text, usable targets`, async ({ page }) => {
        await page.goto("/");
        await setup(page);
        await page.waitForTimeout(150);

        const overflow = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth - window.innerWidth,
          wide: [...document.querySelectorAll("body *")]
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return (
                r.width > 0 &&
                r.right > window.innerWidth + 1 &&
                !e.closest("textarea, pre, [data-testid=mask-demo]") &&
                getComputedStyle(e).position !== "fixed"
              );
            })
            .slice(0, 5)
            .map((e) => `${e.tagName.toLowerCase()}.${e.className.slice(0, 40)}`),
        }));
        expect(overflow.wide).toEqual([]);
        expect(overflow.page).toBeLessThanOrEqual(0);

        expect(await lowContrast(page)).toEqual([]);

        if (vp.touch) {
          const small = await page.evaluate(() =>
            [...document.querySelectorAll("button, summary, select, input:not([type=file])")]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && (r.height < 24 || r.width < 24);
              })
              .map((e) => `${e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 24)}"`),
          );
          expect(small).toEqual([]);
        }

        // The flat style: no rounded corners or glow on panels, buttons and fields.
        const soft = await page.evaluate(() =>
          [...document.querySelectorAll(".glass, button, textarea, select, .field")]
            .filter((e) => {
              const cs = getComputedStyle(e);
              return (
                cs.borderTopLeftRadius !== "0px" ||
                (cs.boxShadow !== "none" && !e.matches(":focus-visible"))
              );
            })
            .map((e) => `${e.tagName.toLowerCase()}.${e.className.slice(0, 30)}`),
        );
        expect(soft).toEqual([]);
      });
    }
  });
}

test.describe("motion", () => {
  const sample = async (page: Page): Promise<void> => {
    await page.goto("/");
    await page.getByRole("button", { name: /load sample/i }).click();
    await expect(page.locator("[data-testid=masked-output] .hl-pop").first()).toBeVisible();
  };
  const names = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-testid=masked-output] .hl-pop")].map(
        (e) => getComputedStyle(e).animationName,
      ),
    );

  test("masked values animate in by default", async ({ page }) => {
    await sample(page);
    expect(new Set(await names(page))).toEqual(new Set(["hl-pop"]));
  });

  test.describe("with reduced motion", () => {
    test.use({ reducedMotion: "reduce" });
    test("nothing animates and the hero shows its final masked state", async ({ page }) => {
      await sample(page);
      expect(new Set(await names(page))).toEqual(new Set(["none"]));
      const demo = await page.evaluate(() => {
        const opacity = (sel: string): string => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).opacity : "missing";
        };
        return { orig: opacity(".demo-orig"), mask: opacity(".demo-mask") };
      });
      expect(demo).toEqual({ orig: "0", mask: "1" });
    });
  });
});
