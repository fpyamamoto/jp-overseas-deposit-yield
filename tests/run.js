// Tests for jp-overseas-deposit-yield.  Run from the repository root:  node tests/run.js
// The engine (between "ENGINE START" and "ENGINE END") and the dictionary are extracted
// from the production index.html and run unchanged. Expected values come from the
// specification (Vault note "Web 海外預金 実質利回り計算機 の仕様書", section 6) and
// from the treaty texts and tax authority pages cited there.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/\r\n/g, "\n");

let passed = 0, failed = 0;
function check(name, cond, detail){
  if(cond){ passed++; }
  else { failed++; console.log("FAIL: " + name + (detail ? "  (" + detail + ")" : "")); }
}
function eq(name, got, want){ check(name, got === want, "got " + got + ", want " + want); }
function near(name, got, want, tol){ check(name, Math.abs(got - want) <= (tol || 1e-6), "got " + got + ", want " + want); }

/* ---------- extract the engine and the dictionary ---------- */
const sIdx = html.indexOf("ENGINE START"), eIdx = html.indexOf("ENGINE END");
if(sIdx < 0 || eIdx < 0){ console.log("FAIL: ENGINE markers not found"); process.exit(1); }
const body = html.slice(html.indexOf("*/", sIdx) + 2, html.lastIndexOf("/*", eIdx));
const E = vm.runInNewContext(body + "\n;({COUNTRIES, calcDeposit, daycountGap, periods})", {});
const im = html.match(/const I18N = (\{[\s\S]*?\n\});/);
const I18N = im ? vm.runInNewContext("(" + im[1] + ")", {}) : null;
check("I18N block found", !!I18N);

const C = name => E.COUNTRIES.find(c => c.name === name);
const dep = o => Object.assign({principal:0, rate:0, wht:0, basis:365, payN:0, compound:false,
  start:"2026-12-01", end:"2027-12-01", spread:0, fx:0, costFcy:0, costJpy:0}, o);

/* ---------- withholding table (re-checked 2026-11-24) ---------- */
eq("28 rows", E.COUNTRIES.length, 28);
const T = {
  "タイ":       {rate:0.15, treaty:"有", range:false},   // Japan-Thailand treaty 11(2) caps apply to companies only; Revenue Code s.50(2)(a) 15%
  "トルコ":     {rate:0.15, treaty:"有", range:true},    // Japan-Turkey treaty 11(2)(b) 15%; domestic 10-17.5% (lira), 25% (FX)
  "ジョージア": {rate:0.05, treaty:"有", range:false},   // Japan-Georgia treaty 11(2) 5% (in force 2021-07-23)
  "フィリピン": {rate:0.10, treaty:"有", range:false},   // treaty 11(2) as amended 10%
  "メキシコ":   {rate:0.10, treaty:"有", range:false},   // treaty 11(2)(a)(iii) interest paid by a bank 10%
};
for(const [name, w] of Object.entries(T)){
  const c = C(name);
  check(name + " row exists", !!c);
  if(!c) continue;
  eq(name + " rate", c.rate, w.rate);
  eq(name + " treaty", c.treaty, w.treaty);
  eq(name + " range mark", !!c.range, w.range);
}
check("タイ note: caps apply to companies only", /受け取る人が法人のときだけ。個人はタイ国内法の15%/.test(C("タイ").note) && /apply only to companies/.test(C("タイ").noteEn));
check("トルコ note: 15% for individuals", /個人は15%（銀行・保険会社は10%）/.test(C("トルコ").note) && /10% for lira deposits over one year/.test(C("トルコ").noteEn));
check("トルコ note: rates in force after the July 2025 decree (25% on FX dates from 2023)", /（2025年7月の大統領令のあとの率）/.test(C("トルコ").note) && /\(as they stand after the July 2025 presidential decree\)/.test(C("トルコ").noteEn));
check("香港 deposit protection link: the moved page, not the old 404 one", C("香港").dp.src === "https://www.dps.org.hk/en/for-depositors/features-of-dps/" && !/scheme_features/.test(html));
check("ジョージア note: treaty in force", /2021年7月発効/.test(C("ジョージア").note) && !/条約なし/.test(C("ジョージア").note));
check("ジョージア source: MOF treaty list", /mof\.go\.jp\/tax_policy\/summary\/international\/tax_convention\/tax_convetion_list_jp\.html$/.test(C("ジョージア").src));
check("フィリピン note: no '15%'", !/15%/.test(C("フィリピン").note) && /未発効/.test(C("フィリピン").note));
check("メキシコ note: bank interest 10%", /銀行が払う利子は10%/.test(C("メキシコ").note) && /interest paid by a bank is capped at 10%/.test(C("メキシコ").noteEn));

