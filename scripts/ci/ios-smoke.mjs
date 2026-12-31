// Drive the installed iOS debug build in a Simulator through Appium (XCUITest): first-run
// terms gate, walkthrough, a real finger swipe, tabs, a detail screen and the app's back
// arrow, every screen, the scanner, Hindi and right-to-left Urdu, and a second launch.
// Mirrors scripts/ci/android-smoke.mjs. Screenshots go to $OUT. Exits non-zero on a failure.
//   UDID=<simulator> OUT=ios-smoke node scripts/ci/ios-smoke.mjs   (Appium on :4723)
import { remote } from "webdriverio";
import { mkdirSync } from "node:fs";

const BUNDLE = "in.shieldforce.app";
const OUT = process.env.OUT || "ios-smoke";
mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

const driver = await remote({
  hostname: "127.0.0.1", port: 4723, logLevel: "warn", connectionRetryTimeout: 600000,
  capabilities: {
    platformName: "iOS",
    "appium:automationName": "XCUITest",
    "appium:udid": process.env.UDID,
    ...(process.env.IOS ? { "appium:platformVersion": process.env.IOS } : {}),
    "appium:simulatorStartupTimeout": 600000,
    "appium:bundleId": BUNDLE,
    "appium:noReset": true,
    "appium:newCommandTimeout": 600,
    "appium:wdaLaunchTimeout": 600000,
    "appium:wdaConnectionTimeout": 600000,
    "appium:webviewConnectTimeout": 60000,
    "appium:includeSafariInWebviews": true,
    // newer iOS hosts web content outside the app's own bundle id: list every web view,
    // then pick the one showing the app's own capacitor:// pages
    "appium:additionalWebviewBundleIds": ["*"],
    "appium:fullContextList": true,
  },
});
const shot = (name) => driver.saveScreenshot(`${OUT}/${name}.png`).catch(() => {});

// the app's web content lives in a WKWebView; JS checks run there, finger gestures natively
async function web() {
  for (let k = 0; k < 40; k++) {
    const list = await driver.getContexts().catch(() => []);
    const ours = list.filter((c) => typeof c === "object" && String(c.id).startsWith("WEBVIEW") && /^(capacitor|ionic):|\/\/localhost/.test(c.url || ""));
    const any = list.map((c) => (typeof c === "string" ? c : c.id)).filter((c) => c.startsWith("WEBVIEW"));
    const ctx = ours.length ? ours[ours.length - 1].id : (list.some((c) => typeof c === "object") ? null : any[any.length - 1]);
    if (ctx) { await driver.switchContext(ctx); return; }
    if (k === 10) console.log("contexts so far:", JSON.stringify(list));
    await wait(1500);
  }
  console.log("contexts:", JSON.stringify(await driver.getContexts().catch((e) => e.message)));
  await driver.saveScreenshot(`${OUT}/no-webview.png`).catch(() => {});
  throw new Error("the app's WebView never became available");
}
const native = () => driver.switchContext("NATIVE_APP");
const js = (fn, ...args) => driver.execute(fn, ...args);
const path = () => js(() => location.pathname + location.search);
const until = async (fn, ms = 10000) => { for (let t = 0; t < ms; t += 250) { try { if (await fn()) return true; } catch (e) {} await wait(250); } return false; };
const tap = async (sel) => { const el = await driver.$(sel); await el.waitForExist({ timeout: 10000 }); await el.click(); };
const go = async (screen) => { await js((s) => { location.href = s; }, screen); await wait(1200); await web(); await until(() => js(() => document.readyState === "complete")); };
// collect script errors on every screen
const hookErrors = () => js(() => {
  if (window.__sfErr) return;
  window.__sfErr = [];
  addEventListener("error", (e) => window.__sfErr.push(String(e.message)));
  addEventListener("unhandledrejection", (e) => window.__sfErr.push(String(e.reason)));
});
const errors = [];
const takeErrors = async () => { const e = await js(() => window.__sfErr || []).catch(() => []); errors.push(...e); };

// a genuine first launch: wipe saved state, then reopen
await driver.terminateApp(BUNDLE).catch(() => {});
await driver.activateApp(BUNDLE);
await web();
await until(() => js(() => document.readyState === "complete"), 20000);
await js(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} window.name = ""; });
await driver.terminateApp(BUNDLE);
await driver.activateApp(BUNDLE);
await wait(2500);
await web();
await until(() => js(() => document.readyState === "complete"), 20000);
await hookErrors();

