import { Fragment, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, X } from 'lucide-react';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_INPUT,
  ADMIN_THEAD,
} from '../adminBrand.js';
import HorizontalScrollArea from '../HorizontalScrollArea.component.jsx';
import api from '../../config/api.config.js';
import useAuth from '../../hooks/useAuth.hook.js';
import {
  getLeadById,
  updateSavedCard,
} from '../../services/lead.service.js';
import {
  clientCommentAttachmentUrl,
  fetchMonthlyReportBlob,
} from '../../services/handover.service.js';
import {
  blobFromInlineSource,
  openOrDownloadPdfBlob,
  resolveInlineReportSource,
  sanitizePdfFilename,
} from '../../utils/monthlyReportPdf.util.js';
import {
  cardDigitsOnly,
  detectCardBrand,
  formatCardBrandLabel,
  resolveCardBrandId,
} from '../../utils/cardBrand.util.js';
import {
  formatCstStatus,
  formatMoneyAmount,
  formatPaymentSummary,
  getClientRevenueTotals,
  getUnifiedUpsellLedger,
} from '../../utils/formatPayment.util.js';
import { formatPktDateTimeLong } from '../../utils/retention.util.js';
import {
  getAggregatedSavedCards,
  normalizeCardExpiry,
} from '../../utils/savedCards.util.js';

const JD_ORDER = [
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
  'Intern',
];

const SERVICE_SCOPE_LABEL = {
  seo: 'SEO',
  web: 'Web Development',
  social_media: 'Social Media',
  gmb: 'GMB',
  other: 'Other',
};

const TECH_STAGE_LABEL = {
  assigned: 'Dev',
  in_progress: 'Test',
  ongoing_seo: 'Active / Ongoing SEO',
  completed: 'Completed',
};

const personLabel = (ref) => {
  if (!ref) return '—';
  if (typeof ref === 'string') return ref;
  return ref.fullName || ref.username || '—';
};

/** Full PAN only (≥12 digits). Never promotes cardLast4. */
const fullCardNumber = (card) => {
  if (!card) return '';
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
    const digits = cardDigitsOnly(value);
    if (digits.length > best.length) best = digits;
  }
  return best.length >= 12 ? best : '';
};

const storedLast4 = (card) => {
  if (!card) return '';
  const fromLast4 = cardDigitsOnly(card.cardLast4 || card.last4).slice(-4);
  if (fromLast4.length === 4) return fromLast4;
  const fromFull = fullCardNumber(card).slice(-4);
  return fromFull.length === 4 ? fromFull : '';
};

const storedCvc = (card) => {
  if (!card) return '';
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
    const digits = cardDigitsOnly(value);
    if (digits.length >= 3) return digits;
  }
  return '';
};

const isLegacyCardRecord = (card) =>
  Boolean(storedLast4(card)) && !fullCardNumber(card);

const displayCardNumber = (card) => {
  const full = fullCardNumber(card);
  if (full) return full;
  const last4 = storedLast4(card);
  if (last4) return `Last 4: ${last4} (Legacy)`;
  return '—';
};

const displayCvc = (card) => storedCvc(card) || '—';

const displayCardBrand = (card) => {
  const fromStored = formatCardBrandLabel(
    resolveCardBrandId(card) || card?.cardBrand
  );
  if (fromStored) return fromStored;
  const digits = fullCardNumber(card);
  if (digits) {
    const detected = detectCardBrand(digits);
    if (detected?.label) return detected.label;
  }
  return '—';
};

const formatStoredCardLine = (card) => {
  if (!card) return '—';
  const brand = displayCardBrand(card);
  const full = fullCardNumber(card);
  const last4 = storedLast4(card);
  const number = full || (last4 ? `•••• ${last4}` : '');
  if (brand && number) return `${brand} ${number}`;
  if (number) return number;
  if (brand) return brand;
  return '—';
};

const emptyCardEditForm = (card) => ({
  cardNumber: fullCardNumber(card) || '',
  cvc: storedCvc(card) || '',
  expiry: normalizeCardExpiry(card) || card?.expiry || '',
  cardBrand: resolveCardBrandId(card) || card?.cardBrand || '',
  nameOnCard: card?.nameOnCard || card?.cardHolderName || '',
  billingZipCode: card?.billingZipCode || card?.billingZip || '',
});

const PAYMENT_OPTION_LABEL = {
  old_card: 'Old Card',
  new_card: 'New Card',
  others: 'Other',
  other: 'Other',
  via_link: 'Other',
  via_card: 'Card',
};

const resolveUpsellMethodLabel = (row, cards) => {
  const optionLabel =
    PAYMENT_OPTION_LABEL[row.paymentOption] ||
    (row.paymentOption ? String(row.paymentOption) : null);
  if (row.selectedCardId && Array.isArray(cards)) {
    const card = cards.find(
      (c) => String(c.cardId) === String(row.selectedCardId)
    );
    if (card) {
      const line = formatStoredCardLine(card);
      return optionLabel ? `${optionLabel} · ${line}` : line;
    }
  }
  return optionLabel || '—';
};