/* ---------- spec section 6 ---------- */
// T1 Thailand
{
  const r = E.calcDeposit(dep({principal:1000000, rate:0.015, wht:C("タイ").rate}));
  near("T1 withholding 2,250", r.wht, 2250, 1e-6);
  near("T1 net gain 12,750", r.netGain, 12750, 1e-6);
  near("T1 effective rate 1.275%", r.effRate, 0.01275, 1e-9);
}
// T2 Thailand with conversion: rate 4.50, TTS 4.60 / TTB 4.40
{
  const sp = (4.60 - 4.40) / (4.60 + 4.40);
  const r = E.calcDeposit(dep({principal:1000000, rate:0.015, wht:C("タイ").rate, fx:4.50, spread:sp}));
  near("T2 break-even 4.6453", Math.round(r.breakeven * 10000) / 10000, 4.6453, 1e-9);
}
// T3 Türkiye
{
  const r = E.calcDeposit(dep({principal:1000000, rate:0.40, wht:C("トルコ").rate}));
  near("T3 withholding 60,000", r.wht, 60000, 1e-6);
  near("T3 net gain 340,000", r.netGain, 340000, 1e-6);
  near("T3 effective rate 34%", r.effRate, 0.34, 1e-9);
}
// T4 Georgia
near("T4 withholding 50", E.calcDeposit(dep({principal:10000, rate:0.10, wht:C("ジョージア").rate})).wht, 50, 1e-9);
// B1 break-even
{
  const r = E.calcDeposit(dep({principal:10000, rate:0.04, fx:150, spread:0.005, costFcy:30, costJpy:5000}));
  near("B1 invested JPY 1,512,500", r.investedJpy, 1512500, 1e-6);
  near("B1 break-even 146.5864", Math.round(r.breakeven * 10000) / 10000, 146.5864, 1e-9);
}
// D1 one day, D2 leap day, D3 same day, D4 month-end start
near("D1 one day interest 1.3699", Math.round(E.calcDeposit(dep({principal:10000, rate:0.05, end:"2026-12-02"})).grossInterest * 10000) / 10000, 1.3699, 1e-9);
{
  const r = E.calcDeposit(dep({principal:10000, rate:0.05, start:"2028-02-01", end:"2028-03-01"}));
  eq("D2 29 days", r.totalDays, 29);
  near("D2 interest 39.7260", Math.round(r.grossInterest * 10000) / 10000, 39.7260, 1e-9);
}
eq("D3 same day -> order", E.calcDeposit(dep({principal:10000, rate:0.05, end:"2026-12-01"})).reason, "order");
{
  const r = E.calcDeposit(dep({principal:10000, rate:0.06, payN:12, compound:false, start:"2027-01-31", end:"2027-04-30"}));
  eq("D4 89 days", r.totalDays, 89);
  near("D4 interest 146.3014", Math.round(r.grossInterest * 10000) / 10000, 146.3014, 1e-9);
}
// R1 zero rate, R2 100% withholding, R3 costs above interest
{
  const r = E.calcDeposit(dep({principal:10000, rate:0}));
  near("R1 net gain 0", r.netGain, 0, 1e-9); near("R1 effective rate 0", r.effRate, 0, 1e-12);
}
near("R2 net gain 0", E.calcDeposit(dep({principal:10000, rate:0.05, wht:1})).netGain, 0, 1e-9);
near("R3 net gain -50", E.calcDeposit(dep({principal:1000, rate:0.05, costFcy:100})).netGain, -50, 1e-9);
// C1 monthly compounding, C2 monthly paid out
{
  const r = E.calcDeposit(dep({principal:10000, rate:0.06, wht:0.14, payN:12, compound:true}));
  near("C1 interest 614.3943", Math.round(r.grossInterest * 10000) / 10000, 614.3943, 1e-9);
  near("C1 withholding 86.0152", Math.round(r.wht * 10000) / 10000, 86.0152, 1e-9);
  near("C1 net gain 528.3791", Math.round(r.netGain * 10000) / 10000, 528.3791, 1e-9);
  const p = E.calcDeposit(dep({principal:10000, rate:0.06, wht:0.14, payN:12, compound:false}));
  near("C2 interest 600", p.grossInterest, 600, 1e-6); near("C2 withholding 84", p.wht, 84, 1e-6); near("C2 net gain 516", p.netGain, 516, 1e-6);
}
// Y1 360-day basis (kept as is: decision 2026-11-24)
{
  const r = E.calcDeposit(dep({principal:10000, rate:0.05, basis:360}));
  near("Y1 interest 506.94", Math.round(r.grossInterest * 100) / 100, 506.94, 1e-9);
  near("Y1 effective rate 4.998%", Math.round(r.effRate * 100000) / 100000, 0.04998, 1e-12);
}

