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
  const um = html.match(/function half\(s\)\{[\s\S]*?\nfunction unformat\(v\)\{[^\n]*\}/), cm = html.match(/const CURRENCIES = \[[\s\S]*?\n\];/);
  check("midFrom/spreadFrom found", !!fm && !!um && !!cm);
  if(fm && um && cm){
    const F = vm.runInNewContext(cm[0] + "\n" + um[0] + "\n" + fm[0] + "\n;({midFrom, spreadFrom})", {});
    eq("S1 mid 158.50", F.midFrom({tts:"159.50", ttb:"157.50"}), 158.50);
    eq("S1 one way 0.63%", Math.round(F.spreadFrom({tts:"159.50", ttb:"157.50"}) * 10000) / 100, 0.63);
    eq("S1 round trip 1.26%", Math.round(F.spreadFrom({tts:"159.50", ttb:"157.50"}) * 2 * 10000) / 100, 1.26);
    eq("S2 swapped rates -> spread 0", F.spreadFrom({tts:"157.50", ttb:"159.50"}), 0);
  }
}

/* ---------- number fields: what is read and what is refused (N1-N8) ----------
   The whole production script runs on a small stand-in for the page, and the
   tests type into its real fields one character at a time. */
{
  const makeApp = (hash) => {
    const byId = {};
    class Node {
      constructor(tag){ this.tag = tag; this.kids = []; this.attrs = {}; this.className = ""; this.own = ""; this.on = {}; this.style = {}; this.dataset = {}; this.value = ""; this.selectionStart = 0; }
      appendChild(k){ this.kids.push(k); return k; }
      get textContent(){ return this.own + this.kids.map(k => k.textContent).join(" "); }
      set textContent(v){ this.own = String(v); this.kids = []; }
      setAttribute(k, v){ this.attrs[k] = String(v); }
      removeAttribute(k){ delete this.attrs[k]; }
      addEventListener(k, f){ (this.on[k] = this.on[k] || []).push(f); }
      setSelectionRange(a){ this.selectionStart = a; }
      all(out){ out = out || []; this.kids.forEach(k => { out.push(k); if(k.all) k.all(out); }); return out; }
      querySelector(q){ return this.all().find(n => q[0] === "." ? String(n.className).split(" ").includes(q.slice(1)) : n.tag === q) || null; }
      fire(type, composing){
        const e = {type, target:this, isComposing:!!composing};
        if(this["on" + type]) this["on" + type](e);
        (this.on[type] || []).forEach(f => f(e));
      }
    }
    const document = {createElement:tag => new Node(tag), createTextNode:s => { const n = new Node("#"); n.own = s; return n; },
      getElementById:id => byId[id] || (byId[id] = new Node("div")), querySelectorAll:() => [], documentElement:{}};
    const js = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const A = vm.runInNewContext(js + "\n;({state, encodeState, renderAll, lang:l => { LANG = l; renderAll(); }, I18N, COSTS})",
      {document, location:{hash:hash || "", origin:"", pathname:""}, history:{}, navigator:{}, console:{warn(){}}, setTimeout(){},
       btoa:s => Buffer.from(s, "latin1").toString("base64"), atob:s => Buffer.from(s, "base64").toString("latin1"), escape, unescape});
    const cards = () => byId.cards.all(), costs = () => byId.costcols.all();
    const field = key => [...cards(), ...costs()].find(n => n.tag === "input" && String(n.id).startsWith("f-" + key.replace(/[^a-zA-Z0-9]/g, "") + "-"));
    const costInput = key => {     // the field inside the cost row of that name
      const row = costs().find(n => n.tag === "details" && n.textContent.includes(A.I18N.ja["cost_" + key + "_name"]));
      return row.all().find(n => n.tag === "input");
    };
    const paste = (n, s) => { n.value = s; n.selectionStart = s.length; n.fire("input"); return n.value; };
    const type = (n, s) => {
      n.value = ""; n.selectionStart = 0; n.fire("input");
      for(const c of s){ const p = n.selectionStart; n.value = n.value.slice(0, p) + c + n.value.slice(p); n.selectionStart = p + c.length; n.fire("input"); }
      return n.value;
    };
    const err = n => { if(!n.attrs["aria-describedby"]) return ""; const e = [...cards(), ...costs()].find(x => x.id === n.attrs["aria-describedby"]); return e ? e.textContent : ""; };
    return {A, d:A.state.deps[0], field, costInput, paste, type, err, panes:() => byId.panes.textContent, byId, costs};
  };
  // a complete deposit: USD 10,000, 4%, 365 days, no withholding, rate 150
  const ready = () => {
    const a = makeApp();
    a.A.state.start = "2026-12-01"; Object.assign(a.d, {end:"2027-12-01", wht:"0", compound:false}); a.A.renderAll();
    a.paste(a.field("f_fxStart"), "150"); a.paste(a.field("f_principal"), "10000"); a.paste(a.field("f_rate"), "4");
    return a;
  };
  const shown = a => /\+[\d,.]+ USD/.test(a.panes());
  check("the base case is calculated", /\+400\.00 USD/.test(ready().panes()), ready().panes().slice(0, 80));

  // N1 / N7: refused, nothing calculated, the text stays, both messages appear, and all of it clears after the fix
  for(const s of ["100万", "1億", "100k", "100 million", "1.000.000,50", "1.5.2", "5-5", "約100", "100万ドル", "1億円", "10万元", "100k$"]){
    const a = ready(), n = a.field("f_principal"); a.paste(n, s);
    check("N1 principal '" + s + "' -> no result", !shown(a), a.panes().slice(0, 60));
    eq("N1 principal '" + s + "' stays as typed", n.value, s);
    check("N1 principal '" + s + "' -> message", !!a.err(n) && a.err(n) === a.A.I18N.ja.num_unread);
    eq("N1 principal '" + s + "' marks the field", n.attrs["aria-invalid"], "true");
    check("N1 principal '" + s + "' is named in the results", a.panes().includes(a.A.I18N.ja.need_unread || "?") && a.panes().includes(a.A.I18N.ja.f_principal));
    a.paste(n, "1000000");
    check("N1 fixed after '" + s + "'", shown(a) && n.value === "1,000,000" && a.err(n) === "" && n.attrs["aria-invalid"] === undefined);
  }
  for(const key of ["f_fxStart", "f_tts", "f_ttb"]){
    const a = ready(), n = a.field(key); a.paste(n, "1万");
    check("N1 " + key + " '1万' -> no result", !shown(a)); check("N1 " + key + " -> message", !!a.err(n) && a.err(n) === a.A.I18N.ja.num_unread);
    check("N1 " + key + " is named in the results", a.panes().includes(a.A.I18N.ja[key]));
  }
  {
    const a = ready(), n = a.costInput("remitOut"); a.paste(n, "5万");
    check("N7 cost '5万' -> no result", !shown(a)); check("N7 cost -> message", !!a.err(n) && a.err(n) === a.A.I18N.ja.num_unread);
    check("N7 cost is named in the results", a.panes().includes(a.A.I18N.ja.cost_remitOut_name));
    check("N7 no cost total", !/USD/.test(a.d.__refs.total.textContent), a.d.__refs.total.textContent);
    a.paste(n, "50000"); check("N7 fixed: the cost is counted", /333\.33 USD/.test(a.d.__refs.total.textContent), a.d.__refs.total.textContent);
  }
  // only the deposit with the unread field loses its result
  {
    const a = ready(); a.A.state.deps.push(Object.assign({}, a.d, {principal:"100万", costs:JSON.parse(JSON.stringify(a.d.costs))})); a.A.renderAll();
    check("another deposit keeps its result", shown(a) && a.panes().includes(a.A.I18N.ja.need_unread || "?"));
  }
  // N2 / N3: typed one character at a time
  for(const [key, s, want] of [["f_fxStart", "159.50", "159.50"], ["f_principal", "10000.5", "10,000.5"], ["f_tts", "1234.56", "1,234.56"],
                               ["f_principal", "1000000", "1,000,000"], ["f_fxStart", "0.05", "0.05"], ["f_principal", "１０００．５", "1,000.5"]]){
    const a = ready(), n = a.field(key); eq("N2 typing " + s + " into " + key, a.type(n, s), want);
  }
  { const a = ready(); eq("N2 typing 12.5 into a cost", a.type(a.costInput("remitOut"), "12.5"), "12.5"); }
  // typing into the middle and deleting keep the caret beside the same digit
  {
    const a = ready(), n = a.field("f_principal"); a.paste(n, "1234.5"); n.value = "1,2934.5"; n.selectionStart = 4; n.fire("input");
    eq("caret: middle value", n.value, "12,934.5"); eq("caret: after the new digit", n.selectionStart, 4);
    n.value = "12,934."; n.selectionStart = 7; n.fire("input"); eq("caret: stays after the point", n.selectionStart, 7);
  }
  // a point typed into the middle: the commas after it were put there by the app, so they go
  for(const [was, pos, want, caret] of [["1595", 1, "1.595", 2], ["1234567", 5, "1,234.567", 6]]){
    const a = ready(), n = a.field("f_principal"); a.paste(n, was); const v = n.value;
    n.value = v.slice(0, pos) + "." + v.slice(pos); n.selectionStart = pos + 1; n.fire("input");
    eq("point typed into " + v, n.value, want); eq("caret after the point in " + want, n.selectionStart, caret); eq("no message for " + want, a.err(n), "");
  }
  // a pasted "1.000,50" stays refused while it is being edited down: the commas in it are the reader's
  {
    const a = ready(), n = a.field("f_principal"); a.paste(n, "1.000,50"); n.value = "1.00,50"; n.selectionStart = 2; n.fire("input");
    check("an unread number is not guessed while being edited", !shown(a) && n.value === "1.00,50" && a.err(n) !== "");
  }
  check("the message has an example for a rate too (ja, en)", /159\.50/.test(I18N.ja.num_unread) && /159\.50/.test(I18N.en.num_unread));
  // N4 / N5 / N8: what is still read
  for(const [s, want] of [["１００００", "10,000"], ["１，０００，０００", "1,000,000"], ["10、000", "10,000"], ["$10,000", "10,000"], ["USD 10,000", "10,000"],
                          ["10,000ドル", "10,000"], ["10,000 usd", "10,000"], ["￥10,000", "10,000"], ["10,000円", "10,000"], ["€10 000", "10,000"], ["US$10,000", "10,000"],
                          ...["10,000$", "10,000 €", "10,000៛", "10,000₫", "10,000 ¥", "10,000 dollars", "10,000 euros", "10,000 baht", "10,000 riel", "10,000元", "10,000ウォン", "10,000ポンド", "10,000香港ドル", "10,000ペソ", "10,000リエル", "10,000人民元", "10,000英ポンド", "10,000韓国ウォン", "10,000タイバーツ", "10,000 US dollars"].map(s => [s, "10,000"]),
                          ["-5000", "5,000"], ["ー5000", "5,000"]]){
    const a = ready(), n = a.field("f_principal"); eq("N4 principal '" + s + "'", a.paste(n, s), want);
    check("N4 principal '" + s + "' is calculated, no message", shown(a) && a.err(n) === "");
  }
  for(const s of ["4.5", "４．５", "4。5", "4.5%", "４．５％", " 4.5 "]){
    const a = ready(), n = a.field("f_rate"); a.paste(n, s);
    check("N4 rate '" + s + "' -> 4.5%", /\+450\.00 USD/.test(a.panes()) && a.err(n) === "", a.panes().slice(0, 60));
  }
  { const a = ready(); a.paste(a.field("f_rate"), ""); check("an empty rate is 0%, as before", /\+0\.00 USD/.test(a.panes())); }
  // N6: a decimal comma in a percentage
  for(const key of ["f_rate", "f_wht"]){
    const a = ready(), n = a.field(key); a.paste(n, "4,5");
    check("N6 " + key + " '4,5' -> no result", !shown(a)); check("N6 " + key + " -> message", !!a.err(n) && a.err(n) === a.A.I18N.ja.num_unread_pct);
  }
  // IME: nothing is rewritten and no message appears until the conversion is committed
  {
    const a = ready(), n = a.field("f_principal"); n.value = "１００００"; n.selectionStart = 5; n.fire("input", true);
    eq("IME: digits are left alone", n.value, "１００００"); n.fire("compositionend"); eq("IME: after the commit", n.value, "10,000");
    n.value = "100まん"; n.fire("input", true); eq("IME: no message while converting", a.err(n), ""); check("IME: no stale result while converting", !shown(a));
    n.value = "100万"; n.fire("compositionend"); check("IME: message after the commit", !!a.err(n));
  }
  // a redraw, the other language and a shared link keep the unread text and its message
  {
    const a = ready(); a.paste(a.field("f_principal"), "100万"); a.paste(a.costInput("remitOut"), "5万"); a.A.lang("en");
    const n = a.field("f_principal"); eq("language switch keeps the text", n.value, "100万");
    check("language switch translates the message", !!a.err(n) && a.err(n) === a.A.I18N.en.num_unread);
    const b = makeApp("#s=" + a.A.encodeState());
    eq("shared link keeps the unread principal", b.field("f_principal").value, "100万"); check("shared link: message and no result", !!b.err(b.field("f_principal")) && !shown(b));
    eq("shared link keeps the unread cost", b.costInput("remitOut").value, "5万");
  }
  // every number field is tied to its own live message
  {
    const a = ready(), ins = [...a.byId.cards.all(), ...a.byId.costcols.all()].filter(n => n.tag === "input" && n.type === "text");
    const ids = ins.map(n => n.attrs["aria-describedby"]), nodes = [...a.byId.cards.all(), ...a.byId.costcols.all()];
    eq("number fields found", ins.length, 6 + a.A.COSTS.filter(c => !c.spread).length);   // rate at the start, principal, annual rate, withholding, TTS, TTB + costs
    check("each has its own message", ids.every(Boolean) && new Set(ids).size === ids.length);
    check("messages are polite live regions", ids.every(i => { const e = nodes.find(n => n.id === i); return e && e.attrs["aria-live"] === "polite"; }));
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
