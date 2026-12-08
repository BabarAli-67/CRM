import { randomUUID } from 'crypto';

const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

/** Same BIN rules as frontend cardBrand.util — keep in sync. */
const BRAND_RULES = [
  { id: 'amex', test: (d) => /^3[47]/.test(d) },
  { id: 'diners', test: (d) => /^3(?:0[0-5]|[68]\d)/.test(d) },
  { id: 'jcb', test: (d) => /^(?:2131|1800|35\d{0,3})/.test(d) },
  {
    id: 'elo',
    test: (d) =>
      /^(4011|438935|451416|4576|504175|5067|5090|627780|636297|636368)/.test(d),
  },
  {
    id: 'maestro',
    test: (d) => /^(5018|5020|5038|5893|6304|6759|6761|6763)/.test(d),
  },
  { id: 'unionpay', test: (d) => /^(62|81)/.test(d) },
  { id: 'discover', test: (d) => /^(6011|65|64[4-9]|622)/.test(d) },
  {
    id: 'mastercard',
    test: (d) =>
      /^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(d),
  },
  { id: 'visa', test: (d) => /^4/.test(d) },
];

export function detectCardBrandId(digitsOrRaw) {
  const digits = digitsOnly(digitsOrRaw);
  if (!digits) return '';
  for (const brand of BRAND_RULES) {
    if (brand.test(digits)) return brand.id;
  }
  return 'other';
}

/**
 * Resolve brand id: stored → cardNumber digits → local_{brand}_ token.
 */
export function resolveCardBrandId(card) {
  if (!card || typeof card !== 'object') return '';
  const stored = String(card.cardBrand || card.brand || '')
    .trim()
    .toLowerCase();
  if (stored && stored !== 'other' && stored !== 'card' && stored !== 'unknown') {
    return stored;
  }
  const fromDigits = detectCardBrandId(
    card.cardNumber || card.number || card.pan || ''
  );
  if (fromDigits && fromDigits !== 'other') return fromDigits;
  const token = String(card.cardReferenceToken || '');
  const m = token.match(/^local_([a-z0-9]+)_/i);
  if (m?.[1]) {
    const id = m[1].toLowerCase();
    if (id && id !== 'card' && id !== 'other' && id !== 'unknown') return id;
  }
  return stored === 'other' ? 'other' : '';
}

