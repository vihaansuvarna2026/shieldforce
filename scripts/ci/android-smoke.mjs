// Drive the installed Android debug build on an emulator: first-run terms gate, tabs, a
// detail screen, the system Back button, safe areas and the PDF hand-off. Screenshots go
// to $OUT for the workflow to upload. Exits non-zero on the first failed check.
import { _android as android } from "playwright";
import { mkdirSync } from "node:fs";

const PKG = "in.shieldforce.app";
const OUT = process.env.OUT || "smoke";
mkdirSync(OUT, { recursive: true });

const [device] = await android.devices();
if (!device) throw new Error("no emulator attached");
console.log(`device: ${device.model()} (serial ${device.serial()})`);

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };
const shot = (name) => device.screenshot({ path: `${OUT}/${name}.png` });
// Emulators on CI sometimes raise "System UI isn't responding" / ANR popups that swallow
// key and touch input meant for the app. Close them and bring the app to the front first.
const focused = async () => (await device.shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'")).toString().trim();
async function front() {
  await device.shell("am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS").catch(() => {});
  const f = await focused().catch(() => "");
  if (!/mCurrentFocus=[^\n]*in\.shieldforce\.app/.test(f)) {
    console.log("focus was elsewhere:", f.replace(/\s+/g, " "));
    await device.shell("am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS").catch(() => {});
    await wait(800);
  }
}
const back = async () => { await front(); return device.shell("input keyevent 4"); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await device.shell(`pm clear ${PKG}`);                       // a genuine first launch
await device.shell(`am start -W -n ${PKG}/.MainActivity`);

// after a cold start the first WebView handle can belong to the page being torn down; retry
async function attach() {
  for (let k = 0; k < 8; k++) {
    try {
      await wait(1500);
      const pg = await (await device.webView({ pkg: PKG }, { timeout: 30000 })).page();
      await pg.evaluate(() => 1);
      return pg;
    } catch (e) {
      console.log("re-attaching to the WebView:", e.message.split("\n")[0]);
      // a slow emulator sometimes never shows the app: open it again
      if (k % 2 === 1) await device.shell(`am start -W -n ${PKG}/.MainActivity`).catch(() => {});
    }
  }
  throw new Error("could not attach to the app's WebView");
}
const errors = [];
const watch = (pg) => { pg.on("pageerror", (e) => errors.push(e.message)); pg.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); return pg; };
let page = watch(await attach());
// On some Android versions the WebView handle closes when the app moves to another screen;
// pick up the new one so the remaining checks talk to the live screen.
async function live() { if (page.isClosed()) { console.log("screen changed, re-attaching"); page = watch(await attach()); } return page; }

const path = async () => { try { return await page.evaluate(() => location.pathname + location.search); } catch (e) { await live(); return page.evaluate(() => location.pathname + location.search); } };
const settle = async () => { await page.waitForLoadState("load").catch(() => {}); await wait(900); await live(); await page.waitForLoadState("load").catch(() => {}); };

await settle();
check(await page.evaluate(() => !!window.Capacitor?.isNativePlatform?.()), "runs as a native app");
check(await page.evaluate(() => document.body.classList.contains("is-native")), "app shell knows it is native");

// first run: the terms gate must appear and must block until agreed
await page.waitForSelector("#splash.gate-mode #splash-agree-btn", { timeout: 15000 });
check(await page.isDisabled("#splash-agree-btn"), "terms gate shows, Agree disabled until ticked");
await shot("1-terms-gate");
await page.check("#splash-agree-check");
await page.click("#splash-agree-btn");
await page.waitForSelector("#splash", { state: "detached", timeout: 10000 });
check(true, "terms accepted, home unlocked");
await wait(600);
if (await page.$("#tour .tour-skip")) { await page.click("#tour .tour-skip"); await wait(600); }
await shot("2-home");

// Home must scroll with a real finger swipe, so every Explore tile can be reached
const scrollState = () => page.evaluate(() => {
  const se = document.scrollingElement;
  const cs = (el) => { const s = getComputedStyle(el); return `${s.overflowX}/${s.overflowY} h=${el.clientHeight} sh=${el.scrollHeight} top=${el.scrollTop}`; };
  return { y: scrollY, se: se && se.tagName, html: cs(document.documentElement), body: cs(document.body),
    bodyClass: document.body.className, inert: [...document.querySelectorAll("[inert]")].map((e) => e.tagName),
    overlays: ["splash", "tour"].filter((id) => document.getElementById(id)), vh: innerHeight, ua: navigator.userAgent };
});
console.log("before swipe:", JSON.stringify(await scrollState()));
const size = (await device.shell("wm size")).toString().match(/(\d+)x(\d+)/);
const [w, h] = size ? [+size[1], +size[2]] : [1080, 2400];
let after;
for (let k = 0; k < 3; k++) {                // a swipe lost to a system popup is retried
  await front();
  await device.shell(`input swipe ${w >> 1} ${Math.round(h * 0.75)} ${w >> 1} ${Math.round(h * 0.3)} 400`);
  await wait(1200);
  after = await scrollState();
  if (after.y > 100 || /top=[1-9]/.test(after.body)) break;
  console.log("swipe did not move the page; focus:", (await focused().catch((e) => e.message)).replace(/\s+/g, " "));
}
console.log("after swipe:", JSON.stringify(after));
check(after.y > 100 || /top=[1-9]/.test(after.body), "Home scrolls with a finger swipe");
await shot("2b-home-scrolled");
await page.evaluate(() => scrollTo(0, 0));

// the app bar must clear the status bar
const bar = await page.evaluate(() => {
  const s = getComputedStyle(document.documentElement);
  const ab = document.querySelector("#appbar").getBoundingClientRect();
  return { inset: s.getPropertyValue("--safe-t"), top: ab.top, h: ab.height };
});
console.log("app bar:", JSON.stringify(bar));
check(bar.h >= 56, "app bar has room for its controls");

// tabs
await page.click('#tabbar a[href$="scam-intel.html"]');
await settle();
check((await path()).endsWith("scam-intel.html"), "Intel tab opens");
await (await live()).click(".intel-card");
await settle();
check((await path()).includes("scam-detail.html?id="), "a scam opens its detail screen");
await shot("3-detail");

// system Back walks back through screens instead of quitting
const reaches = async (re) => {           // navigation after Back is asynchronous
  for (let i = 0; i < 32; i++) { if (re.test(await path().catch(() => ""))) return true; await wait(250); }
  return false;
};
await back();
check(await reaches(/scam-intel\.html$/), "Back returns to the Intel list");
await wait(600);
await back();
check(await reaches(/\/(index\.html)?$/), "Back again returns Home");
await wait(600);
console.log("history on Home:", await (await live()).evaluate(() => ({ len: history.length, url: location.href })).catch((e) => e.message));
await back();
const resumed = async () => (await device.shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity'")).toString();
let left = false;
for (let i = 0; i < 12 && !left; i++) { await wait(500); left = !(await resumed()).includes(PKG); }
if (!left) console.log("still in the app after Back:", await path().catch((e) => e.message), (await resumed()).trim());
check(left, "Back on Home leaves the app like any other app");

// a second launch skips the gate
await device.shell(`am force-stop ${PKG}`);
await device.shell(`am start -W -n ${PKG}/.MainActivity`);
const page2 = await attach();
page2.on("pageerror", (e) => errors.push(e.message));
page2.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page2.waitForLoadState("load"); await wait(1200);
check(await page2.evaluate(() => !document.getElementById("splash")), "returning user goes straight to Home");

// field guides hand PDFs to the browser instead of failing inside the app
const open = async (screen) => { await page2.goto(new URL(screen, page2.url()).href); await wait(900); };
await open("reports.html");
const pdf = await page2.getAttribute("#report-grid a.btn", "href");
const target = await page2.getAttribute("#report-grid a.btn", "target");
console.log("pdf link:", pdf, target);
check(/^https:\/\/.+\/assets\/reports\/.+\.pdf$/.test(pdf || "") && target === "_blank", "PDFs open the hosted copy externally");
check(await page2.evaluate(() => !document.getElementById("dl-all")), "'Download all' is hidden in the app");
await shot("4-reports");

// the SOS dialler
await open("emergency.html");
check(await page2.locator('a[href^="tel:1930"]').count() > 0, "1930 helpline is a tap-to-call link");
await shot("5-sos");

// no internet at all: airplane mode, a cold start, every main screen, and the scanner
await device.shell("cmd connectivity airplane-mode enable");
await device.shell("svc wifi disable");
await device.shell("svc data disable");
await wait(2500);
const ping = (await device.shell("ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1 && echo ONLINE || echo OFFLINE")).toString().trim();
console.log("network:", ping);
check(ping === "OFFLINE", "phone is offline for the next checks");
await device.shell(`am force-stop ${PKG}`);
await device.shell(`am start -W -n ${PKG}/.MainActivity`);
const page3 = await attach();
page3.on("pageerror", (e) => errors.push(e.message));
page3.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page3.waitForLoadState("load"); await wait(1500);
const content = () => page3.evaluate(() => document.querySelector("main")?.innerText.length || 0);
check(await content() > 200, "offline: the app opens with Home fully loaded");
const empty = [];
for (const s of ["scam-intel.html", "scam-detail.html?id=digital-arrest", "ai-analyzer.html", "learn.html",
  "training.html?module=upi", "fraud-anatomy.html", "detection.html", "schemes.html", "threat-map.html", "emergency.html", "more.html"]) {
  await page3.goto(new URL(s, page3.url()).href); await wait(700);
  if (await content() < 80) empty.push(s);
}
check(empty.length === 0, `offline: every screen loads${empty.length ? " (empty: " + empty.join(", ") + ")" : ""}`);
await page3.goto(new URL("ai-analyzer.html", page3.url()).href); await wait(700);
await page3.fill("#ai-text", "Dear pensioner, your SPARSH account will be BLOCKED today. Click http://sparsh-update.xyz and share the OTP to avoid suspension.");
await page3.click("#ai-run");
await page3.waitForSelector("#ai-output .gauge-num", { timeout: 10000 }).catch(() => {});
const score = +(await page3.textContent("#ai-output .gauge-num").catch(() => "0"));
console.log("offline scan score:", score);
check(score >= 60, "offline: the scanner flags a scam message as fraud");
await shot("6-offline-scan");

check(errors.length === 0, `no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await device.close();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
