/** Shared Flash Admin brand surface tokens */
export const ADMIN_CANVAS = 'min-h-screen bg-[#0B0C0E] text-white';

export const ADMIN_CARD =
  'rounded-2xl border border-white/[0.07] bg-[#131518]/90 p-6 shadow-2xl backdrop-blur-md';

export const ADMIN_CARD_COMPACT =
  'rounded-2xl border border-white/[0.07] bg-[#131518]/90 shadow-2xl backdrop-blur-md';

export const ADMIN_INPUT =
  'rounded-xl border border-white/10 bg-[#0B0C0E] px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-[#FF4B26]/60 focus:ring-2 focus:ring-[#FF4B26]/20';

export const ADMIN_BTN_PRIMARY =
  'inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-[#FF4B26] to-[#D92A06] px-4 py-2 font-display text-sm font-semibold text-white shadow-lg shadow-orange-950/40 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

export const ADMIN_BTN_GHOST =
  'inline-flex items-center justify-center rounded-xl border border-white/10 px-4 py-2 font-display text-sm font-semibold text-zinc-300 transition hover:border-[#FF4B26]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-50';

/** Visual chrome only — wrap with AdminTableScroll / HorizontalScrollArea for overflow. */
export const ADMIN_TABLE_WRAP =
  'rounded-2xl border border-white/[0.07] bg-[#131518]/90 shadow-2xl backdrop-blur-md';

export const ADMIN_THEAD =
  'border-b border-white/[0.07] bg-white/[0.02] font-display text-xs uppercase tracking-wide text-zinc-400';

export const ADMIN_ROW =
  'border-b border-white/[0.05] transition hover:bg-white/[0.03] last:border-b-0';

export const ROLE_PILL =
  'inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-xs font-medium text-zinc-200';

export const STATUS_PILLS = {
  approved: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  pending: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  rejected: 'bg-red-500/15 text-red-300 ring-1 ring-red-500/30',
};