const ua = await js(() => navigator.userAgent);
console.log("device:", await js(() => `${screen.width}x${screen.height} @${devicePixelRatio}x`), ua);
check(await js(() => !!window.Capacitor?.isNativePlatform?.()), "runs as a native app");
check(await js(() => document.body.classList.contains("is-native")), "app shell knows it is native");
check(await js(() => /^(capacitor|ionic):/.test(location.protocol) || location.hostname === "localhost"), "app loads its own bundled files (works offline)");

// first run: the terms gate must appear and must block until agreed
check(await until(() => js(() => !!document.querySelector("#splash.gate-mode #splash-agree-btn")), 20000), "terms gate shows");
check(await js(() => document.getElementById("splash-agree-btn").disabled), "Agree disabled until ticked");
await shot("1-terms-gate");
await tap("#splash-agree-check");
await tap("#splash-agree-btn");
check(await until(() => js(() => !document.getElementById("splash"))), "terms accepted, home unlocked");
await wait(800);

// the walkthrough: Next moves on, Skip closes it
if (await js(() => !!document.querySelector("#tour"))) {
  await shot("1b-walkthrough");
  const first = await js(() => document.querySelector("#tour .tour-slide.on")?.textContent.trim().slice(0, 40));
  const next = await driver.$("#tour .tour-next");
  if (await next.isExisting()) { await next.click(); await wait(600); }
  const second = await js(() => document.querySelector("#tour .tour-slide.on")?.textContent.trim().slice(0, 40));
  check(first !== second, "walkthrough Next moves to the next card");
  await tap("#tour .tour-skip");
  check(await until(() => js(() => !document.getElementById("tour"))), "walkthrough Skip closes it");
} else check(false, "walkthrough shows on first launch");
await shot("2-home");

// Home must scroll with a real finger swipe, so every Explore tile can be reached
const scrollState = () => js(() => {
  const cs = (el) => { const s = getComputedStyle(el); return `${s.overflowX}/${s.overflowY} h=${el.clientHeight} sh=${el.scrollHeight} top=${el.scrollTop}`; };
  return { y: scrollY, html: cs(document.documentElement), body: cs(document.body), vh: innerHeight };
});
console.log("before swipe:", JSON.stringify(await scrollState()));
await native();
const { width: w, height: h } = await driver.getWindowSize();
await driver.execute("mobile: dragFromToForDuration", { fromX: w / 2, fromY: h * 0.72, toX: w / 2, toY: h * 0.3, duration: 0.25 });
await wait(1500);
await web();
const after = await scrollState();
console.log("after swipe:", JSON.stringify(after));
check(after.y > 100 || /top=[1-9]/.test(after.body), "Home scrolls with a finger swipe");
await shot("2b-home-scrolled");
// keep swiping: the last Explore tile must come into view
await native();
for (let k = 0; k < 8; k++) await driver.execute("mobile: dragFromToForDuration", { fromX: w / 2, fromY: h * 0.75, toX: w / 2, toY: h * 0.2, duration: 0.2 });
await wait(1200);
await web();
const bottom = await js(() => {
  const tiles = [...document.querySelectorAll("main a[href]")];
  const last = tiles[tiles.length - 1]; if (!last) return null;
  const r = last.getBoundingClientRect(), bar = document.querySelector("#tabbar")?.getBoundingClientRect();
  return { lastBottom: Math.round(r.bottom), visibleTo: Math.round(bar ? bar.top : innerHeight), y: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight };
});
console.log("after scrolling to the end:", JSON.stringify(bottom));
check(bottom && bottom.y >= bottom.max - 4 && bottom.lastBottom <= bottom.visibleTo + 2, "swiping reaches the very bottom of Home, above the tab bar");
await shot("2c-home-bottom");
await js(() => scrollTo(0, 0));

// the app bar must clear the notch / Dynamic Island
const bar = await js(() => ({ top: document.querySelector("#appbar").getBoundingClientRect().top, h: document.querySelector("#appbar").getBoundingClientRect().height,
  safe: getComputedStyle(document.documentElement).getPropertyValue("--safe-t") }));
console.log("app bar:", JSON.stringify(bar));
check(bar.h >= 56, "app bar has room for its controls");
check(await js(() => document.documentElement.scrollWidth <= innerWidth + 1), "Home has no sideways overflow");

// tabs, a detail screen, and the app's back arrow
await tap('#tabbar a[href$="scam-intel.html"]');
await wait(1200); await web();
check(await until(async () => (await path()).endsWith("scam-intel.html")), "Intel tab opens");
await hookErrors();
await tap(".intel-card");
await wait(1200); await web();
check(await until(async () => (await path()).includes("scam-detail.html?id=")), "a scam opens its detail screen");
await hookErrors();
await shot("3-detail");
await takeErrors();
await tap("#appbar .ab-back");
await wait(1200); await web();
check(await until(async () => (await path()).endsWith("scam-intel.html")), "the back arrow returns to the Intel list");