/** Chronological payment track for Admin / Auditor read-only history. */
const buildPaymentTrack = (lead, revenue, upsellRows, cards = []) => {
  const rows = [];

  const baseReceived = Math.max(
    0,
    Number(revenue?.baseReceived ?? lead?.paymentReceived) || 0
  );
  if (baseReceived > 0) {
    rows.push({
      id: 'base-deal',
      type: 'Base deal',
      detail: 'Closing payment',
      amount: baseReceived,
      at: lead?.closedAt || lead?.updatedAt || null,
      method: formatPaymentSummary(lead?.payment),
    });
  }

  for (const row of upsellRows) {
    const events = Array.isArray(row.paymentEvents) ? row.paymentEvents : [];
    const optionLabel =
      PAYMENT_OPTION_LABEL[row.paymentOption] ||
      (row.paymentOption ? String(row.paymentOption) : null);
    const sourceLabel =
      row.source === 'handover' ? 'Closer upsell' : 'CST upsell';
    const method = resolveUpsellMethodLabel(row, cards);

    if (events.length > 0) {
      events.forEach((ev, idx) => {
        const amount = Math.max(0, Number(ev.amount) || 0);
        if (amount <= 0) return;
        rows.push({
          id: `${row.entryId}-ev-${idx}`,
          type: sourceLabel,
          detail: [row.title || 'Upsell', optionLabel].filter(Boolean).join(' · '),
          amount,
          at: ev.at || row.paidAt || row.createdAt || null,
          method,
        });
      });
    } else {
      const paid = Math.max(0, Number(row.paidAmount) || 0);
      if (paid > 0) {
        rows.push({
          id: `${row.entryId}-paid`,
          type: sourceLabel,
          detail: [row.title || 'Upsell', optionLabel].filter(Boolean).join(' · '),
          amount: paid,
          at: row.paidAt || row.createdAt || null,
          method,
        });
      }
    }
  }

  const retention = Array.isArray(lead?.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  for (const row of retention) {
    const amount = Math.max(0, Number(row.amount) || 0);
    if (amount <= 0) continue;
    rows.push({
      id: row.entryId || `ret-${row.paidAt}-${amount}`,
      type: 'Retention',
      detail: row.serviceName || row.monthLabel || 'Retention payment',
      amount,
      at: row.paidAt || row.createdAt || null,
      method: '—',
    });
  }

  rows.sort((a, b) => {
    const aMs = a.at ? new Date(a.at).getTime() : 0;
    const bMs = b.at ? new Date(b.at).getTime() : 0;
    return bMs - aMs;
  });
  return rows;
};

const roleLabel = (role) => {
  if (role === 'tech_team') return 'TECH';
  if (role === 'tech_head') return 'TECH HEAD';
  if (role === 'cst_manager') return 'CST';
  if (role === 'super_admin') return 'ADMIN';
  if (role === 'admin') return 'AUDITOR';
  if (role === 'closer') return 'CLOSER';
  if (role === 'sales_agent') return 'AGENT';
  return String(role || 'USER').replace(/_/g, ' ').toUpperCase();
};

const linkOrDash = (href) => {
  const raw = String(href || '').trim();
  if (!raw) return '—';
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="break-all text-[#FF4B26] hover:underline"
    >
      {raw}
    </a>
  );
};