/** Map expiry / expiryDate / expDate / cardExpiry → MM/YY or ''. */
export function normalizeCardExpiry(cardOrValue) {
  if (cardOrValue == null) return '';
  if (typeof cardOrValue !== 'object') {
    const raw = String(cardOrValue).trim();
    if (!raw || raw === '—' || raw === '-') return '';
    const digits = digitsOnly(raw).slice(0, 4);
    if (digits.length === 4) {
      return `${digits.slice(0, 2)}/${digits.slice(2)}`;
    }
    const m = raw.match(/^(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/);
    if (m) {
      const mm = String(m[1]).padStart(2, '0');
      const yy = String(m[2]).slice(-2);
      return `${mm}/${yy}`;
    }
    return raw;
  }
  const raw =
    cardOrValue.expiry ??
    cardOrValue.expiryDate ??
    cardOrValue.expDate ??
    cardOrValue.cardExpiry ??
    '';
  return normalizeCardExpiry(raw);
}

const normalizeLast4 = (card) => {
  const fromLast4 = digitsOnly(card?.cardLast4).slice(-4);
  if (fromLast4.length === 4) return fromLast4;
  const fromNumber = digitsOnly(
    card?.cardNumber || card?.number || card?.pan
  ).slice(-4);
  return fromNumber.length === 4 ? fromNumber : '';
};

const normalizeName = (card) =>
  String(card?.nameOnCard || card?.cardHolderName || '')
    .trim()
    .toLowerCase();

const normalizeZip = (card) =>
  String(card?.billingZipCode || card?.billingZip || card?.zip || '')
    .trim()
    .toLowerCase();

/**
 * Identity for dedupe: last4 + holder + zip.
 * Ignores empty vs populated expiry so legacy/null expiry merges with full card.
 */
export function cardFingerprint(card) {
  const last4 = normalizeLast4(card);
  if (last4.length !== 4) return '';
  return `${last4}|${normalizeName(card)}|${normalizeZip(card)}`;
}

const pickRicher = (a, b) =>
  a && String(a).trim() ? a : b && String(b).trim() ? b : a || b || null;

const pickRicherCardNumber = (a, b) => {
  const da = digitsOnly(a);
  const db = digitsOnly(b);
  if (da.length >= 12 && db.length >= 12) return da.length >= db.length ? da : db;
  if (da.length >= 12) return da;
  if (db.length >= 12) return db;
  return da || db || null;
};

const pickRicherCvc = (a, b) => {
  const da = digitsOnly(a);
  const db = digitsOnly(b);
  if (da.length >= 3 && db.length >= 3) return da.length >= db.length ? da : db;
  if (da.length >= 3) return da;
  if (db.length >= 3) return db;
  return da || db || null;
};

/** Full PAN digits only (≥12). Does not fall back to cardLast4. */
export function readStoredCardNumber(card) {
  if (!card || typeof card !== 'object') return '';
  const candidates = [
    card.cardNumber,
    card.number,
    card.pan,
    card.fullCardNumber,
    card.card_number,
    card.fullPan,
    card.cardPan,
    card.completeCardNumber,
    card.cardNo,
    card.card_no,
  ];
  let best = '';
  for (const value of candidates) {
    const digits = digitsOnly(value);
    if (digits.length > best.length) best = digits;
  }
  return best.length >= 12 ? best : '';
}

export function readStoredLast4(card) {
  if (!card || typeof card !== 'object') return '';
  const fromLast4 = digitsOnly(card.cardLast4 || card.last4).slice(-4);
  if (fromLast4.length === 4) return fromLast4;
  const fromFull = readStoredCardNumber(card).slice(-4);
  return fromFull.length === 4 ? fromFull : '';
}

export function readStoredCvc(card) {
  if (!card || typeof card !== 'object') return '';
  const candidates = [
    card.cvc,
    card.cvv,
    card.cardCvc,
    card.cardCvv,
    card.card_cvc,
    card.card_cvv,
    card.securityCode,
    card.security_code,
    card.cvcCode,
    card.cvvCode,
  ];
  for (const value of candidates) {
    const digits = digitsOnly(value);
    if (digits.length >= 3) return digits;
  }
  return '';
}

/**
 * Normalize payment + savedCards for SA/Auditor Card Details.
 * Sets plain `cardNumber` / `cvc` only when full values exist (never promotes last4).
 */
export function exposeStoredCardFieldsForAdmin(leadObj) {
  if (!leadObj || typeof leadObj !== 'object') return leadObj;

  if (leadObj.payment && typeof leadObj.payment === 'object') {
    const number = readStoredCardNumber(leadObj.payment);
    const cvc = readStoredCvc(leadObj.payment);
    const brand =
      resolveCardBrandId({
        ...leadObj.payment,
        cardNumber: number || leadObj.payment.cardNumber,
      }) || leadObj.payment.cardBrand || null;
    leadObj.payment = {
      ...leadObj.payment,
      cardNumber: number || null,
      cvc: cvc || null,
      cardBrand: brand,
      cardLast4:
        readStoredLast4(leadObj.payment) || leadObj.payment.cardLast4 || null,
    };
  }

  if (Array.isArray(leadObj.savedCards)) {
    leadObj.savedCards = leadObj.savedCards.map((card) => {
      if (!card || typeof card !== 'object') return card;
      const number = readStoredCardNumber(card);
      const cvc = readStoredCvc(card);
      const brand =
        resolveCardBrandId({ ...card, cardNumber: number || card.cardNumber }) ||
        card.cardBrand ||
        null;
      return {
        ...card,
        cardNumber: number || null,
        cvc: cvc || null,
        cardBrand: brand,
        cardLast4: readStoredLast4(card) || card.cardLast4 || null,
      };
    });
  }

  return leadObj;
}

function mergeCardEntries(base, next) {
  const expiry = normalizeCardExpiry(base) || normalizeCardExpiry(next) || null;
  const addedA = base?.addedAt ? new Date(base.addedAt).getTime() : 0;
  const addedB = next?.addedAt ? new Date(next.addedAt).getTime() : 0;
  const preferBaseId =
    Boolean(base?.cardId) && String(base.cardId).startsWith('legacy-') === false;
  const preferNextId =
    Boolean(next?.cardId) && String(next.cardId).startsWith('legacy-') === false;
  const cardNumber = pickRicherCardNumber(
    readStoredCardNumber(base),
    readStoredCardNumber(next)
  );
  const cvc = pickRicherCvc(readStoredCvc(base), readStoredCvc(next));

  return {
    ...base,
    ...next,
    cardId: preferBaseId
      ? base.cardId
      : preferNextId
        ? next.cardId
        : base.cardId || next.cardId,
    cardLast4: normalizeLast4(base) || normalizeLast4(next),
    cardNumber: cardNumber || null,
    cvc: cvc || null,
    cardBrand: pickRicher(base?.cardBrand, next?.cardBrand),
    cardReferenceToken: pickRicher(
      base?.cardReferenceToken,
      next?.cardReferenceToken
    ),
    expiry,
    nameOnCard: pickRicher(
      base?.nameOnCard || base?.cardHolderName,
      next?.nameOnCard || next?.cardHolderName
    ),
    billingZipCode: pickRicher(
      base?.billingZipCode || base?.billingZip,
      next?.billingZipCode || next?.billingZip
    ),
    cvcOnFile:
      base?.cvcOnFile === false && next?.cvcOnFile === false ? false : true,
    addedAt:
      addedA && addedB
        ? new Date(Math.min(addedA, addedB))
        : base?.addedAt || next?.addedAt || null,
    source: base?.source || next?.source || null,
  };
}

/**
 * Card vault entry for a lead.
 * Stores last4, brand, token, expiry (MM/YY), holder, zip, plus full
 * cardNumber / cvc when provided (for SA/Auditor Card Details).
 */
export function buildSavedCardEntry({
  cardLast4,
  cardBrand,
  cardReferenceToken,
  cardNumber,
  cvc,
  expiry,
  nameOnCard,
  billingZipCode,
  source,
  cvcCollected = true,
  addedAt,
}) {
  const fullNumber = digitsOnly(cardNumber);
  const last4 = digitsOnly(cardLast4 || fullNumber).slice(-4);
  if (last4.length !== 4) {
    throw new Error('cardLast4 is required to save a card');
  }
  const storedCvc = digitsOnly(cvc);
  const normalizedExpiry = normalizeCardExpiry(expiry) || null;
  const resolvedBrand =
    resolveCardBrandId({
      cardBrand,
      cardNumber: fullNumber || cardNumber,
      cardReferenceToken,
    }) ||
    (cardBrand ? String(cardBrand).trim().toLowerCase() : '') ||
    null;
  return {
    cardId: randomUUID(),
    cardLast4: last4,
    cardNumber: fullNumber.length >= 12 ? fullNumber : null,
    cvc: storedCvc.length >= 3 ? storedCvc : null,
    cardBrand: resolvedBrand,
    cardReferenceToken: cardReferenceToken
      ? String(cardReferenceToken).trim()
      : `local_${resolvedBrand || 'card'}_${last4}_${Date.now()}`,
    expiry: normalizedExpiry,
    nameOnCard: nameOnCard ? String(nameOnCard).trim() : null,
    billingZipCode: billingZipCode ? String(billingZipCode).trim() : null,
    cvcOnFile: Boolean(cvcCollected) || storedCvc.length >= 3,
    addedAt: addedAt ? new Date(addedAt) : new Date(),
    source: source || 'unknown',
  };
}

/** Append without overwriting prior cards. */
export function appendSavedCard(lead, entry) {
  if (!lead.savedCards) lead.savedCards = [];
  lead.savedCards.push(entry);
  return entry;
}

/**
 * Merge vault + legacy base-deal payment card into a unique chronological list.
 * Does not mutate the lead.
 */
export function listAggregatedSavedCards(lead) {
  const vault = Array.isArray(lead?.savedCards) ? [...lead.savedCards] : [];
  const payment = lead?.payment;
  const candidates = [...vault];

  if (payment?.method === 'via_card' && payment.cardLast4) {
    const paymentNumber = readStoredCardNumber(payment);
    const paymentCvc = readStoredCvc(payment);
    candidates.push({
      cardId: `legacy-payment-${digitsOnly(payment.cardLast4).slice(-4)}`,
      cardLast4: payment.cardLast4,
      cardNumber: paymentNumber.length >= 12 ? paymentNumber : null,
      cvc: paymentCvc.length >= 3 ? paymentCvc : null,
      cardBrand: payment.cardBrand || null,
      cardReferenceToken: payment.cardReferenceToken || null,
      expiry: payment.cardExpiry,
      expiryDate: payment.expiryDate,
      expDate: payment.expDate,
      cardExpiry: payment.cardExpiry,
      nameOnCard: payment.cardHolderName || null,
      billingZipCode: payment.billingZip || null,
      cvcOnFile: true,
      addedAt: lead?.closedAt || lead?.createdAt || null,
      source: 'close_sale',
      _legacy: true,
    });
  }

  const byKey = new Map();
  for (const raw of candidates) {
    const last4 = normalizeLast4(raw);
    if (last4.length !== 4) continue;
    const fullNumber = readStoredCardNumber(raw);
    const fullCvc = readStoredCvc(raw);
    const card = {
      ...raw,
      cardLast4: last4,
      cardNumber: fullNumber.length >= 12 ? fullNumber : raw?.cardNumber || null,
      cvc: fullCvc.length >= 3 ? fullCvc : raw?.cvc || null,
      cardBrand: resolveCardBrandId(raw) || raw?.cardBrand || null,
      expiry: normalizeCardExpiry(raw) || null,
      nameOnCard:
        String(raw?.nameOnCard || raw?.cardHolderName || '').trim() || null,
      billingZipCode:
        String(
          raw?.billingZipCode || raw?.billingZip || raw?.zip || ''
        ).trim() || null,
    };
    const key = cardFingerprint(card);
    if (!key) continue;
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeCardEntries(existing, card) : card);
  }

  const unique = [...byKey.values()];
  unique.sort((a, b) => {
    const aMs = a?.addedAt ? new Date(a.addedAt).getTime() : 0;
    const bMs = b?.addedAt ? new Date(b.addedAt).getTime() : 0;
    return aMs - bMs;
  });

  return unique;
}

