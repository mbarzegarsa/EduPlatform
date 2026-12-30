"use strict";

// ============================================
// student-report-cards (app.js)
// استخراج: دقیقاً منطق failedstudents (app.js)
// هدف: یافتن دانش‌آموزان → جداسازی/ادغام کارنامه‌های منتخب با pdf-lib
// ============================================

const WORKER_READY = (async () => {
  const candidates = [
    "../assets/js/pdf.worker.min.js",
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js",
  ];
  for (const src of candidates) {
    try {
      const blob = await (await fetch(src)).blob();
      if (blob.size < 500000) continue;
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
      return;
    } catch (e) { /* try next */ }
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = candidates[candidates.length - 1];
})();

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const DIGIT_MAP = {};
[...AR_DIGITS].forEach((ch, i) => DIGIT_MAP[ch] = String(i));
[...FA_DIGITS].forEach((ch, i) => DIGIT_MAP[ch] = String(i));
const CHAR_MAP = {
  "ي": "ی", "ى": "ی", "ك": "ک",
  "ۀ": "ه", "ة": "ه", "أ": "ا", "إ": "ا", "آ": "آ",
  "\u064B": "", "\u064C": "", "\u064E": "", "\u064F": "",
  "\u0650": "", "\u0651": "", "\u0652": "", "\u0653": "",
  "\u0654": "", "\u0655": "", "\u200D": "",
};
const NORM_MAP = Object.assign({}, CHAR_MAP, DIGIT_MAP);

function translateChars(s, map) {
  let out = "";
  for (const ch of s) out += (map[ch] !== undefined ? map[ch] : ch);
  return out;
}

function normalize(text) {
  if (!text) return "";
  let s = text.normalize("NFKC");
  s = translateChars(s, NORM_MAP);
  return s.replace(/\s+/g, " ").trim();
}

function faDigitsToAscii(text) {
  if (!text) return "";
  return translateChars(text, DIGIT_MAP);
}

function toFloat(raw) {
  if (raw === null || raw === undefined) return null;
  let s = normalize(raw).replace(/\//g, ".").replace(/٫/g, ".");
  s = s.replace(/[^0-9.]/g, "");
  if (!s || s === ".") return null;
  const v = parseFloat(s);
  if (isNaN(v)) return null;
  return Math.round(v * 100) / 100;
}

const X_RADIF = [574, 600];
const X_CODE = [546, 574];
const X_NAME = [444, 546];
const X_VAHED = [408, 444];
const X_GHABOULI = [380, 408];
const X_TATBIGH = [346, 380];
const X_NAHAYI = [310, 346];
const ROW_TOL = 4.6;

const KOLI_YEAR_ZONES = [[262, 294], [296, 328], [330, 352]];

function pickKoliNahayi(rw) {
  const scoreRe = /^[\u06F0-\u06F90-9]{1,2}(?:\/[\u06F0-\u06F90-9]{1,2})?$/;
  let fz = -1;
  outer:
  for (const w of rw) {
    if (w.t !== "مردود") continue;
    for (let gi = 0; gi < KOLI_YEAR_ZONES.length; gi++) {
      const z = KOLI_YEAR_ZONES[gi];
      if (w.x >= z[0] && w.x < z[1]) { fz = gi; break outer; }
    }
  }
  const grab = gi => {
    const z = KOLI_YEAR_ZONES[gi];
    const c = rw.filter(w => w.x >= z[0] && w.x < z[1] && scoreRe.test(w.t));
    return c.length ? c[0].t : "";
  };
  if (fz >= 0) { const t = grab(fz); if (t) return t; }
  for (let gi = 0; gi < KOLI_YEAR_ZONES.length; gi++) { const t = grab(gi); if (t) return t; }
  return "";
}

const PX_RADIF = [566, 600];
const PX_CODE = [540, 566];
const PX_VAHED = [338, 362];
const PX_NAHAYI = [306, 334];
const PX_NATIJE = [70, 112];
const PX_MOLAHEZA = [10, 76];

const RE_CODE = /^\d{4,6}$/;

const PAYE_BY_PREFIX = { "1": "دهم", "2": "یازدهم", "3": "دوازدهم" };
const PAYE_BY_CODE = { "10": "دهم", "11": "یازدهم", "12": "دوازدهم" };

function cleanName(name) {
  let s = normalize(name);
  s = s.split("****").join("").split("----").join("");
  s = s.replace(/\s*\d{4,6}\s*$/, "");
  s = s.replace(/^\s*[123]\s+/, "");
  s = s.replace(/^\s*[123](?=[\u0600-\u06FF(])/, "");
  s = s.replace(/^\s*\d{2,6}\s+(?=[\u0600-\u06FF])/, "");
  s = s.replace(/\(/g, " (").replace(/\)/g, ") ");
  return s.replace(/\s+/g, " ").trim();
}

function payeOf(code, prefixDigit) {
  const p = PAYE_BY_CODE[String(code).slice(0, 2)];
  if (p) return p;
  if (prefixDigit) return PAYE_BY_PREFIX[prefixDigit] || "";
  return "";
}

function tenDigitNums(ln) {
  const out = [];
  const re = /(?<![\p{L}\p{N}_])\d{10}(?![\p{L}\p{N}_])/gu;
  let m;
  while ((m = re.exec(ln))) out.push(m[0]);
  return out;
}

function extractHeader(textNorm) {
  const h = { first_name: "", family_name: "", father_name: "",
              national_id: "", student_code: "", reshte: "" };
  const lines = textNorm.split("\n").map(l => l.trim()).filter(Boolean);

  const JUNK = new Set(["بسمه", "تعالی", "استان", "جمهوری", "اسلامی", "ایران",
                        "وزارت", "آموزش", "پرورش", "منطقه", "ه", "و"]);

  function val(left) {
    const words = left.split(/\s+/).filter(Boolean);
    while (words.length && (JUNK.has(words[0]) || /^[\d/%:-]+$/.test(words[0])))
      words.shift();
    return words.join(" ");
  }

  const NOISE = ["نام خانوادگی", "جمهوری اسلامی ایران", "بسمه تعالی",
                 "وزارت آموزش و پرورش", "آموزش و پرورش", "ریز نمرات",
                 "دوره متوسطه دوم", "متوسطه دوم", "منطقه", "محل صدور",
                 "محل تولد", "متولد", "ش شناسنامه", "شناسنامه", "کد ملی",
                 "کد دانش آموز", "سال تحصیلی", "دوره تابستان", "تابستان",
                 "نوع مدرسه", "شاخه", "استان", "آموزشگاه"];

  function deepClean(s) {
    s = normalize(s);
    for (const t of NOISE) s = s.split(t).join(" ");
    const toks = s.split(/\s+/).filter(Boolean);
    const merged = [];
    for (const tok of toks) {
      const prevTok = merged[merged.length - 1];
      if (prevTok &&
          ((/[\u0600-\u06FF]$/.test(prevTok) && /^\d/.test(tok)) ||
           (/\d$/.test(prevTok) && /^[\u0600-\u06FF]/.test(tok))))
        merged[merged.length - 1] = prevTok + tok;
      else
        merged.push(tok);
    }
    return merged.filter(w => w && !/\d/.test(w) && !JUNK.has(w)).join(" ");
  }

  function find(labelRe) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(
        new RegExp("([^:\\n]{1,60}?)\\s*:\\s*(?:" + labelRe + ")\\s*(?![\\u0600-\\u06FF])"));
      if (m) return [i, m[1]];
    }
    return [null, null];
  }

  let v = find("نام\\s+خانوادگی")[1];
  if (v) h.family_name = val(v);
  v = find("نام\\s+پدر")[1];
  if (v) h.father_name = deepClean(v);
  v = find("نام(?!\\s+(?:خانوادگی|پدر|مدرسه|درس))")[1];
  if (v) h.first_name = val(v);

  for (const ln of lines) {
    const m = ln.match(/(\d{6,12})\s*:\s*کد\s+ملی/);
    if (m) { h.national_id = m[1]; break; }
  }
  if (!h.national_id) {
    (function () {
      for (const ln of lines) {
        const nums = tenDigitNums(ln);
        if (nums.length >= 2 && ln.includes("ملی")) { h.national_id = nums[0]; return; }
      }
      for (const ln of lines) {
        const nums = tenDigitNums(ln);
        if (nums.length) { h.national_id = nums[0]; return; }
      }
    })();
  }

  for (const ln of lines) {
    const m = ln.match(/کد\s+دانش\s+آموز\s*:?\s*(\d{5,12})/);
    if (m) { h.student_code = m[1]; break; }
  }

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^:?\s*رشته\s*$/.test(ln) && i > 0) {
      h.reshte = deepClean(lines[i - 1].replace(/\s*\d{3,6}\s*$/, ""));
      break;
    }
    let m = ln.match(/([\u0600-\u06FF][\u0600-\u06FF\s]{1,40}?)\s*\d{3,6}\s*:\s*رشته/);
    if (!m)
      m = ln.match(/([\u0600-\u06FF][\u0600-\u06FF\s]{1,40}?)[\s\u200c]*(?:\d{3,6}\s*)?:\s*رشته/);
    if (m) { h.reshte = deepClean(m[1]); break; }
  }
  return h;
}