const membersByJd = (lead) => {
  const map = Object.fromEntries(JD_ORDER.map((jd) => [jd, []]));
  map.Other = [];
  const seen = new Set();
  const push = (u) => {
    if (!u || typeof u !== 'object') return;
    const id = String(u._id || u.userId || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    const jd = String(u.jd || '').trim();
    const bucket = map[jd] ? jd : 'Other';
    map[bucket].push(personLabel(u));
  };
  push(lead?.handover?.assignedTechId);
  for (const u of Array.isArray(lead?.handover?.assignedTechIds)
    ? lead.handover.assignedTechIds
    : []) {
    push(u);
  }
  return map;
};

/** Prefer an assigned tech_head; otherwise last tech_head comment author. */
const resolveTechHead = (lead) => {
  const candidates = [
    lead?.handover?.assignedTechId,
    ...(Array.isArray(lead?.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : []),
  ];
  for (const u of candidates) {
    if (u?.role === 'tech_head') return personLabel(u);
  }
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const by = comments[i]?.createdBy;
    if (by?.role === 'tech_head') return personLabel(by);
  }
  return '—';
};

/** Latest CST Manager who touched retention payments or comments. */
const resolveAssignedCstManager = (lead) => {
  let best = null;
  let bestMs = -1;
  const consider = (userRef, at) => {
    if (!userRef || typeof userRef !== 'object') return;
    if (userRef.role && userRef.role !== 'cst_manager') return;
    const ms = at ? new Date(at).getTime() : 0;
    if (Number.isNaN(ms)) return;
    if (ms >= bestMs && (userRef.fullName || userRef.username)) {
      bestMs = ms;
      best = personLabel(userRef);
    }
  };
  const history = Array.isArray(lead?.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  for (const row of history) {
    consider(row.createdBy, row.paidAt || row.createdAt);
  }
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  for (const c of comments) {
    consider(c.createdBy, c.createdAt);
  }
  return best || '—';
};

const formatTechStage = (lead) => {
  const key = lead?.handover?.techStatus || lead?.handover?.cstStatus;
  if (!key) return '—';
  return TECH_STAGE_LABEL[key] || formatCstStatus(key);
};

const formatServiceScope = (lead) => {
  const selected = Array.isArray(lead?.handover?.serviceScope?.selected)
    ? lead.handover.serviceScope.selected
    : [];
  const labels = selected.map(
    (key) => SERVICE_SCOPE_LABEL[key] || String(key)
  );
  const otherNote = String(lead?.handover?.serviceScope?.otherNote || '').trim();
  if (otherNote && (selected.includes('other') || !selected.length)) {
    labels.push(otherNote);
  } else if (otherNote && !labels.some((l) => l === otherNote)) {
    labels.push(otherNote);
  }
  return labels.length ? labels.join(' · ') : '—';
};

const clientEmail = (lead) =>
  String(lead?.personalEmail || lead?.businessEmail || '').trim() || '—';

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h3 className="font-display text-base font-semibold text-white">
        {title}
      </h3>
      {children}
    </section>
  );
}

