/**
 * Pure formatting helpers for the invoice PDF: money, dates, GST state codes
 * and "amount in words". No I/O, no PDF dependencies, so they are trivially
 * unit-testable.
 */

const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "UGX", "XAF", "XOF", "XPF", "PYG", "RWF"]);
const THREE_DECIMAL = new Set(["BHD", "KWD", "OMR", "JOD", "TND"]);

/** Number of minor-unit digits for an ISO 4217 code (2 unless listed above). */
export function currencyMinorDigits(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

/**
 * Formats an integer amount in minor units (paise, cents...) as a plain number
 * string, e.g. `15222` -> "152.22". INR uses Indian digit grouping (1,23,456.00).
 */
export function formatMinorAmount(minor: number, currency = "INR"): string {
  const digits = currencyMinorDigits(currency);
  const value = minor / 10 ** digits;
  return value.toLocaleString(currency.toUpperCase() === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Amount with its currency marker: "₹152.22" for INR, "USD 12.00" for every
 * other currency (an ISO code is never ambiguous, unlike "$").
 */
export function formatMoney(minor: number, currency = "INR"): string {
  const code = currency.toUpperCase();
  const amount = formatMinorAmount(minor, code);
  return code === "INR" ? `₹${amount}` : `${code} ${amount}`;
}

/** "01 Dec 2026" in Asia/Kolkata. */
export function formatInvoiceDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}`;
}

// ---------------------------------------------------------------------------
// GST state codes
// ---------------------------------------------------------------------------

const GST_STATE_CODES: Record<string, string> = {
  "jammu and kashmir": "01",
  "himachal pradesh": "02",
  punjab: "03",
  chandigarh: "04",
  uttarakhand: "05",
  haryana: "06",
  delhi: "07",
  rajasthan: "08",
  "uttar pradesh": "09",
  bihar: "10",
  sikkim: "11",
  "arunachal pradesh": "12",
  nagaland: "13",
  manipur: "14",
  mizoram: "15",
  tripura: "16",
  meghalaya: "17",
  assam: "18",
  "west bengal": "19",
  jharkhand: "20",
  odisha: "21",
  chhattisgarh: "22",
  "madhya pradesh": "23",
  gujarat: "24",
  "dadra and nagar haveli and daman and diu": "26",
  maharashtra: "27",
  karnataka: "29",
  goa: "30",
  lakshadweep: "31",
  kerala: "32",
  "tamil nadu": "33",
  puducherry: "34",
  "andaman and nicobar islands": "35",
  telangana: "36",
  "andhra pradesh": "37",
  ladakh: "38",
};

const STATE_ALIASES: Record<string, string> = {
  orissa: "odisha",
  uttaranchal: "uttarakhand",
  pondicherry: "puducherry",
  "nct of delhi": "delhi",
  "new delhi": "delhi",
  "jammu & kashmir": "jammu and kashmir",
  "j&k": "jammu and kashmir",
  "andaman & nicobar islands": "andaman and nicobar islands",
  "andaman and nicobar": "andaman and nicobar islands",
  "dadra and nagar haveli": "dadra and nagar haveli and daman and diu",
  "daman and diu": "dadra and nagar haveli and daman and diu",
  chattisgarh: "chhattisgarh",
};

function normalizeState(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Two-digit GST state code for an Indian state / UT name, or null when unknown. */
export function gstStateCode(state: string | null | undefined): string | null {
  if (!state) return null;
  const key = normalizeState(state);
  return GST_STATE_CODES[STATE_ALIASES[key] ?? key] ?? null;
}

/** "Bihar (10)" for a known Indian state, otherwise the name unchanged. */
export function formatStateWithCode(state: string): string {
  const code = gstStateCode(state);
  return code ? `${state.trim()} (${code})` : state.trim();
}

// ---------------------------------------------------------------------------
// Amount in words
// ---------------------------------------------------------------------------

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100(n: number): string {
  if (n < 20) return ONES[n] ?? "";
  const t = TENS[Math.floor(n / 10)] ?? "";
  const o = ONES[n % 10] ?? "";
  return o ? `${t}-${o}` : t;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rest > 0) parts.push(below100(rest));
  return parts.join(" ");
}

/** Whole-number words. `indian` selects crore/lakh grouping, else million/billion. */
export function integerToWords(value: number, indian: boolean): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return "Zero";

  const units: Array<[number, string]> = indian
    ? [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"]]
    : [[1_000_000_000, "Billion"], [1_000_000, "Million"], [1_000, "Thousand"]];

  const parts: string[] = [];
  for (const [size, label] of units) {
    if (n >= size) {
      const count = Math.floor(n / size);
      // In the Indian system "Crore" can itself exceed 99 (e.g. 120 Crore).
      parts.push(`${count >= 1000 ? integerToWords(count, indian) : below1000(count)} ${label}`);
      n %= size;
    }
  }
  if (n > 0) parts.push(below1000(n));
  return parts.join(" ");
}

const CURRENCY_NAMES: Record<string, { major: string; minor: string }> = {
  INR: { major: "Rupees", minor: "Paise" },
  USD: { major: "US Dollars", minor: "Cents" },
  EUR: { major: "Euros", minor: "Cents" },
  GBP: { major: "Pounds Sterling", minor: "Pence" },
  AUD: { major: "Australian Dollars", minor: "Cents" },
  CAD: { major: "Canadian Dollars", minor: "Cents" },
  SGD: { major: "Singapore Dollars", minor: "Cents" },
  AED: { major: "UAE Dirhams", minor: "Fils" },
};

/**
 * "Rupees One Hundred Fifty-Two and Twenty-Two Paise Only" for 15222 / INR.
 * Currencies without a known name fall back to "<CODE> ... and NN/100 Only".
 */
export function amountInWords(minor: number, currency = "INR"): string {
  const code = currency.toUpperCase();
  const digits = currencyMinorDigits(code);
  const factor = 10 ** digits;
  const abs = Math.abs(Math.round(minor));
  const major = Math.floor(abs / factor);
  const fraction = abs % factor;
  const indian = code === "INR";
  const names = CURRENCY_NAMES[code];
  const majorWords = integerToWords(major, indian);

  if (!names) {
    const frac = digits > 0 && fraction > 0 ? ` and ${String(fraction).padStart(digits, "0")}/${factor}` : "";
    return `${code} ${majorWords}${frac} Only`;
  }
  const fractionWords = fraction > 0 ? ` and ${integerToWords(fraction, false)} ${names.minor}` : "";
  return `${names.major} ${majorWords}${fractionWords} Only`;
}