/* ---------- B2, G1, S1, S2 (CRO point 9) ---------- */
// B2: the rate entered at the start. Mid rate is right; TTS counts the spread twice; TTB counts too little.
{
  const tts = 160.50, ttb = 158.50, mid = (tts + ttb) / 2, sp = (tts - ttb) / (tts + ttb);
  const be = fx => Math.round(E.calcDeposit(dep({principal:10000, rate:0.04, fx, spread:sp})).breakeven * 100) / 100;
  eq("B2 mid rate 159.50 -> break-even 155.30", be(mid), 155.30);
  eq("B2 TTS -> 156.27 (spread counted twice)", be(tts), 156.27);
  eq("B2 TTB -> 154.33 (spread counted too little)", be(ttb), 154.33);
}
// G1: 365 vs 360 day basis
{
  const g = E.daycountGap(dep({principal:10000, rate:0.05}));
  const v = typeof g === "number" ? g : (g && (g.diff !== undefined ? g.diff : g.gap));
  near("G1 gap about 6.94", Math.round(Math.abs(v) * 100) / 100, 6.94, 1e-9);
}
// S1 / S2: spread from TTS and TTB (functions outside the engine block, extracted from index.html)
{
  const fm = html.match(/function midFrom\(d\)\{[\s\S]*?\n\}\nfunction spreadFrom\(d\)\{[\s\S]*?\n\}/);
  const um = html.match(/function unformat\(v\)\{[^\n]*\}/);
  check("midFrom/spreadFrom found", !!fm && !!um);
  if(fm && um){
    const F = vm.runInNewContext(um[0] + "\n" + fm[0] + "\n;({midFrom, spreadFrom})", {});
    eq("S1 mid 158.50", F.midFrom({tts:"159.50", ttb:"157.50"}), 158.50);
    eq("S1 one way 0.63%", Math.round(F.spreadFrom({tts:"159.50", ttb:"157.50"}) * 10000) / 100, 0.63);
    eq("S1 round trip 1.26%", Math.round(F.spreadFrom({tts:"159.50", ttb:"157.50"}) * 2 * 10000) / 100, 1.26);
    eq("S2 swapped rates -> spread 0", F.spreadFrom({tts:"157.50", ttb:"159.50"}), 0);
  }
}