function MetaGrid({ items }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => (
        <div
          key={item.label}
          className={
            item.span
              ? 'rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5 sm:col-span-2'
              : 'rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5'
          }
        >
          <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            {item.label}
          </dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SavedCardBlock({
  card,
  label,
  source,
  leadId,
  canEdit,
  onUpdated,
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => emptyCardEditForm(card));
  const [error, setError] = useState('');

  const detectedBrand = useMemo(
    () => detectCardBrand(form.cardNumber),
    [form.cardNumber]
  );

  const mutation = useMutation({
    mutationFn: (payload) => updateSavedCard(leadId, card.cardId, payload),
    onSuccess: (updatedLead) => {
      setEditing(false);
      setError('');
      onUpdated?.(updatedLead);
    },
    onError: (err) => {
      setError(
        err?.response?.data?.message || 'Failed to update saved card.'
      );
    },
  });

  const openEdit = () => {
    setForm(emptyCardEditForm(card));
    setError('');
    setEditing(true);
  };

  const handleSave = (e) => {
    e.preventDefault();
    setError('');
    const digits = cardDigitsOnly(form.cardNumber);
    if (digits && digits.length < 12) {
      setError('Card number must be at least 12 digits (or leave blank).');
      return;
    }
    const cvc = cardDigitsOnly(form.cvc);
    if (cvc && (cvc.length < 3 || cvc.length > 4)) {
      setError('CVC must be 3–4 digits (or leave blank).');
      return;
    }
    const expiry = String(form.expiry || '').trim();
    if (expiry && !/^\d{2}\/\d{2}$/.test(expiry)) {
      setError('Expiry must be MM/YY.');
      return;
    }
    mutation.mutate({
      cardNumber: digits || undefined,
      cvc: cvc || undefined,
      expiry: expiry || undefined,
      cardBrand:
        form.cardBrand ||
        (detectedBrand?.id ? detectedBrand.id : undefined) ||
        undefined,
      nameOnCard: form.nameOnCard.trim() || undefined,
      billingZipCode: form.billingZipCode.trim() || undefined,
    });
  };

  const expiry = normalizeCardExpiry(card) || card.expiry || '—';
  const legacy = isLegacyCardRecord(card);

  return (
    <div className="rounded-xl border border-white/[0.07] bg-black/20 px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-sm font-semibold text-white">
            {label}
          </p>
          {legacy ? (
            <p className="mt-0.5 text-[11px] text-amber-400/90">
              Legacy record · full PAN / CVC were not captured historically
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">
            {source}
          </span>
          {canEdit && !editing ? (
            <button
              type="button"
              onClick={openEdit}
              className={`${ADMIN_BTN_GHOST} gap-1.5 px-2.5 py-1 text-xs`}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              Edit Card
            </button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <form onSubmit={handleSave} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-zinc-400">
              Card Number
              <input
                className={`${ADMIN_INPUT} mt-1 w-full tabular-nums`}
                value={form.cardNumber}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    cardNumber: cardDigitsOnly(e.target.value).slice(0, 19),
                    cardBrand:
                      prev.cardBrand ||
                      detectCardBrand(e.target.value)?.id ||
                      '',
                  }))
                }
                placeholder="Full card number"
                inputMode="numeric"
                autoComplete="off"
              />
            </label>
            <label className="block text-xs text-zinc-400">
              CVC
              <input
                className={`${ADMIN_INPUT} mt-1 w-full tabular-nums`}
                value={form.cvc}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    cvc: cardDigitsOnly(e.target.value).slice(0, 4),
                  }))
                }
                placeholder="CVC"
                inputMode="numeric"
                autoComplete="off"
              />
            </label>
            <label className="block text-xs text-zinc-400">
              Expiry (MM/YY)
              <input
                className={`${ADMIN_INPUT} mt-1 w-full tabular-nums`}
                value={form.expiry}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 5);
                  let next = raw;
                  if (raw.length >= 3 && !raw.includes('/')) {
                    next = `${raw.slice(0, 2)}/${raw.slice(2)}`;
                  }
                  setForm((prev) => ({ ...prev, expiry: next }));
                }}
                placeholder="MM/YY"
                autoComplete="off"
              />
            </label>
            <label className="block text-xs text-zinc-400">
              Brand
              <select
                className={`${ADMIN_INPUT} mt-1 w-full`}
                value={form.cardBrand || detectedBrand?.id || ''}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, cardBrand: e.target.value }))
                }
              >
                <option value="">Auto-detect</option>
                <option value="visa">Visa</option>
                <option value="mastercard">Mastercard</option>
                <option value="amex">Amex</option>
                <option value="discover">Discover</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block text-xs text-zinc-400">
              Name on Card
              <input
                className={`${ADMIN_INPUT} mt-1 w-full`}
                value={form.nameOnCard}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, nameOnCard: e.target.value }))
                }
                autoComplete="off"
              />
            </label>
            <label className="block text-xs text-zinc-400">
              Billing ZIP
              <input
                className={`${ADMIN_INPUT} mt-1 w-full`}
                value={form.billingZipCode}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    billingZipCode: e.target.value,
                  }))
                }
                autoComplete="off"
              />
            </label>
          </div>
          {error ? (
            <p className="text-sm text-[#FF4B26]">{error}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={mutation.isPending}
              className={ADMIN_BTN_PRIMARY}
            >
              {mutation.isPending ? 'Saving…' : 'Save Card'}
            </button>
            <button
              type="button"
              className={ADMIN_BTN_GHOST}
              disabled={mutation.isPending}
              onClick={() => {
                setEditing(false);
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Card Number
            </dt>
            <dd className="mt-0.5 text-sm tabular-nums text-zinc-200">
              {displayCardNumber(card)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Brand
            </dt>
            <dd className="mt-0.5 text-sm text-zinc-200">
              {displayCardBrand(card)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Expiry
            </dt>
            <dd className="mt-0.5 text-sm tabular-nums text-zinc-200">
              {expiry}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              CVC
            </dt>
            <dd className="mt-0.5 text-sm tabular-nums text-zinc-200">
              {displayCvc(card)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Name on Card
            </dt>
            <dd className="mt-0.5 text-sm text-zinc-200">
              {card.nameOnCard || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Billing ZIP
            </dt>
            <dd className="mt-0.5 text-sm text-zinc-200">
              {card.billingZipCode || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
              Added
            </dt>
            <dd className="mt-0.5 text-sm text-zinc-200">
              {formatPktDateTimeLong(card.addedAt)}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}

/**
 * Complete Client History for Super Admin + Auditor.
 * Auditor remains strictly view-only; Super Admin may edit saved card details.
 */
export default function CstClientHistoryDrawer({ leadId, onClose }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const queryClient = useQueryClient();
  const [reportActionError, setReportActionError] = useState('');
  const [reportActionBusy, setReportActionBusy] = useState(null);

  const { data: lead, isLoading, isError, error } = useQuery({
    queryKey: ['adminCstClientHistory', leadId],
    queryFn: () => getLeadById(leadId),
    enabled: Boolean(leadId),
  });

  const revenue = useMemo(
    () => (lead ? getClientRevenueTotals(lead) : null),
    [lead]
  );
  const upsellRows = useMemo(
    () => (lead ? getUnifiedUpsellLedger(lead) : []),
    [lead]
  );
  const savedCards = useMemo(
    () => (lead ? getAggregatedSavedCards(lead) : []),
    [lead]
  );
  const paymentTrack = useMemo(
    () =>
      lead ? buildPaymentTrack(lead, revenue, upsellRows, savedCards) : [],
    [lead, revenue, upsellRows, savedCards]
  );
  const techByJd = lead ? membersByJd(lead) : null;
  const closerUpsell = lead?.handover?.upscale;
  const sourceCallback = lead?.sourceCallbackId;
  const followUp = lead?.followUp;
  const callbackAt =
    sourceCallback?.callbackAt || followUp?.callbackAt || null;
  const callbackNotes =
    String(sourceCallback?.notes || followUp?.notes || '').trim() || '—';

  const openAttachment = async (comment, file) => {
    if (!lead?._id || !comment?.commentId || !file?.storedFilename) return;
    try {
      const response = await api.get(
        clientCommentAttachmentUrl(
          lead._id,
          comment.commentId,
          file.storedFilename
        ),
        { responseType: 'blob' }
      );
      const blobUrl = URL.createObjectURL(response.data);
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      // View-only drawer — silent fail keeps UX clean
    }
  };

  const openMonthlyReport = async (report, { download = false } = {}) => {
    const actionKey = String(
      report?.reportId || report?.storedFilename || report?.title || 'report'
    );
    setReportActionError('');
    setReportActionBusy(actionKey);

    // Open blank tab synchronously so View is not blocked after await.
    const previewWindow = download
      ? null
      : window.open('about:blank', '_blank');

    try {
      const downloadName = sanitizePdfFilename(report);
      const inlineSource = resolveInlineReportSource(report);
      let blob = null;

      if (inlineSource) {
        try {
          blob = await blobFromInlineSource(inlineSource);
        } catch (inlineErr) {
          if (!lead?._id || !report?.storedFilename) {
            throw inlineErr;
          }
        }
      }

      if (!blob) {
        if (!lead?._id || !report?.storedFilename) {
          throw new Error('Report file URL or data is missing.');
        }
        blob = await fetchMonthlyReportBlob(lead._id, report.storedFilename);
      }

      await openOrDownloadPdfBlob({
        blob,
        filename: downloadName,
        download,
        previewWindow,
      });
    } catch (err) {
      if (previewWindow && !previewWindow.closed) {
        previewWindow.close();
      }
      setReportActionError(
        err?.message ||
          err?.response?.data?.message ||
          (download
            ? 'Failed to download monthly report PDF.'
            : 'Failed to open monthly report PDF.')
      );
    } finally {
      setReportActionBusy(null);
    }
  };

  const title =
    lead?.businessName?.trim() ||
    lead?.clientName?.trim() ||
    'Client History';

  const portfolioKeywords = Array.isArray(lead?.handover?.portfolioKeywords)
    ? lead.handover.portfolioKeywords
    : [];
  const monthlyReports = Array.isArray(lead?.handover?.monthlyReports)
    ? lead.handover.monthlyReports
    : [];
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  const retentionHistory = Array.isArray(lead?.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label="Close history"
        onClick={onClose}
      />
      <aside
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-white/[0.08] bg-[#0B0C0E] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Complete Client History"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Complete Client History · View only
            </p>
            <h2 className="mt-1 truncate font-display text-xl font-semibold text-white">
              {title}
            </h2>
            {lead?.clientName ? (
              <p className="mt-0.5 text-sm text-zinc-400">{lead.clientName}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className={ADMIN_BTN_GHOST}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-8 overflow-y-auto px-5 py-5">
          {isLoading ? (
            <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
          ) : isError ? (
            <p className="py-10 text-center text-sm text-red-300">
              {error?.response?.data?.message ||
                'Failed to load client history.'}
            </p>
          ) : lead ? (
            <>
              <Section title="Agent / Lead & Callback">
                <MetaGrid
                  items={[
                    {
                      label: 'Business Name',
                      value: lead.businessName?.trim() || '—',
                    },
                    {
                      label: 'Client Name',
                      value: lead.clientName?.trim() || '—',
                    },
                    {
                      label: 'Personal Phone Number',
                      value: lead.personalPhone?.trim() || '—',
                    },
                    {
                      label: 'Client Email',
                      value: clientEmail(lead),
                    },
                    {
                      label: 'Source Link',
                      value: linkOrDash(lead.websiteLink),
                    },
                    {
                      label: 'Client Services',
                      value: lead.clientServices?.trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Service Areas',
                      value: lead.serviceAreas?.trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Callback Date / Time',
                      value: formatPktDateTimeLong(callbackAt),
                    },
                    {
                      label: 'Callback Notes',
                      value: callbackNotes,
                      span: true,
                    },
                    {
                      label: 'Assigned Sales Agent',
                      value: personLabel(lead.agentId),
                    },
                  ]}
                />
              </Section>

              <Section title="Closer & Deal">
                <MetaGrid
                  items={[
                    {
                      label: 'Assigned Closer',
                      value:
                        personLabel(lead.closedBy) !== '—'
                          ? personLabel(lead.closedBy)
                          : personLabel(lead.closerId),
                    },
                    {
                      label: 'Closed Deal Amount',
                      value: formatMoneyAmount(
                        lead.paymentOffered ?? lead.salesAmount
                      ),
                    },
                    {
                      label: 'Paid Amount',
                      value: formatMoneyAmount(
                        revenue?.baseReceived ?? lead.paymentReceived
                      ),
                    },
                    {
                      label: 'Pending Balance',
                      value: formatMoneyAmount(
                        revenue?.basePending ?? lead.paymentPending
                      ),
                    },
                    {
                      label: 'Closer Upsell',
                      value: closerUpsell?.enabled
                        ? [
                            closerUpsell.itemName || 'Upsell',
                            `Offered ${formatMoneyAmount(
                              closerUpsell.offered ?? closerUpsell.price
                            )}`,
                            `Paid ${formatMoneyAmount(closerUpsell.received)}`,
                            `Pending ${formatMoneyAmount(
                              closerUpsell.pending != null
                                ? closerUpsell.pending
                                : Math.max(
                                    0,
                                    (Number(
                                      closerUpsell.offered ?? closerUpsell.price
                                    ) || 0) -
                                      (Number(closerUpsell.received) || 0)
                                  )
                            )}`,
                          ].join(' · ')
                        : '—',
                      span: true,
                    },
                    {
                      label: 'Closer Upsell Notes',
                      value:
                        String(lead.handover?.upscaleNotes || '').trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Handover Timestamp',
                      value: formatPktDateTimeLong(
                        lead.handover?.handedOverAt || lead.closedAt
                      ),
                    },
                  ]}
                />
              </Section>

              <Section title="Card Details">
                <p className="text-sm text-zinc-500">
                  Saved / historical cards for this business
                  {isSuperAdmin
                    ? ' · Super Admin can edit missing full card details'
                    : ' · view only'}
                </p>
                {savedCards.length === 0 &&
                lead.payment?.method !== 'via_card' ? (
                  <p className="text-sm text-zinc-500">
                    No card details on file for this client.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {(() => {
                      let oldIdx = 0;
                      let newIdx = 0;
                      return savedCards.map((card, index) => {
                        const isNew =
                          card.source === 'cst_upsell' ||
                          card.source === 'move_to_cst';
                        if (isNew) newIdx += 1;
                        else oldIdx += 1;
                        const source = isNew
                          ? card.source === 'move_to_cst'
                            ? 'New Card · Closer handoff'
                            : 'New Card · CST upsell'
                          : card.source === 'close_sale'
                            ? 'Old Card · closing sale'
                            : 'Old Card · vault';
                        const label = isNew
                          ? `New Card · ${newIdx}`
                          : `Old Card · ${oldIdx}`;
                        return (
                          <SavedCardBlock
                            key={card.cardId || `card-${index}`}
                            card={card}
                            label={label}
                            source={source}
                            leadId={leadId}
                            canEdit={isSuperAdmin && Boolean(card.cardId)}
                            onUpdated={(updatedLead) => {
                              queryClient.setQueryData(
                                ['adminCstClientHistory', leadId],
                                updatedLead
                              );
                            }}
                          />
                        );
                      });
                    })()}
                    {lead.payment?.method === 'via_card' &&
                    savedCards.length === 0 ? (
                      <SavedCardBlock
                        card={{
                          ...lead.payment,
                          cardId: `legacy-payment-${cardDigitsOnly(
                            lead.payment.cardLast4
                          ).slice(-4)}`,
                          nameOnCard: lead.payment.cardHolderName,
                          billingZipCode: lead.payment.billingZip,
                          expiry: lead.payment.cardExpiry,
                          source: 'close_sale',
                          addedAt: lead.closedAt,
                        }}
                        label="Closing Sale Card"
                        source="Old Card · closing sale"
                        leadId={leadId}
                        canEdit={isSuperAdmin}
                        onUpdated={(updatedLead) => {
                          queryClient.setQueryData(
                            ['adminCstClientHistory', leadId],
                            updatedLead
                          );
                        }}
                      />
                    ) : null}
                  </div>
                )}
              </Section>

              <Section title="All Payment Track Record">
                <p className="text-sm text-zinc-500">
                  Complete payment history for this business · Super Admin &amp;
                  Auditor view only
                </p>
                {paymentTrack.length === 0 ? (
                  <p className="text-sm text-zinc-500">
                    No payment entries recorded yet.
                  </p>
                ) : (
                  <HorizontalScrollArea className="rounded-xl border border-white/[0.07]">
                    <table className="min-w-full text-left text-sm text-zinc-200">
                      <thead className={ADMIN_THEAD}>
                        <tr>
                          <th className="px-3 py-2">When</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2">Detail</th>
                          <th className="px-3 py-2">Method / Card</th>
                          <th className="px-3 py-2">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentTrack.map((row) => (
                          <tr
                            key={row.id}
                            className="border-b border-white/[0.05] last:border-b-0"
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-zinc-400">
                              {formatPktDateTimeLong(row.at)}
                            </td>
                            <td className="px-3 py-2 font-medium text-white">
                              {row.type}
                            </td>
                            <td className="max-w-[14rem] px-3 py-2">
                              <span className="line-clamp-2">{row.detail}</span>
                            </td>
                            <td className="px-3 py-2 text-zinc-300">
                              {row.method || '—'}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-emerald-300">
                              {formatMoneyAmount(row.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </HorizontalScrollArea>
                )}
                {revenue ? (
                  <dl className="mt-3 grid gap-2 sm:grid-cols-3">
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Total Collected
                      </dt>
                      <dd className="mt-1 font-semibold tabular-nums text-white">
                        {formatMoneyAmount(revenue.totalCollected)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Contract Value
                      </dt>
                      <dd className="mt-1 font-semibold tabular-nums text-white">
                        {formatMoneyAmount(revenue.totalContractValue)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Pending
                      </dt>
                      <dd className="mt-1 font-semibold tabular-nums text-amber-200">
                        {formatMoneyAmount(revenue.totalPending)}
                      </dd>
                    </div>
                  </dl>
                ) : null}
              </Section>

              <Section title="CST Onboarding & Retention">
                <MetaGrid
                  items={[
                    {
                      label: 'Assigned CST Manager',
                      value: resolveAssignedCstManager(lead),
                    },
                    {
                      label: 'Activation Call',
                      value: lead.handover?.activationCall?.done
                        ? `Completed · ${formatPktDateTimeLong(
                            lead.handover.activationCall.at
                          )}`
                        : 'Not completed',
                    },
                    {
                      label: 'Product / Service Selection',
                      value: formatServiceScope(lead),
                      span: true,
                    },
                  ]}
                />

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Split Payment Ledger
                  </p>
                  <HorizontalScrollArea className="rounded-xl border border-white/[0.07]">
                    <table className="min-w-full text-left text-sm text-zinc-200">
                      <thead className={ADMIN_THEAD}>
                        <tr>
                          <th className="px-3 py-2">Item</th>
                          <th className="px-3 py-2">Paid</th>
                          <th className="px-3 py-2">Total</th>
                          <th className="px-3 py-2">Pending</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-white/[0.05]">
                          <td className="px-3 py-2 font-medium text-white">
                            Base deal
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.baseReceived)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.baseOffered)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.basePending)}
                          </td>
                        </tr>
                        {upsellRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-3 py-3 text-center text-zinc-500"
                            >
                              No CST upsells / installments logged.
                            </td>
                          </tr>
                        ) : (
                          upsellRows.map((row) => {
                            const total = Math.max(
                              0,
                              Number(row.totalAmount) || 0
                            );
                            const paid = Math.min(
                              total,
                              Math.max(0, Number(row.paidAmount) || 0)
                            );
                            const events = Array.isArray(row.paymentEvents)
                              ? row.paymentEvents
                              : [];
                            return (
                              <Fragment key={row.entryId}>
                                <tr className="border-b border-white/[0.05]">
                                  <td className="px-3 py-2">
                                    <p className="font-medium text-white">
                                      {row.title || 'Upsell'}
                                      {row.source === 'handover'
                                        ? ' · Closer'
                                        : ' · CST'}
                                    </p>
                                    <p className="text-xs text-zinc-500">
                                      {formatPktDateTimeLong(
                                        row.createdAt || row.at
                                      )}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(paid)}
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(total)}
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(
                                      Math.max(0, total - paid)
                                    )}
                                  </td>
                                </tr>
                                {events.map((ev, idx) => (
                                  <tr
                                    key={`${row.entryId}-ev-${idx}`}
                                    className="border-b border-white/[0.04] bg-black/10"
                                  >
                                    <td className="px-3 py-1.5 pl-6 text-xs text-zinc-400">
                                      Installment ·{' '}
                                      {formatPktDateTimeLong(ev.at)}
                                    </td>
                                    <td className="px-3 py-1.5 text-xs tabular-nums text-zinc-300">
                                      {formatMoneyAmount(ev.amount)}
                                    </td>
                                    <td className="px-3 py-1.5" />
                                    <td className="px-3 py-1.5" />
                                  </tr>
                                ))}
                              </Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </HorizontalScrollArea>
                </div>

                {retentionHistory.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-zinc-300">
                      CST Retention
                    </p>
                    <HorizontalScrollArea className="rounded-xl border border-white/[0.07]">
                      <table className="min-w-full text-left text-sm text-zinc-200">
                        <thead className={ADMIN_THEAD}>
                          <tr>
                            <th className="px-3 py-2">Retention</th>
                            <th className="px-3 py-2">Amount</th>
                            <th className="px-3 py-2">Paid at</th>
                          </tr>
                        </thead>
                        <tbody>
                          {retentionHistory.map((row) => (
                            <tr
                              key={
                                row.entryId || `${row.paidAt}-${row.amount}`
                              }
                              className="border-b border-white/[0.05] last:border-b-0"
                            >
                              <td className="px-3 py-2">
                                {row.serviceName ||
                                  row.monthLabel ||
                                  'Retention'}
                              </td>
                              <td className="px-3 py-2 tabular-nums">
                                {formatMoneyAmount(row.amount)}
                              </td>
                              <td className="px-3 py-2">
                                {formatPktDateTimeLong(row.paidAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </HorizontalScrollArea>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Portfolio Keywords
                  </p>
                  {portfolioKeywords.length === 0 ? (
                    <p className="text-sm text-zinc-500">No keywords logged.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {portfolioKeywords.map((kw) => (
                        <li
                          key={kw.keywordId || kw.text}
                          className="rounded-lg border border-white/[0.08] bg-black/20 px-2.5 py-1 text-sm text-zinc-200"
                        >
                          {kw.text || '—'}
                          {kw.position != null && kw.position !== '' ? (
                            <span className="ml-1.5 text-xs text-zinc-500">
                              #{kw.position}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Monthly Report PDFs
                  </p>
                  {reportActionError ? (
                    <p className="text-sm text-red-300" role="alert">
                      {reportActionError}
                    </p>
                  ) : null}
                  {monthlyReports.length === 0 ? (
                    <p className="text-sm text-zinc-500">No reports uploaded.</p>
                  ) : (
                    <ul className="space-y-2">
                      {monthlyReports.map((report) => {
                        const actionKey = String(
                          report.reportId ||
                            report.storedFilename ||
                            report.title ||
                            'report'
                        );
                        return (
                          <li
                            key={actionKey}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white">
                                {report.title ||
                                  report.originalName ||
                                  'Monthly report'}
                              </p>
                              <p className="text-xs text-zinc-500">
                                {[
                                  report.reportMonth,
                                  formatPktDateTimeLong(report.at),
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </p>
                              {report.hasPersistentFile === false ? (
                                <p className="mt-1 text-xs text-amber-400/90">
                                  Legacy upload — file may be missing after
                                  server restart; re-upload if View fails.
                                </p>
                              ) : null}
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={Boolean(reportActionBusy)}
                                onClick={() => openMonthlyReport(report)}
                                className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs disabled:opacity-50`}
                              >
                                View
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(reportActionBusy)}
                                onClick={() =>
                                  openMonthlyReport(report, { download: true })
                                }
                                className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs disabled:opacity-50`}
                              >
                                Download
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </Section>

              <Section title="Tech & Unified Comments">
                <MetaGrid
                  items={[
                    {
                      label: 'Current Tech Stage',
                      value: formatTechStage(lead),
                    },
                    {
                      label: 'Assigned Tech Head',
                      value: resolveTechHead(lead),
                    },
                    {
                      label: 'Developer',
                      value: techByJd?.Developer?.join(', ') || '—',
                    },
                    {
                      label: 'SEO Expert',
                      value: techByJd?.['SEO Expert']?.join(', ') || '—',
                    },
                    {
                      label: 'Content Writer',
                      value: techByJd?.['Content Writer']?.join(', ') || '—',
                    },
                    {
                      label: 'Graphic Designer',
                      value:
                        techByJd?.['Graphic Designer']?.join(', ') || '—',
                    },
                    {
                      label: 'Social Media Manager',
                      value:
                        techByJd?.['Social Media Manager']?.join(', ') || '—',
                    },
                    {
                      label: 'Intern',
                      value: techByJd?.Intern?.join(', ') || '—',
                    },
                    {
                      label: 'Developed Website URL',
                      value: linkOrDash(lead.handover?.developedWebsiteUrl),
                      span: true,
                    },
                  ]}
                />

                <div className={`${ADMIN_CARD} space-y-3 p-4`}>
                  <p className="text-sm font-medium text-zinc-300">
                    Unified Project Comment Thread
                  </p>
                  {comments.length === 0 ? (
                    <p className="text-sm text-zinc-500">No comments yet.</p>
                  ) : (
                    comments.map((c) => (
                      <article
                        key={c.commentId}
                        className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-3"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                          <span className="font-medium text-zinc-300">
                            {personLabel(c.createdBy)}
                          </span>
                          <span>{roleLabel(c.createdBy?.role)}</span>
                          <span>{formatPktDateTimeLong(c.createdAt)}</span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-200">
                          {c.body}
                        </p>
                        {Array.isArray(c.attachments) &&
                        c.attachments.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs">
                            {c.attachments.map((file) => (
                              <li key={file.storedFilename}>
                                <button
                                  type="button"
                                  onClick={() => openAttachment(c, file)}
                                  className="text-[#FF4B26] hover:underline"
                                >
                                  {file.originalName || file.storedFilename}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </article>
                    ))
                  )}
                </div>
              </Section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
