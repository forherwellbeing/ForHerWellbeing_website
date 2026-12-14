'use strict';
// What counts as "a price on a public page", and which prices the pay pop-up is allowed to know.
// Owner's rule (13 Dec 2026): no rupee amount or price data on any public page or public API, English or Telugu, in either
// pricing version. The price is shown only inside the pay pop-up, which reads /api/plans, and the order charges the plan amount.

// Raw HTML or JSON text (the older harness rule, kept as it was): currency signs, price data and the old rise wording.
const PRICEY = /₹|%E2%82%B9|\bRs\.?\s?\d|\bINR\b|"priceCurrency"|"price"\s*:|"offers"\s*:|priceRange|year-end price|founding price|from 1 jan|january 1, 2027|\b4x\b/i;

// Other ways to write a price in words a visitor reads (visible text only, never script code): other currencies, "4999/-",
// "rupees" after a number, and the Telugu rupee abbreviation, or the Telugu word for rupees after a number. The bare word
// ("payment is in Indian rupees") is not a price and is allowed.
const PRICE_WORDS = [
  /(?:US\$|USD|\$|£|GBP|€|EUR|AED|SGD|CAD|AUD)\s?\d/i,
  /\d[\d,.]*\s?(?:rupees?|rs\b|inr\b|usd|gbp|eur|aed|sgd)\b/i,
  /\d\s?\/-/,
  /రూ\.?\s?\d/,
  /\d[\d,.]*\s?రూపాయ/,
];

function priceInText(text) {
  const m = PRICEY.exec(text);
  if (m) return { rule: 'currency sign or price data', at: m.index, hit: m[0] };
  for (const re of PRICE_WORDS) {
    const w = re.exec(text);
    if (w) return { rule: 'price in words', at: w.index, hit: w[0] };
  }
  return null;
}

const around = (text, at, n = 50) => text.slice(Math.max(0, at - n), at + n).replace(/\s+/g, ' ');

module.exports = { PRICEY, PRICE_WORDS, priceInText, around };