/* ---------- wording ---------- */
if(I18N){
  check("mid rate hint (ja)", I18N.ja.hint_fxStart === "預けた日、または今日の仲値（TTM）を入れてください。TTS を入れると両替のコストを二重に数え、TTB を入れると少なく数えます。将来のレートは入力しません。");
  check("mid rate hint (en)", /^Enter the mid rate \(TTM\)/.test(I18N.en.hint_fxStart) && /Entering the TTS counts the exchange spread twice, and entering the TTB counts too little\./.test(I18N.en.hint_fxStart));
  check("source note: domestic rate where the treaty does not cap individuals (ja)", /タイのように条約の上限が個人に当たらない国や、国内法の率のほうが低い国（香港・マレーシアなど）は、国内法の率を入れています。国内法の率を確かめていない国もあります。/.test(I18N.ja.src_tax_note));
  check("source note: re-checked in November 2026 (ja)", /タイ・トルコは条約と国内法で、ジョージア・フィリピン・メキシコは条約で、2026年11月に確かめ直しました。ほかの国は2026年7月の時点の値です。/.test(I18N.ja.src_tax_note) && /香港・マレーシアなど/.test(I18N.ja.src_tax_note));
  check("source note (en)", /Where the treaty cap does not apply to individuals \(Thailand\)/.test(I18N.en.src_tax_note));
  // the numbers in the header follow the table ("その他" is not a country)
  const nTax = E.COUNTRIES.length - 1, nDp = E.COUNTRIES.filter(c => c.dp).length;
  eq("header chip counts (ja)", I18N.ja.chip3, nTax + "か国の源泉税率・" + nDp + "か国の預金保護の情報");
  check("header chip counts (en)", new RegExp("\\b" + nTax + "\\b").test(I18N.en.chip3) && new RegExp("\\b" + nDp + "\\b").test(I18N.en.chip3), I18N.en.chip3);
  // Hong Kong: offshore and structured deposits are listed as not protected (dps.org.hk, checked 2026-12-31)
  check("香港: offshore and structured deposits are excluded", C("香港").dp.conds.some(c => c.key === "dp_hk_excl") && /香港の外の店舗/.test(I18N.ja.dp_hk_excl) && /仕組預金/.test(I18N.ja.dp_hk_excl) && /outside Hong Kong/.test(I18N.en.dp_hk_excl) && /structured deposits/i.test(I18N.en.dp_hk_excl));
  const condKeys = E.COUNTRIES.filter(c => c.dp).flatMap(c => c.dp.conds.map(d => d.key));
  check("every deposit protection condition has text in ja and en", condKeys.every(k => I18N.ja[k] && I18N.en[k]), condKeys.filter(k => !(I18N.ja[k] && I18N.en[k])).join(","));
  const ja = Object.keys(I18N.ja), en = Object.keys(I18N.en);
  eq("I18N key count ja = en", ja.length, en.length);
  const missEn = ja.filter(k => !(k in I18N.en)), missJa = en.filter(k => !(k in I18N.ja));
  check("every ja key is in en", missEn.length === 0, missEn.join(","));
  check("every en key is in ja", missJa.length === 0, missJa.join(","));
  const jpRe = /[぀-ヿ㐀-鿿！-）＋-｠]/;
  // langBtn is the button that switches to Japanese, so it is written in Japanese on purpose
  const jpInEn = en.filter(k => k !== "langBtn" && typeof I18N.en[k] === "string" && jpRe.test(I18N.en[k]));
  check("no Japanese left in the English dictionary", jpInEn.length === 0, jpInEn.join(","));
}
// English notes of the table have no Japanese
{
  const jpRe = /[぀-ヿ㐀-鿿]/;
  const bad = E.COUNTRIES.filter(c => c.noteEn && jpRe.test(c.noteEn)).map(c => c.name);
  check("no Japanese in English country notes", bad.length === 0, bad.join(","));
}

console.log(passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
