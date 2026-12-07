import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(customParseFormat);

export const TZ = 'Asia/Karachi';

/** Minutes before Sales shift.startTime when on-time check-in becomes available. */
export const CHECK_IN_EARLY_MINUTES = 20;

/**
 * Default Tech window (used only when Mongo tech window is missing).
 * On-time Present: shiftStart … shiftStart + grace.
 */
export const TECH_SHIFT_DEFAULTS = {
  startTime: '18:00',
  endTime: '03:00',
  checkInGraceMinutes: 10,
};

/** @deprecated Use TECH_SHIFT_DEFAULTS — kept for older imports. */
export const TECH_SHIFT = TECH_SHIFT_DEFAULTS;

export const SALES_SHIFT_DEFAULTS = {
  startTime: '19:00',
  endTime: '04:00',
};

/** Roles that use the Tech department shift window (display + attendance where applicable). */
export const isTechDepartmentRole = (role) => {
  const r = String(role || '').trim();
  return r === 'tech_team' || r === 'tech_head';
};

/** Roles with Tech check-in grace (personal attendance). */
export const isTechAttendanceRole = (role) =>
  String(role || '').trim() === 'tech_team';

export const departmentForRole = (role) =>
  isTechDepartmentRole(role) ? 'tech' : 'sales';

/**
 * Resolve Sales or Tech window from persisted shift settings (with defaults).
 */
export const resolveDepartmentWindow = (department, globalSettings = {}) => {
  const dept = department === 'tech' ? 'tech' : 'sales';
  const defaults =
    dept === 'tech'
      ? {
          startTime: TECH_SHIFT_DEFAULTS.startTime,
          endTime: TECH_SHIFT_DEFAULTS.endTime,
          weekendDays: [6, 0],
        }
      : {
          startTime: SALES_SHIFT_DEFAULTS.startTime,
          endTime: SALES_SHIFT_DEFAULTS.endTime,
          weekendDays: [6, 0],
        };

  const nested =
    dept === 'tech' ? globalSettings.tech : globalSettings.sales;

  // Legacy top-level fields act as Sales fallback
  const legacySales = {
    startTime: globalSettings.startTime,
    endTime: globalSettings.endTime,
    weekendDays: globalSettings.weekendDays,
  };

  const source =
    nested && (nested.startTime || nested.endTime)
      ? nested
      : dept === 'sales'
        ? legacySales
        : defaults;

  const weekendDays = Array.isArray(source.weekendDays)
    ? source.weekendDays
    : Array.isArray(globalSettings.weekendDays)
      ? globalSettings.weekendDays
      : defaults.weekendDays;

  return {
    startTime: source.startTime || defaults.startTime,
    endTime: source.endTime || defaults.endTime,
    weekendDays,
    timezone: globalSettings.timezone || TZ,
    department: dept,
  };
};

/**
 * Merge department windows with role.
 * Tech Team / Tech Head → Tech window; Sales / Closer / CST → Sales window.
 */
export const resolveShiftSettingsForRole = (role, globalSettings = {}) =>
  resolveDepartmentWindow(departmentForRole(role), globalSettings);

/**
 * Absolute PKT instant when on-time check-in opens.
 * Sales desk: 20 minutes before start. Tech: at shift start.
 */
export const getCheckInOpensAt = (shiftStartAt, role) => {
  if (isTechAttendanceRole(role)) {
    return dayjs(shiftStartAt).tz(TZ).toDate();
  }
  return dayjs(shiftStartAt)
    .tz(TZ)
    .subtract(CHECK_IN_EARLY_MINUTES, 'minute')
    .toDate();
};

/**
 * Absolute PKT instant when on-time check-in closes (inclusive end).
 * Sales desk: at shift start. Tech: shift start + 10 minutes.
 */
export const getCheckInClosesAt = (shiftStartAt, role) => {
  if (isTechAttendanceRole(role)) {
    return dayjs(shiftStartAt)
      .tz(TZ)
      .add(TECH_SHIFT_DEFAULTS.checkInGraceMinutes, 'minute')
      .toDate();
  }
  return dayjs(shiftStartAt).tz(TZ).toDate();
};

export const getShiftWindowForDate = (shiftDateStr, shiftSettings, role) => {
  const shiftStartAt = dayjs.tz(
    `${shiftDateStr} ${shiftSettings.startTime}`,
    'YYYY-MM-DD HH:mm',
    TZ
  );

  let shiftEndAt = dayjs.tz(
    `${shiftDateStr} ${shiftSettings.endTime}`,
    'YYYY-MM-DD HH:mm',
    TZ
  );

  const startMinutes =
    shiftStartAt.hour() * 60 + shiftStartAt.minute();
  const endMinutes = shiftEndAt.hour() * 60 + shiftEndAt.minute();

  if (endMinutes <= startMinutes) {
    shiftEndAt = shiftEndAt.add(1, 'day');
  }

  const checkInOpensAt = getCheckInOpensAt(shiftStartAt.toDate(), role);
  const checkInClosesAt = getCheckInClosesAt(shiftStartAt.toDate(), role);

  return {
    shiftStartAt: shiftStartAt.toDate(),
    shiftEndAt: shiftEndAt.toDate(),
    checkInOpensAt,
    checkInClosesAt,
  };
};

export const getCurrentShiftDate = (shiftSettings) => {
  const now = dayjs().tz(TZ);

  // Before noon PKT: still inside last night's overnight shift calendar day
  if (now.hour() < 12) {
    return now.subtract(1, 'day').format('YYYY-MM-DD');
  }

  return now.format('YYYY-MM-DD');
};

export const isWeekendShiftDate = (shiftDateStr, weekendDays) => {
  const dayOfWeek = dayjs.tz(shiftDateStr, 'YYYY-MM-DD', TZ).day();
  return weekendDays.includes(dayOfWeek);
};

/** Current calendar month in Asia/Karachi as YYYY-MM. */
export const currentPktMonth = () => dayjs().tz(TZ).format('YYYY-MM');

/**
 * Resolve a PKT calendar-month window for closed-sales / report scoping.
 * @param {string} [monthStr] YYYY-MM; omit / empty / "current" → this month in PKT
 * @returns {{ month: string, start: Date, end: Date }}
 */
export const resolvePktMonthRange = (monthStr) => {
  const raw =
    monthStr == null || monthStr === '' || monthStr === 'current'
      ? currentPktMonth()
      : String(monthStr).trim();

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    throw new Error('month must be YYYY-MM');
  }

  const start = dayjs.tz(`${raw}-01`, 'YYYY-MM-DD', TZ).startOf('day');
  if (!start.isValid()) {
    throw new Error('month must be a valid YYYY-MM');
  }

  return {
    month: raw,
    start: start.toDate(),
    end: start.add(1, 'month').toDate(),
  };
};

/** Format HH:mm for user-facing error copy (Asia/Karachi wall). */
export const formatShiftClockLabel = (hhmm) => {
  if (!hhmm || typeof hhmm !== 'string') return '—';
  const [hRaw, mRaw] = hhmm.split(':');
  let h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
};
