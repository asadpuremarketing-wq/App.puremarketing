/**
 * Bank statement CSV parsing (pure, runs in the browser and on the server).
 * Understands RBC, Scotiabank, TD, CIBC, BMO and most generic exports, and
 * lets the owner correct the column mapping when a file is unusual.
 *
 * App convention: amount > 0 is money in, amount < 0 is money out.
 */

export type DateOrder = "YMD" | "MDY" | "DMY";

export type CsvMapping = {
  hasHeader: boolean;
  dateCol: number;
  dateOrder: DateOrder;
  descCols: number[];
  amountMode: "single" | "split";
  amountCol: number; // single: signed amount
  debitCol: number; // split: money out (positive numbers)
  creditCol: number; // split: money in (positive numbers)
  typeCol: number; // optional (-1): "Debit"/"Credit" column that gives the sign of a single amount
  flip: boolean; // reverse every sign (some card exports show purchases as positive)
  preset: string;
};

export type CsvRow = { date: string; description: string; amount: number };

/** RFC 4180-ish CSV parser: quotes, escaped quotes, commas and newlines in quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row.map((c) => c.trim()));
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row.map((c) => c.trim()));
  return rows;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function valid(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Returns YYYY-MM-DD or null. */
export function parseDate(value: string, order: DateOrder): string | null {
  const v = value.trim();
  if (!v) return null;
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    return order === "DMY" ? valid(y, b, a) : valid(y, a, b);
  }
  // "05 Jan 2026", "5-Jan-26", "Jan 5, 2026"
  m = v.match(/^(\d{1,2})[\s-]([A-Za-z]{3,4})[a-z]*[\s-,]+(\d{2,4})/);
  if (m && MONTHS[m[2].toLowerCase()]) return valid(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = v.match(/^([A-Za-z]{3,4})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})/);
  if (m && MONTHS[m[1].toLowerCase()]) return valid(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}

/** Parses "$1,234.56", "-12.00", "(12.00)", "12.00-", "1 234,56" is not supported. Returns null if empty. */
export function parseAmount(value: string): number | null {
  let v = value.trim();
  if (!v) return null;
  let negative = false;
  if (/^\(.*\)$/.test(v)) {
    negative = true;
    v = v.slice(1, -1);
  }
  if (v.endsWith("-")) {
    negative = true;
    v = v.slice(0, -1);
  }
  v = v.replace(/[$\s,]|CAD|USD/gi, "");
  if (v.startsWith("-")) {
    negative = !negative;
    v = v.slice(1);
  } else if (v.startsWith("+")) v = v.slice(1);
  if (!/^\d*\.?\d+$/.test(v)) return null;
  const n = Number(v);
  return negative ? -n : n;
}

function detectDateOrder(values: string[]): DateOrder {
  let first = false;
  let second = false;
  let ymd = 0;
  for (const v of values) {
    if (/^\d{4}[-/.]/.test(v.trim())) ymd++;
    const m = v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (m) {
      if (+m[1] > 12) first = true;
      if (+m[2] > 12) second = true;
    }
  }
  if (ymd > values.length / 2) return "YMD";
  if (first && !second) return "DMY";
  return "MDY"; // RBC, Scotiabank and most Canadian exports
}

const HEAD = {
  date: /^(transaction date|date|posted date|posting date|trans\.? date|date posted)$/i,
  desc: /^(description( ?1| ?2)?|sub-?description|details|memo|payee|name|merchant|transaction|narrative|transaction details)$/i,
  amount: /^(amount|cad\$|cad|transaction amount|amount \(cad\))$/i,
  debit: /^(debit|debits|withdrawal|withdrawals|money out|paid out|withdrawal amount|debit amount)$/i,
  credit: /^(credit|credits|deposit|deposits|money in|paid in|deposit amount|credit amount)$/i,
  type: /^(type of transaction|transaction type|type|debit\/credit|cr\/dr)$/i,
};

function looksLikeHeader(row: string[]): boolean {
  return row.every((c) => parseAmount(c) === null || c === "") && !row.some((c) => parseDate(c, "MDY"));
}

