import { ADMIN_BTN_GHOST } from '../adminBrand.js';
import { ADMIN_TABLE_PAGE_SIZE } from '../../hooks/useLimitedList.hook.js';

/**
 * Footer under limited admin tables: "Showing 15 of 60 — Show All".
 */
export default function ShowAllBar({
  total,
  visibleCount,
  showAll,
  onToggle,
  limit = ADMIN_TABLE_PAGE_SIZE,
}) {
  if (!total || total <= limit) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
      <p className="text-sm text-zinc-500">
        Showing {visibleCount} of {total}
      </p>
      <button type="button" onClick={onToggle} className={ADMIN_BTN_GHOST}>
        {showAll
          ? `Show Less (Top ${limit})`
          : `Show All (${total})`}
      </button>
    </div>
  );
}