const HDR_STOP_LABELS = new Set(["استان", "منطقه", "آموزشگاه", "شاخه", "رشته", "دوره",
  "سال تحصیلی", "نوع مدرسه", "متولد", "محل صدور", "محل تولد", "پایه",
  "نام", "نام خانوادگی", "نام پدر", "ش شناسنامه", "شناسنامه",
  "کد ملی", "کد دانش آموز", "کد دانش آموزی", "جنسیت", "ردیف"]);

function extractSpanHeader(linesArr) {
  const CAPTURE = ["استان", "منطقه", "آموزشگاه", "شاخه", "رشته", "دوره",
                   "سال تحصیلی", "نوع مدرسه", "متولد", "محل صدور", "محل تولد", "پایه"];
  const out = {};
  const yearCands = [];
  const cleanTok = t => normalize(t).replace(/:/g, " ").replace(/\s+/g, " ").trim();
  const isStop = n => {
    if (HDR_STOP_LABELS.has(n)) return true;
    for (const l of HDR_STOP_LABELS) if (n.startsWith(l + " ")) return true;
    return false;
  };
  for (const line of linesArr) {
    const toks = line.map(p => ({ x: p.x, n: cleanTok(p.s !== undefined ? p.s : p.str) }))
                     .filter(t => t.n && t.n !== ":");
    if (!toks.length) continue;
    const joined = toks.map(t => t.n).join("");
    if (toks.some(t => t.n === "ردیف") ||
        joined.includes("نام درس") || joined.includes("کد درس")) break;
    toks.sort((a, b) => b.x - a.x);
    for (let i = 0; i < toks.length; i++) {
      const n = toks[i].n;
      if (/^[\u06F0-\u06F90-9]{3,4}-?$/.test(n) && toks[i].x >= 495 && toks[i].x <= 570)
        yearCands.push(n);
      for (const lbl of CAPTURE) {
        if (out[lbl]) continue;
        if (n === lbl || n.startsWith(lbl + " ")) {
          const parts = [];
          if (n.length > lbl.length) parts.push(n.slice(lbl.length).trim());
          for (let j = i + 1; j < toks.length; j++) {
            if (isStop(toks[j].n)) break;
            parts.push(toks[j].n);
          }
          out[lbl] = parts.join(" ");
        }
      }
    }
  }
  const map = { "استان": "province", "منطقه": "district", "آموزشگاه": "school",
                "شاخه": "branch", "رشته": "reshte", "دوره": "period",
                "سال تحصیلی": "edu_year", "نوع مدرسه": "school_type",
                "متولد": "birth_date", "محل صدور": "issue_place", "محل تولد": "birth_place",
                "پایه": "paye_name" };
  const rec = {};
  for (const [fa, en] of Object.entries(map))
    if (out[fa]) rec[en] = faDigitsToAscii(normalize(out[fa])).replace(/\s+/g, " ").trim();
  const stripCode = v => v.replace(/^\d{1,6}\s+/, "").trim();
  if (rec.school) {
    const m = rec.school.match(/^(\d{4,10})\s+(.+)$/);
    if (m) { rec.school_code = m[1]; rec.school = m[2]; }
  }
  if (rec.reshte) rec.reshte = stripCode(rec.reshte);
  if (rec.province) rec.province = stripCode(rec.province);
  if (rec.district) rec.district = stripCode(rec.district);
  const nums = [];
  const grab = t => { const m = String(t).match(/\d{2,4}/g); if (m) nums.push(...m.map(Number)); };
  if (rec.edu_year) grab(rec.edu_year);
  yearCands.forEach(grab);
  if (nums.length) {
    let uniq = [...new Set(nums)].sort((a, b) => a - b);
    if (uniq.length > 2) uniq = uniq.slice(-2);
    rec.edu_year = uniq
      .map(n => { let s = String(n); if (s.length === 3) s = "1" + s; if (s.length === 2) s = "14" + s; return s; })
      .join("-");
  }
  for (const k of Object.keys(rec)) if (!rec[k]) delete rec[k];
  return rec;
}