/** Guesses the mapping for a file. Always check the preview before importing. */
export function detectMapping(rows: string[][]): CsvMapping {
  const base: CsvMapping = {
    hasHeader: false,
    dateCol: 0,
    dateOrder: "MDY",
    descCols: [1],
    amountMode: "single",
    amountCol: 2,
    debitCol: -1,
    creditCol: -1,
    typeCol: -1,
    flip: false,
    preset: "Custom",
  };
  if (rows.length === 0) return base;
  const header = rows[0];

  if (looksLikeHeader(header)) {
    const find = (re: RegExp) => header.findIndex((h) => re.test(h.trim()));
    const m: CsvMapping = { ...base, hasHeader: true };
    m.dateCol = Math.max(0, find(HEAD.date));
    m.descCols = header.map((h, i) => (HEAD.desc.test(h.trim()) ? i : -1)).filter((i) => i >= 0);
    const amount = find(HEAD.amount);
    const debit = find(HEAD.debit);
    const credit = find(HEAD.credit);
    if (amount >= 0) m.amountCol = amount;
    else if (debit >= 0 && credit >= 0) Object.assign(m, { amountMode: "split", debitCol: debit, creditCol: credit });
    m.typeCol = amount >= 0 ? find(HEAD.type) : -1;
    if (m.descCols.length === 0) m.descCols = [header.findIndex((_, i) => i !== m.dateCol && i !== m.amountCol)].filter((i) => i >= 0);
    const lower = header.map((h) => h.toLowerCase());
    if (lower.includes("description 1") && lower.includes("cad$")) m.preset = "RBC";
    else if (lower.includes("sub-description") || lower.includes("type of transaction")) m.preset = "Scotiabank";
    else m.preset = "Detected from headers";
    m.dateOrder = detectDateOrder(rows.slice(1, 60).map((r) => r[m.dateCol] ?? ""));
    return m;
  }

  // No header (TD, CIBC, older Scotiabank): guess by content.
  const sample = rows.slice(0, 60);
  const cols = Math.max(...sample.map((r) => r.length));
  const score = (fn: (v: string) => boolean, c: number) => sample.filter((r) => fn(r[c] ?? "")).length / sample.length;
  const dateCol = Array.from({ length: cols }, (_, c) => c).find((c) => score((v) => parseDate(v, "MDY") !== null || parseDate(v, "DMY") !== null, c) > 0.8) ?? 0;
  const numeric = Array.from({ length: cols }, (_, c) => c).filter(
    (c) => c !== dateCol && score((v) => v === "" || parseAmount(v) !== null, c) > 0.95 && score((v) => parseAmount(v) !== null, c) > 0.1
  );
  const textCols = Array.from({ length: cols }, (_, c) => c).filter(
    (c) => c !== dateCol && !numeric.includes(c) && score((v) => /[a-z]{3}/i.test(v), c) > 0.5
  );
  const m: CsvMapping = { ...base, dateCol, preset: "Detected from content" };
  m.dateOrder = detectDateOrder(sample.map((r) => r[dateCol] ?? ""));
  m.descCols = textCols.length ? [textCols.sort((a, b) => avgLen(sample, b) - avgLen(sample, a))[0]] : [];
  // Two amount columns where only one is filled per row: debit / credit (a third is usually the balance).
  const onlyOne = (a: number, b: number) => sample.every((r) => !((r[a] ?? "") !== "" && (r[b] ?? "") !== ""));
  if (numeric.length >= 2 && onlyOne(numeric[0], numeric[1])) {
    Object.assign(m, { amountMode: "split", debitCol: numeric[0], creditCol: numeric[1] });
  } else if (numeric.length >= 1) {
    m.amountCol = numeric[0];
  }
  const typeCol = Array.from({ length: cols }, (_, c) => c).find((c) => score((v) => /^(debit|credit|dr|cr)$/i.test(v), c) > 0.8);
  if (typeCol !== undefined && m.amountMode === "single") m.typeCol = typeCol;
  return m;
}

function avgLen(rows: string[][], c: number) {
  return rows.reduce((s, r) => s + (r[c]?.length ?? 0), 0) / Math.max(1, rows.length);
}

/** Applies a mapping. Rows that don't parse (summary lines, blanks) are counted as skipped. */
export function applyMapping(rows: string[][], m: CsvMapping): { rows: CsvRow[]; skipped: number } {
  const out: CsvRow[] = [];
  let skipped = 0;
  for (const r of m.hasHeader ? rows.slice(1) : rows) {
    const date = parseDate(r[m.dateCol] ?? "", m.dateOrder);
    let amount: number | null = null;
    if (m.amountMode === "single") {
      amount = parseAmount(r[m.amountCol] ?? "");
      if (amount !== null && m.typeCol >= 0) {
        const t = (r[m.typeCol] ?? "").toLowerCase();
        if (t.startsWith("d")) amount = -Math.abs(amount);
        else if (t.startsWith("c")) amount = Math.abs(amount);
      }
    } else {
      const debit = parseAmount(r[m.debitCol] ?? "");
      const credit = parseAmount(r[m.creditCol] ?? "");
      if (debit !== null || credit !== null) amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
    }
    const description = m.descCols
      .map((c) => r[c] ?? "")
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!date || amount === null || amount === 0 || !description) {
      skipped++;
      continue;
    }
    out.push({ date, description: description.slice(0, 300), amount: Math.round((m.flip ? -amount : amount) * 100) / 100 });
  }
  return { rows: out, skipped };
}