// every screen loads, without sideways overflow or script errors
const empty = [], wide = [];
for (const s of ["scam-intel.html", "scam-detail.html?id=digital-arrest", "threat-map.html", "ai-analyzer.html", "learn.html",
  "training.html", "training.html?module=upi", "fraud-anatomy.html", "detection.html", "schemes.html", "scheme-detail.html?id=sparsh",
  "reports.html", "emergency.html", "contact.html", "more.html", "privacy.html", "terms.html"]) {
  await go(s); await hookErrors(); await wait(300);
  const st = await js(() => ({ len: document.querySelector("main")?.innerText.length || 0, wide: document.documentElement.scrollWidth > innerWidth + 1 }));
  if (st.len < 80) empty.push(s);
  if (st.wide) wide.push(s);
  await takeErrors();
}
check(empty.length === 0, `every screen loads${empty.length ? " (empty: " + empty.join(", ") + ")" : ""}`);
check(wide.length === 0, `no screen spills off the side${wide.length ? " (" + wide.join(", ") + ")" : ""}`);

// field guides and the SOS dialler
await go("reports.html");
const pdf = await js(() => { const a = document.querySelector("#report-grid a.btn"); return a && [a.getAttribute("href"), a.getAttribute("target")]; });
console.log("pdf link:", JSON.stringify(pdf));
check(pdf && /^https:\/\/.+\.pdf$/.test(pdf[0]) && pdf[1] === "_blank", "PDFs open the hosted copy outside the app");
await go("emergency.html");
check(await js(() => document.querySelectorAll('a[href^="tel:1930"]').length > 0), "1930 helpline is a tap-to-call link");
await shot("5-sos");

// the scanner, typed with the on-screen keyboard
await go("ai-analyzer.html");
const box = await driver.$("#ai-text");
await box.click();
await box.setValue("Dear pensioner, your SPARSH account will be BLOCKED today. Click http://sparsh-update.xyz and share the OTP to avoid suspension.");
await js(() => document.activeElement && document.activeElement.blur());
await tap("#ai-run");
await until(() => js(() => !!document.querySelector("#ai-output .gauge-num")), 10000);
const score = +(await js(() => document.querySelector("#ai-output .gauge-num")?.textContent || "0"));
console.log("scan score:", score);
check(score >= 60, "the scanner flags a scam message as fraud");
await shot("6-scan");
await native();
await driver.execute("mobile: dragFromToForDuration", { fromX: w / 2, fromY: h * 0.75, toX: w / 2, toY: h * 0.3, duration: 0.25 });
await wait(1200); await web();
check(await js(() => scrollY > 50), "the scanner screen scrolls with a finger swipe");

// languages: Hindi, and Urdu right to left
for (const [lang, rtl] of [["hi", false], ["ur", true]]) {
  await js((l) => window.SF_STORE.set("sf_lang", l), lang);
  await go("ai-analyzer.html");
  await driver.$("#ai-text").setValue("URGENT: share the OTP now or your account will be blocked today. Click http://bank-kyc-update.xyz");
  await js(() => document.activeElement && document.activeElement.blur());
  await tap("#ai-run");
  await until(() => js(() => !!document.querySelector("#ai-output .gauge-verdict")), 10000);
  const v = await js(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, verdict: document.querySelector("#ai-output .gauge-verdict")?.textContent || "",
    wide: document.documentElement.scrollWidth > innerWidth + 1 }));
  console.log(lang, JSON.stringify(v));
  check(v.lang === lang && (rtl ? v.dir === "rtl" : v.dir !== "rtl"), `${lang}: app switches language${rtl ? " and reads right to left" : ""}`);
  check(v.verdict && !/[A-Z]{4}/.test(v.verdict), `${lang}: scanner verdict is translated`);
  check(!v.wide, `${lang}: nothing spills off the side`);
  await shot(`7-scan-${lang}`);
}
await js(() => window.SF_STORE.set("sf_lang", "en"));

// a second launch skips the gate and the walkthrough
await driver.terminateApp(BUNDLE);
await driver.activateApp(BUNDLE);
await wait(2500); await web();
await until(() => js(() => document.readyState === "complete"), 20000);
check(await js(() => !document.getElementById("splash") && !document.getElementById("tour")), "returning user goes straight to Home");
await shot("8-relaunch");

check(errors.length === 0, `no script errors${errors.length ? ": " + [...new Set(errors)].join(" | ") : ""}`);
await driver.deleteSession().catch(() => {});
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
