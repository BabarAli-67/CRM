import { useEffect, useMemo, useState } from 'react';

export const ADMIN_TABLE_PAGE_SIZE = 15;

const resolvePath = (row, path) => {
  if (!row || !path) return null;
  return String(path)
    .split('.')
    .reduce((acc, key) => (acc == null ? null : acc[key]), row);
};

const toTime = (value) => {
  if (value == null || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Sort by the newest of the given date fields (most recent first).
 */
export function sortByMostRecent(items, dateFields = ['updatedAt', 'createdAt']) {
  const list = [...(items || [])];
  const fields = (Array.isArray(dateFields) ? dateFields : [dateFields]).filter(
    Boolean
  );
  if (!fields.length) return list;
  return list.sort((a, b) => {
    let aMax = 0;
    let bMax = 0;
    for (const field of fields) {
      aMax = Math.max(aMax, toTime(resolvePath(a, field)));
      bMax = Math.max(bMax, toTime(resolvePath(b, field)));
    }
    return bMax - aMax;
  });
}

/**
 * Limit a list to the first N most-recent items with Show All / Show Less.
 * Resets to collapsed whenever `resetKey` changes (tab / filter).
 */
export default function useLimitedList(
  items,
  {
    resetKey = '',
    limit = ADMIN_TABLE_PAGE_SIZE,
    dateFields = ['updatedAt', 'createdAt'],
  } = {}
) {
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setShowAll(false);
  }, [resetKey]);

  const fieldsKey = Array.isArray(dateFields)
    ? dateFields.join('|')
    : String(dateFields || '');

  const sorted = useMemo(
    () => sortByMostRecent(items, dateFields),
    // fieldsKey captures dateFields identity without unstable array refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, fieldsKey]
  );

  const total = sorted.length;
  const canToggle = total > limit;
  const visible = showAll || !canToggle ? sorted : sorted.slice(0, limit);

  return {
    items: visible,
    total,
    visibleCount: visible.length,
    showAll,
    canToggle,
    limit,
    toggle: () => setShowAll((prev) => !prev),
  };
}
