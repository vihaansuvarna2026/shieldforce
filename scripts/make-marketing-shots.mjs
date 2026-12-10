// Turn the plain app captures (from `npm run store-assets`) into store screenshots that
// sell: a short headline above each screen, the screen inside a device frame, on the
// app's navy-and-gold look. Writes store-kit/google-play/marketing/{phone,tablet-7in,tablet-10in}.
//
//   node scripts/make-marketing-shots.mjs      (needs Playwright, like the other asset scripts)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pngToRGB } from "./lib/png.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(root, "store-kit", "google-play");
const pw = await import(process.env.PLAYWRIGHT_MODULE || "playwright");

const SHOTS = [
  ["1-home", "Your shield against", "every scam", "Built for India's armed forces families"],
  ["2-scan", "Check any message", "in seconds", "Paste an SMS or WhatsApp. It never leaves your phone."],
  ["3-intel", "Know the 8 scams", "targeting the fauj", "Fake UPI buyers, pension calls, digital arrest and more"],
  ["4-briefing", "See exactly how", "each scam works", "Step by step, with the counter-move for every step"],
  ["5-training", "Practise with", "quick quizzes", "Every answer explained, scores stay on your device"],
  ["6-emergency", "Scammed? Call 1930", "in one tap", "Six clear steps for the first hour after a fraud"]
];

const b64 = (f) => "data:image/png;base64," + readFileSync(f).toString("base64");
const BASE = `*{margin:0;padding:0;box-sizing:border-box}
html,body{overflow:hidden;font-family:"Liberation Sans",Arial,Helvetica,sans-serif;color:#f3f6ff}
body{position:relative;background:
 radial-gradient(60% 40% at 50% 0%,rgba(255,163,48,.28),transparent 70%),
 radial-gradient(70% 50% at 0% 100%,rgba(60,110,255,.22),transparent 70%),
 radial-gradient(60% 40% at 100% 70%,rgba(46,230,168,.12),transparent 70%),
 linear-gradient(180deg,#081230,#060b1c)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(125,165,255,.06) 1px,transparent 1px),linear-gradient(90deg,rgba(125,165,255,.06) 1px,transparent 1px);background-size:44px 44px;-webkit-mask:linear-gradient(#000,transparent 70%);mask:linear-gradient(#000,transparent 70%)}
h1{font-weight:900;letter-spacing:-.02em;line-height:1.05}
h1 em{font-style:normal;color:#ffb347}
p{color:#b9c7e6}
.frame{background:linear-gradient(150deg,#3a4466,#121829);box-shadow:0 40px 90px rgba(0,0,0,.65),0 0 0 2px rgba(255,255,255,.08) inset}
.frame img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}`;

// portrait: headline on top, phone below (1080×1920 and 1224×2176 are both 9:16)
const portrait = (img, [, a, b, sub]) => `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
html,body{width:540px;height:960px}
.top{position:absolute;left:0;right:0;top:64px;text-align:center;padding:0 34px}
h1{font-size:46px}
p{margin-top:16px;font-size:19px;line-height:1.4}
.frame{position:absolute;left:50%;top:300px;width:372px;height:740px;transform:translateX(-50%);border-radius:48px;padding:11px}
.frame img{border-radius:38px}
</style></head><body><div class="grid"></div>
<div class="top"><h1>${a}<br><em>${b}</em></h1><p>${sub}</p></div>
<div class="frame"><img src="${img}"></div></body></html>`;

// landscape tablet: headline on the left, tablet screen on the right (2560×1440)
const landscape = (img, [, a, b, sub]) => `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
html,body{width:1280px;height:720px}
.left{position:absolute;left:70px;top:0;bottom:0;width:390px;display:flex;flex-direction:column;justify-content:center}
h1{font-size:52px}
p{margin-top:20px;font-size:21px;line-height:1.45}
.frame{position:absolute;right:-60px;top:110px;width:860px;height:500px;border-radius:30px;padding:12px}
.frame img{border-radius:20px}
</style></head><body><div class="grid"></div>
<div class="left"><h1>${a}<br><em>${b}</em></h1><p>${sub}</p></div>
<div class="frame"><img src="${img}"></div></body></html>`;

const TARGETS = [
  ["phone", "phone", portrait, 540, 960, 2],          // 1080 × 1920
  ["tablet-7in", "phone", portrait, 540, 960, 2.2667], // 1224 × 2176
  ["tablet-10in", "tablet-10in", landscape, 1280, 720, 2] // 2560 × 1440
];

const browser = await pw.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
for (const [out, src, tpl, w, h, dpr] of TARGETS) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  for (const shot of SHOTS) {
    await page.setContent(tpl(b64(join(KIT, "screenshots", src, `${shot[0]}.png`)), shot));
    await page.waitForTimeout(150);
    const file = join(KIT, "marketing", out, `${shot[0]}.png`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, pngToRGB(await page.screenshot()));
  }
  await page.close();
  console.log(`marketing/${out}: ${SHOTS.length} × ${Math.round(w * dpr)}x${Math.round(h * dpr)}`);
}
await browser.close();