/**
 * Backfill missing cardBrand on vault entries (token / digit derivation).
 * Mutates lead; returns true if any brand was written.
 */
export function backfillSavedCardBrands(lead) {
  if (!lead || !Array.isArray(lead.savedCards) || lead.savedCards.length === 0) {
    return false;
  }
  let changed = false;
  for (let i = 0; i < lead.savedCards.length; i++) {
    const card = lead.savedCards[i];
    const resolved = resolveCardBrandId(card);
    if (!resolved) continue;
    const current = String(card.cardBrand || '').trim().toLowerCase();
    if (current === resolved) continue;
    if (current && current !== 'other' && current !== 'card') continue;
    lead.savedCards[i].cardBrand = resolved;
    changed = true;
  }
  return changed;
}

/**
 * Persist any legacy base-deal card into savedCards when missing from the vault.
 * Also backfills empty expiry on an existing matching vault card when payment has it.
 * Mutates lead; returns true if lead.savedCards changed.
 */
export function syncLegacyCardsIntoVault(lead) {
  if (!lead) return false;
  if (!Array.isArray(lead.savedCards)) lead.savedCards = [];

  let changed = backfillSavedCardBrands(lead);

  const payment = lead.payment;
  if (payment?.method !== 'via_card' || !payment.cardLast4) return changed;

  const last4 = digitsOnly(payment.cardLast4).slice(-4);
  if (last4.length !== 4) return changed;

  const paymentNumber = readStoredCardNumber(payment);
  const paymentCvc = readStoredCvc(payment);
  const legacy = {
    cardLast4: last4,
    cardNumber: paymentNumber.length >= 12 ? paymentNumber : null,
    cvc: paymentCvc.length >= 3 ? paymentCvc : null,
    expiry: payment.cardExpiry,
    cardExpiry: payment.cardExpiry,
    expiryDate: payment.expiryDate,
    expDate: payment.expDate,
    nameOnCard: payment.cardHolderName,
    billingZipCode: payment.billingZip,
    cardReferenceToken: payment.cardReferenceToken,
    cardBrand:
      resolveCardBrandId({
        cardBrand: payment.cardBrand,
        cardNumber: paymentNumber,
        cardReferenceToken: payment.cardReferenceToken,
      }) ||
      payment.cardBrand ||
      null,
  };
  const legacyFp = cardFingerprint(legacy);
  if (!legacyFp) return changed;

  const existingIdx = lead.savedCards.findIndex(
    (c) => cardFingerprint(c) === legacyFp
  );

  if (existingIdx >= 0) {
    const existing = lead.savedCards[existingIdx];
    const merged = mergeCardEntries(existing, {
      ...legacy,
      cardId: existing.cardId,
      source: existing.source || 'close_sale',
      addedAt: existing.addedAt || lead.closedAt || lead.createdAt,
      cvcOnFile: existing.cvcOnFile !== false,
    });
    const resolvedBrand =
      resolveCardBrandId(merged) || merged.cardBrand || null;
    const before = JSON.stringify({
      expiry: existing.expiry || null,
      nameOnCard: existing.nameOnCard || null,
      billingZipCode: existing.billingZipCode || null,
      cardBrand: existing.cardBrand || null,
      cardNumber: existing.cardNumber || null,
      cvc: existing.cvc || null,
    });
    const after = JSON.stringify({
      expiry: merged.expiry || null,
      nameOnCard: merged.nameOnCard || null,
      billingZipCode: merged.billingZipCode || null,
      cardBrand: resolvedBrand,
      cardNumber: merged.cardNumber || null,
      cvc: merged.cvc || null,
    });
    if (before === after) return changed;
    lead.savedCards[existingIdx] = {
      ...existing.toObject?.() || existing,
      expiry: merged.expiry,
      nameOnCard: merged.nameOnCard,
      billingZipCode: merged.billingZipCode,
      cardBrand: resolvedBrand,
      cardNumber: merged.cardNumber || existing.cardNumber || null,
      cvc: merged.cvc || existing.cvc || null,
      cardReferenceToken:
        merged.cardReferenceToken || existing.cardReferenceToken,
    };
    return true;
  }

  appendSavedCard(
    lead,
    buildSavedCardEntry({
      cardLast4: last4,
      cardNumber: legacy.cardNumber,
      cvc: legacy.cvc,
      cardBrand: legacy.cardBrand || payment.cardBrand || null,
      cardReferenceToken: payment.cardReferenceToken || null,
      expiry: normalizeCardExpiry(legacy) || null,
      nameOnCard: payment.cardHolderName || null,
      billingZipCode: payment.billingZip || null,
      source: 'close_sale',
      cvcCollected: true,
      addedAt: lead.closedAt || lead.createdAt || new Date(),
    })
  );
  return true;
}