function zoneJoin(rowWords, zone) {
  const xs = rowWords.filter(w => w.x >= zone[0] && w.x < zone[1]);
  if (!xs.length) return "";
  xs.sort((a, b) => a.x - b.x);
  return xs.map(t => t.t).join("").trim();
}

function nameFromSpans(spans, yCenter) {
  let best = "", bestLen = 0;
  for (const sp of spans) {
    if (Math.abs(sp.y - yCenter) > ROW_TOL) continue;
    if (sp.x >= X_NAME[0] - 14 && sp.x < X_NAME[1]) {
      const t = sp.txt.trim();
      const nl = normalize(t).length;
      if (nl > bestLen) { best = t; bestLen = nl; }
    }
  }
  return best;
}

// مثل tryParse در failedstudents/app.js — بدون بازسازی وارونه‌ی متن
function tryParse(items, sourceFile, pageIndex) {
  const pts = items.map(it => ({
    x: it.transform[4], y: it.transform[5], str: it.str,
    w: it.width || 0, fs: Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 10,
  }));
  pts.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const linesArr = [];
  let curY = null, curLine = null;
  for (const p of pts) {
    if (curLine === null || Math.abs(p.y - curY) > 2.5) {
      curLine = [];
      linesArr.push(curLine);
      curY = p.y;
    }
    curLine.push(p);
  }
  const rawText = linesArr
    .map(l => {
      l.sort((a, b) => a.x - b.x);
      const parts = [];
      l.forEach(p => {
        const orig = p.str.trim();
        if (!orig) return;
        let s = orig, colon = false;
        const nrm = normalize(orig);
        if (orig.endsWith(":") && /[\u0600-\u06FF]/.test(nrm) && !/\d/.test(nrm)) {
          s = orig.slice(0, -1).trim();
          colon = true;
        }
        if (colon) {
          parts.push({ x: p.x, w: 0, fs: p.fs, s: ":" });
          if (s) parts.push({ x: p.x, w: p.w, fs: p.fs, s: s });
        } else {
          parts.push({ x: p.x, w: p.w, fs: p.fs, s: s });
        }
      });
      let out = "", prevEnd = null, prevFs = 10;
      for (const q of parts) {
        const sep = prevEnd !== null && (q.x - prevEnd) > 0.15 * prevFs ? " " : "";
        out += sep + q.s;
        prevEnd = q.x + q.w;
        prevFs = q.fs;
      }
      return out;
    })
    .join("\n");
  const textNorm = normalize(rawText);
  const header = Object.assign(extractHeader(textNorm), extractSpanHeader(linesArr));

  if (!(header.family_name || header.national_id)) return null;

  const words = [];
  const spans = [];
  const reCodeTok = /^\d{4,6}$/;
  for (const it of items) {
    const x0 = it.transform[4], y = it.transform[5], w = it.width || 0;
    spans.push({ x: x0, y: y, txt: it.str });
    const s = it.str, total = Math.max(s.length, 1);
    const re = /\S+/g;
    let m;
    while ((m = re.exec(s))) {
      const nw = normalize(m[0]);
      if (!nw) continue;
      words.push({ x: x0 + w * (m.index / total), y: y, t: nw });
      const rest = s.slice(m.index + m[0].length).replace(/\s+/g, "");
      if (reCodeTok.test(nw) && (m.index > 0 || rest)) {
        const xe = (x0 + w) - w * ((m.index + m[0].length) / total);
        words.push({ x: xe, y: y, t: nw });
      }
    }
  }

  const codeWords = words
    .filter(w => w.x >= X_CODE[0] && w.x < X_CODE[1] && RE_CODE.test(w.t))
    .map(w => ({ y: w.y, code: w.t }));
  codeWords.sort((a, b) => a.y - b.y);

  const rowPts = [];
  let lastY = null;
  for (const cw of codeWords) {
    if (lastY !== null && Math.abs(cw.y - lastY) <= ROW_TOL) continue;
    lastY = cw.y;
    rowPts.push(cw);
  }

  const courses = [];
  for (const pt of rowPts) {
    const yCenter = pt.y, code = pt.code;
    const rw = words.filter(w => Math.abs(w.y - yCenter) <= ROW_TOL);
    const radifW = rw.filter(w => w.x >= X_RADIF[0]);
    const vahedRaw = zoneJoin(rw, X_VAHED);
    const ghabooliRaw = zoneJoin(rw, X_GHABOULI);
    const tatbighRaw = zoneJoin(rw, X_TATBIGH);
    const mardod = rw.some(w => w.t === "مردود");
    const nahayiRaw = mardod ? ghabooliRaw : pickKoliNahayi(rw);

    const nameZoneWs = rw.filter(w => w.x >= X_NAME[0] && w.x < X_NAME[1])
                         .sort((a, b) => a.x - b.x);
    let prefixDigit = null;
    if (nameZoneWs.length) {
      const lm = nameZoneWs[0];
      if ((lm.t === "1" || lm.t === "2" || lm.t === "3") && lm.x < X_NAME[0] + 26)
        prefixDigit = lm.t;
    }

    let name = cleanName(nameFromSpans(spans, yCenter));
    if (!name)
      name = cleanName(nameZoneWs.slice().sort((a, b) => b.x - a.x)
                              .map(t => t.t).join(" "));
    if (!name) continue;

    const nahayi = toFloat(nahayiRaw) !== null ? toFloat(nahayiRaw) : toFloat(ghabooliRaw);

    let status = "";
    if (mardod) status = "مردود";
    else if (nahayi !== null || toFloat(tatbighRaw) !== null) status = "قبول";

    courses.push({
      radif: radifW.length ? radifW[0].t : "",
      code: code,
      name: name,
      paye: payeOf(code, prefixDigit),
      vahed: toFloat(vahedRaw),
      vahed_raw: faDigitsToAscii(vahedRaw),
      nahayi: nahayi,
      nahayi_raw: faDigitsToAscii(nahayiRaw || ghabooliRaw),
      status: status,
      source_file: sourceFile,
      page: pageIndex + 1,
    });
  }
  return Object.assign({}, header, { courses: courses });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g,
    m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

const STUDENT_FIELDS = ["first_name", "family_name", "father_name",
                        "national_id", "student_code", "reshte",
                        "province", "district", "school", "school_code",
                        "branch", "period", "edu_year", "school_type",
                        "birth_date", "issue_place", "birth_place", "paye_name"];

function identityKey(ps) {
  const nid = ps.national_id || "";
  if (nid) return "nid:" + nid;
  return ["name", ps.family_name || "", ps.first_name || "",
          ps.father_name || ""].join(":|:");
}

// ============================================
// STATE
// ============================================
let STATE = {
  studentMap: new Map(),
  fileDocs: [],
  fileBuffers: [],
  fileNames: []
};
const selectedKeys = new Set();

// ============================================
// PROCESS FILES
// ============================================
async function processFiles(fileList) {
  await WORKER_READY;

  const studentMap = new Map();
  const fileDocs = [];
  const fileBuffers = [];
  const fileNames = [];

  for (let fi = 0; fi < fileList.length; fi++) {
    const f = fileList[fi];
    const buf = await f.arrayBuffer();
    const u8 = new Uint8Array(buf);
    fileNames.push(f.name);

    let pdfDoc = null;
    const PDFDocument = window.PDFLib?.PDFDocument || window.PDFDocument || (window.pdfLib && window.pdfLib.PDFDocument) || window.pdfLib;
    if (PDFDocument) {
      try { pdfDoc = await PDFDocument.load(u8); } catch (e) { console.error("pdf-lib load error", f.name, e); }
    }
    fileDocs.push({ doc: pdfDoc, index: fi });

    const u8Text = u8.slice();
    fileBuffers.push(u8);
    const doc = await pdfjsLib.getDocument({ data: u8Text }).promise;
    try {
      for (let pi = 1; pi <= doc.numPages; pi++) {
        const page = await doc.getPage(pi);
        const tc = await page.getTextContent();
        const items = tc.items.filter(it => typeof it.str === "string" && it.str.trim());
        if (!items.length) continue;
        const ys = items.map(it => it.transform[5]);
        const midY = (Math.max(...ys) + Math.min(...ys)) / 2;

        const topItems = items.filter(it => it.transform[5] >= midY);
        const botItems = items.filter(it => it.transform[5] < midY);

        const extractFrom = (halfItems, half) => {
          if (!halfItems.length) return;
          const rec = tryParse(halfItems, f.name, pi - 1);
          if (!rec) return;
          const key = identityKey(rec);
          let st = studentMap.get(key);
          if (!st) {
            st = { key: key, national_id: "", occurrences: [], courses: [], first_name: "", family_name: "", father_name: "", student_code: "", reshte: "" };
            studentMap.set(key, st);
          }
          for (const fld of STUDENT_FIELDS)
            if (!st[fld] && rec[fld]) st[fld] = rec[fld];
          if (!st.courses) st.courses = [];
          st.courses.push(...(rec.courses || []));
          st.occurrences.push({ fileIndex: fi, pageIndex: pi, half: half, midY: midY });
        };

        extractFrom(topItems, "top");
        extractFrom(botItems, "bottom");
      }
    } finally {
      doc.destroy();
    }
  }

  STATE = { studentMap, fileDocs, fileBuffers, fileNames };
  return STATE;
}

// ============================================
// FILTERS
// ============================================
let currentFilters = { q: "", reshte: "", paye: "" };

function studentPaye(s) {
  const raw = normalize(s.paye_name || "");
  if (/دوازدهم/.test(raw)) return "دوازدهم";
  if (/یازدهم/.test(raw)) return "یازدهم";
  if (/دهم/.test(raw)) return "دهم";
  const counts = new Map();
  for (const c of (s.courses || [])) {
    if (!c.paye) continue;
    counts.set(c.paye, (counts.get(c.paye) || 0) + 1);
  }
  let best = "", bestN = 0;
  for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
  return best;
}

function applyFilters(students) {
  let list = students.slice();
  const q = currentFilters.q.trim();
  if (q) {
    const ql = q.toLowerCase();
    list = list.filter(s =>
      [s.first_name, s.family_name, s.father_name,
       s.national_id, s.student_code, s.reshte]
        .join(" ").toLowerCase().includes(ql));
  }
  if (currentFilters.reshte) {
    list = list.filter(s => s.reshte === currentFilters.reshte);
  }
  if (currentFilters.paye) {
    list = list.filter(s => studentPaye(s) === currentFilters.paye);
  }
  return list;
}

function fillFilterOptions(students) {
  const reshtes = [...new Set(students.map(s => s.reshte).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "fa"));
  const payes = [...new Set(students.map(studentPaye).filter(Boolean))]
    .sort((a, b) => {
      const order = { "دهم": 1, "یازدهم": 2, "دوازدهم": 3 };
      return (order[a] || 9) - (order[b] || 9);
    });

  const reshteSel = document.getElementById("f-reshte");
  if (reshteSel) {
    const rv = currentFilters.reshte;
    reshteSel.innerHTML = '<option value="">همه رشته‌ها</option>';
    reshtes.forEach(r => {
      const o = document.createElement("option");
      o.value = r; o.textContent = r; reshteSel.appendChild(o);
    });
    if ([...reshteSel.options].some(o => o.value === rv)) reshteSel.value = rv;
  }

  const payeSel = document.getElementById("f-paye");
  if (payeSel) {
    const pv = currentFilters.paye;
    payeSel.innerHTML = '<option value="">همه پایه‌ها</option>';
    payes.forEach(p => {
      const o = document.createElement("option");
      o.value = p; o.textContent = p; payeSel.appendChild(o);
    });
    if ([...payeSel.options].some(o => o.value === pv)) payeSel.value = pv;
  }
}

// ============================================
// RENDER STUDENT LIST
// ============================================
function renderStudents() {
  const resultDiv = document.getElementById("result");
  const statsDiv = document.getElementById("stats");
  const filtersDiv = document.getElementById("filters");
  const mergeBtn = document.getElementById("btn-merge");
  const countView = document.getElementById("count-view");
  const studentMap = STATE.studentMap;

  if (!studentMap || studentMap.size === 0) {
    resultDiv.innerHTML = `<div class="panel empty">دانش‌آموزی یافت نشد.</div>`;
    statsDiv.classList.add("hidden");
    filtersDiv.classList.add("hidden");
    mergeBtn.disabled = true;
    countView.textContent = "";
    return;
  }

  const students = [...studentMap.values()].sort((a, b) =>
    (b.national_id || "").localeCompare(a.national_id || "")
  );

  document.getElementById("st-files").textContent = STATE.fileNames.length;
  document.getElementById("st-pages").textContent = students.reduce((t, s) => t + s.occurrences.length, 0);
  document.getElementById("st-cards").textContent = students.reduce((t, s) => t + s.occurrences.length, 0);
  document.getElementById("st-students").textContent = studentMap.size;
  statsDiv.classList.remove("hidden");
  filtersDiv.classList.remove("hidden");
  fillFilterOptions(students);
  mergeBtn.disabled = selectedKeys.size === 0;

  const list = applyFilters(students);

  let rows = "";
  let idx = 0;
  for (const s of list) {
    idx++;
    const key = s.key;
    const checked = selectedKeys.has(key);
    const nameParts = [s.first_name, s.family_name].filter(Boolean).join(" ");
    const displayName = nameParts || "—";
    const subParts = [];
    if (s.father_name) subParts.push(`پدر: ${s.father_name}`);
    if (s.student_code) subParts.push(`کد دا: ${s.student_code}`);
    if (s.reshte) subParts.push(`رشته: ${s.reshte}`);
    const subLine = subParts.join("  |  ");

    const occItems = s.occurrences.map(o => {
      const fname = STATE.fileNames[o.fileIndex] || `فایل ${o.fileIndex + 1}`;
      const halfLabel = o.half === "top" ? "نیمه بالا" : "نیمه پایین";
      const shortHalf = o.half === "top" ? "بالا" : "پایین";
      const title = `فایل: ${fname} — صفحه ${o.pageIndex} — ${halfLabel}`;
      return `<div class="src-item" title="${esc(title)}">
        <i class="fas fa-file-pdf"></i>
        <span class="src-name" dir="ltr">${esc(fname)}</span>
        <span class="src-meta">صفحه ${o.pageIndex} · ${shortHalf}</span>
      </div>`;
    }).join("");

    const payeLabel = studentPaye(s) || "—";

    rows += `
    <tr data-key="${esc(key)}"${checked ? " class='selected-row'" : ""}>
      <td class="col-sel"><input type="checkbox" class="sel-stu" data-key="${esc(key)}"${checked ? " checked" : ""}></td>
      <td>${idx}</td>
      <td class="name-cell"><b>${esc(displayName)}</b>${subLine ? `<br><small class="sub">${esc(subLine)}</small>` : ""}</td>
      <td class="nid" dir="ltr">${esc(s.national_id || "—")}</td>
      <td class="nid" dir="ltr">${esc(s.student_code || "—")}</td>
      <td>${esc(s.reshte || "—")}</td>
      <td>${esc(payeLabel)}</td>
      <td>${s.occurrences.length}</td>
      <td class="src"><div class="src-list">${occItems}</div></td>
      <td class="col-act"><button class="btn-merge-one" data-key="${esc(key)}" title="جداسازی کارنامه این دانش‌آموز"><i class="fas fa-copy"></i></button></td>
    </tr>`;
  }
  resultDiv.innerHTML = `<div class="table-scroll"><table>
    <thead><tr>
      <th class="col-sel"><input type="checkbox" id="sel-all" title="انتخاب/حذف همه"></th>
      <th>#</th><th>دانش‌آموز</th><th>کد ملی</th><th>کد دانش‌آموز</th>
      <th>رشته</th><th>پایه</th><th>تعداد کارنامه</th><th>منبع (فایل / صفحه / نیمه)</th>
      <th class="col-act">عملیات</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;

  document.querySelectorAll(".sel-stu").forEach(cb => {
    cb.addEventListener("change", () => {
      const k = cb.dataset.key;
      cb.checked ? selectedKeys.add(k) : selectedKeys.delete(k);
      const sa = document.getElementById("sel-all");
      if (sa) sa.checked = [...document.querySelectorAll(".sel-stu")].every(c => c.checked);
      mergeBtn.disabled = selectedKeys.size === 0;
      document.querySelectorAll("tr[data-key]").forEach(tr =>
        tr.classList.toggle("selected-row", selectedKeys.has(tr.dataset.key))
      );
    });
  });
  document.getElementById("sel-all").addEventListener("change", e => {
    const check = e.target.checked;
    document.querySelectorAll(".sel-stu").forEach(cb => {
      cb.checked = check;
      check ? selectedKeys.add(cb.dataset.key) : selectedKeys.delete(cb.dataset.key);
    });
    mergeBtn.disabled = selectedKeys.size === 0;
    document.querySelectorAll("tr[data-key]").forEach(tr =>
      tr.classList.toggle("selected-row", check)
    );
  });

  document.querySelectorAll(".btn-merge-one").forEach(btn => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.key;
      selectedKeys.clear();
      selectedKeys.add(k);
      const cb = document.querySelector(`.sel-stu[data-key="${CSS.escape(k)}"]`);
      if (cb) cb.checked = true;
      document.querySelectorAll("tr[data-key]").forEach(tr =>
        tr.classList.toggle("selected-row", selectedKeys.has(tr.dataset.key))
      );
      mergeBtn.disabled = selectedKeys.size === 0;
      mergeStudent();
    });
  });

  const vis = list.length;
  countView.textContent = `نمایش ${vis} از ${students.length} دانش‌آموز`;
}

// ============================================
// MERGE STUDENT CARDS
// ============================================
async function buildMergedPdf(st) {
  const PDFDocument = window.PDFLib?.PDFDocument || window.PDFDocument || (window.pdfLib && window.pdfLib.PDFDocument) || window.pdfLib;
  if (!PDFDocument) throw new Error("pdf-lib لود نشده است.");
  const ordered = [...st.occurrences].sort((a, b) => {
    if (a.fileIndex !== b.fileIndex) return a.fileIndex - b.fileIndex;
    if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
    return a.half === "top" ? -1 : 1;
  });
  const pdfDoc = await PDFDocument.create();
  const A4_W = 595, A4_H = 842;
  const OUT_MID = A4_H / 2;
  const embeddedPages = [];

  for (let i = 0; i < ordered.length; i++) {
    const o = ordered[i];
    const fDoc = STATE.fileDocs[o.fileIndex]?.doc;
    if (!fDoc) continue;
    const srcPage = fDoc.getPage(o.pageIndex - 1);
    const pw = srcPage.getWidth();
    const ph = srcPage.getHeight();
    const midY = Math.max(0, Math.min(ph, o.midY));

    const bbox = o.half === "top"
      ? { left: 0, bottom: midY, right: pw, top: ph }
      : { left: 0, bottom: 0, right: pw, top: midY };

    const embedded = await pdfDoc.embedPage(srcPage, bbox);
    embeddedPages.push(embedded);
  }

  const pagesNeeded = Math.ceil(embeddedPages.length / 2);
  for (let pi = 0; pi < pagesNeeded; pi++) {
    const outPage = pdfDoc.addPage();
    outPage.setSize(A4_W, A4_H);
    for (let j = 0; j < 2; j++) {
      const idx = pi * 2 + j;
      if (idx >= embeddedPages.length) break;
      const emb = embeddedPages[idx];
      const isTop = (j === 0);
      const slotY = isTop ? OUT_MID : 0;
      const scale = Math.min(A4_W / emb.width, OUT_MID / emb.height);
      const dw = emb.width * scale;
      const dh = emb.height * scale;
      outPage.drawPage(emb, {
        x: (A4_W - dw) / 2,
        y: slotY + (OUT_MID - dh) / 2,
        xScale: scale,
        yScale: scale,
      });
    }
  }
  return await pdfDoc.save();
}

function downloadPdfBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); document.body.removeChild(a); }, 400);
}

async function mergeStudent() {
  if (selectedKeys.size === 0) return;
  const keys = [...selectedKeys];
  const targets = keys
    .map(k => ({ key: k, st: STATE.studentMap.get(k) }))
    .filter(t => t.st && t.st.occurrences.length);
  if (!targets.length) {
    showMsg("دانش\u200Cآموز یافت نشد.", false);
    return;
  }

  if (targets.length === 1) {
    const st = targets[0].st;
    const ordered = [...st.occurrences].sort((a, b) => {
      if (a.fileIndex !== b.fileIndex) return a.fileIndex - b.fileIndex;
      if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
      return a.half === "top" ? -1 : 1;
    });
    if (ordered.length > 1) {
      const list = ordered.map((o, i) => `${i + 1}. فایل ${STATE.fileNames[o.fileIndex]} - صفحه ${o.pageIndex} (نیمه ${o.half === "top" ? "بالا" : "پایین"})`).join("\n");
      if (!confirm(`این دانش\u200Cآموز ${ordered.length} کارنامه دارد:\n${list}\n\nادغام شود؟`)) return;
    }
  } else {
    const list = targets.map((t, i) => {
      const name = [t.st.first_name, t.st.family_name].filter(Boolean).join(" ") || t.st.national_id || "—";
      return `${i + 1}. ${name} (${t.st.occurrences.length} کارنامه)`;
    }).join("\n");
    if (!confirm(`${targets.length} دانش\u200Cآموز انتخاب شده است:\n${list}\n\nادغام و دانلود برای همه انجام شود؟`)) return;
  }

  setLoader(true);
  try {
    let count = 0;
    for (let i = 0; i < targets.length; i++) {
      const { key, st } = targets[i];
      const bytes = await buildMergedPdf(st);
      const displayName = [st.first_name, st.family_name].filter(Boolean).join("_") || st.national_id || "student";
      downloadPdfBytes(bytes, `کارنامه_${displayName}_${st.national_id || key}.pdf`);
      count++;
      if (i < targets.length - 1) await new Promise(r => setTimeout(r, 300));
    }
    showMsg(targets.length === 1
      ? `فایل PDF کارنامه ${esc([targets[0].st.first_name, targets[0].st.family_name].filter(Boolean).join("_") || targets[0].st.national_id || "student")} دانلود شد.`
      : `${count} فایل PDF کارنامه دانلود شد.`, true);
  } catch (e) {
    console.error("merge error:", e);
    showMsg("خطا در ادغام: " + e.message, false);
  } finally {
    setLoader(false);
  }
}

// ============================================
// UI HELPERS
// ============================================
function showMsg(text, ok) {
  const msg = document.getElementById("msg");
  msg.textContent = text || "";
  msg.className = ok ? "ok" : (text ? "err" : "");
}
function setLoader(on) {
  const loader = document.getElementById("loader");
  loader.classList.toggle("hidden", !on);
  document.querySelectorAll("button").forEach(b => b.disabled = on);
}

// ============================================
// INIT
// ============================================
document.addEventListener('DOMContentLoaded', () => {
  const fileInput = document.getElementById("file-input");
  const folderInput = document.getElementById("folder-input");
  const uploadBtn = document.getElementById("btn-upload");
  const mergeBtn = document.getElementById("btn-merge");
  const searchInput = document.getElementById("f-q");
  const reshteSel = document.getElementById("f-reshte");
  const payeSel = document.getElementById("f-paye");

  async function runUpload(files) {
    const pdfs = [...files].filter(f => f.name.toLowerCase().endsWith(".pdf"));
    if (!pdfs.length) { showMsg("فایل PDF انتخاب نشده است.", false); return; }
    showMsg("");
    setLoader(true);
    try {
      await processFiles(pdfs);
      selectedKeys.clear();
      currentFilters = { q: "", reshte: "", paye: "" };
      if (searchInput) searchInput.value = "";
      if (reshteSel) reshteSel.value = "";
      if (payeSel) payeSel.value = "";
      renderStudents();
      showMsg(`${STATE.studentMap.size} دانش‌آموز شناسایی شد.`, true);
    } catch (e) {
      console.error(e);
      showMsg("خطا در پردازش: " + e.message, false);
    } finally {
      setLoader(false);
    }
  }

  uploadBtn.addEventListener("click", async () => {
    await runUpload([...fileInput.files]);
  });

  if (folderInput) {
    folderInput.addEventListener("change", e => {
      runUpload([...folderInput.files]);
    });
  }

  mergeBtn.addEventListener("click", mergeStudent);
  if (searchInput) searchInput.addEventListener("input", () => { currentFilters.q = searchInput.value; renderStudents(); });
  if (reshteSel) reshteSel.addEventListener("change", () => { currentFilters.reshte = reshteSel.value; renderStudents(); });
  if (payeSel) payeSel.addEventListener("change", () => { currentFilters.paye = payeSel.value; renderStudents(); });
});
