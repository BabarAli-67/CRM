import HorizontalScrollArea from '../HorizontalScrollArea.component.jsx';
import { ADMIN_TABLE_WRAP } from '../adminBrand.js';

/**
 * Admin table shell: brand chrome + hidden horizontal scrollbar with
 * drag / wheel pan. Use anywhere ADMIN_TABLE_WRAP previously wrapped a table.
 */
export default function AdminTableScroll({ children, className = '' }) {
  return (
    <HorizontalScrollArea
      className={`${ADMIN_TABLE_WRAP} ${className}`.trim()}
    >
      {children}
    </HorizontalScrollArea>
  );
}
