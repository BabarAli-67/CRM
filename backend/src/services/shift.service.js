import Shift from '../models/shift.model.js';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const DEFAULT_SALES = {
  startTime: '19:00',
  endTime: '04:00',
  weekendDays: [6, 0],
};

const DEFAULT_TECH = {
  startTime: '18:00',
  endTime: '03:00',
  weekendDays: [6, 0],
};

const normalizeWeekendDays = (days, fallback = [6, 0]) => {
  if (!Array.isArray(days)) return [...fallback];
  return [
    ...new Set(
      days
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    ),
  ].sort((a, b) => a - b);
};

const normalizeWindow = (raw, defaults) => {
  const startTime =
    typeof raw?.startTime === 'string' && TIME_RE.test(raw.startTime.slice(0, 5))
      ? raw.startTime.slice(0, 5)
      : defaults.startTime;
  const endTime =
    typeof raw?.endTime === 'string' && TIME_RE.test(raw.endTime.slice(0, 5))
      ? raw.endTime.slice(0, 5)
      : defaults.endTime;
  const weekendDays = normalizeWeekendDays(
    raw?.weekendDays,
    defaults.weekendDays
  );
  return { startTime, endTime, weekendDays };
};

/**
 * Ensure nested sales/tech windows exist (migrate legacy top-level fields).
 * Syncs top-level start/end/weekendDays from Sales for backward compatibility.
 * @returns {boolean} whether the document was mutated
 */
export const ensureDepartmentWindows = (settings) => {
  if (!settings) return false;
  let mutated = false;

  const hasSales =
    settings.sales &&
    typeof settings.sales.startTime === 'string' &&
    typeof settings.sales.endTime === 'string';
  const hasTech =
    settings.tech &&
    typeof settings.tech.startTime === 'string' &&
    typeof settings.tech.endTime === 'string';

  if (!hasSales) {
    settings.sales = normalizeWindow(
      {
        startTime: settings.startTime,
        endTime: settings.endTime,
        weekendDays: settings.weekendDays,
      },
      DEFAULT_SALES
    );
    mutated = true;
  } else {
    const next = normalizeWindow(settings.sales, DEFAULT_SALES);
    if (
      next.startTime !== settings.sales.startTime ||
      next.endTime !== settings.sales.endTime ||
      JSON.stringify(next.weekendDays) !==
        JSON.stringify(settings.sales.weekendDays || [])
    ) {
      settings.sales = next;
      mutated = true;
    }
  }

  if (!hasTech) {
    settings.tech = normalizeWindow(
      {
        startTime: DEFAULT_TECH.startTime,
        endTime: DEFAULT_TECH.endTime,
        weekendDays: Array.isArray(settings.weekendDays)
          ? settings.weekendDays
          : DEFAULT_TECH.weekendDays,
      },
      DEFAULT_TECH
    );
    mutated = true;
  } else {
    const next = normalizeWindow(settings.tech, DEFAULT_TECH);
    if (
      next.startTime !== settings.tech.startTime ||
      next.endTime !== settings.tech.endTime ||
      JSON.stringify(next.weekendDays) !==
        JSON.stringify(settings.tech.weekendDays || [])
    ) {
      settings.tech = next;
      mutated = true;
    }
  }

  // Legacy top-level mirrors Sales
  if (
    settings.startTime !== settings.sales.startTime ||
    settings.endTime !== settings.sales.endTime ||
    JSON.stringify(settings.weekendDays || []) !==
      JSON.stringify(settings.sales.weekendDays)
  ) {
    settings.startTime = settings.sales.startTime;
    settings.endTime = settings.sales.endTime;
    settings.weekendDays = [...settings.sales.weekendDays];
    mutated = true;
  }

  return mutated;
};

/** Plain API payload with sales + tech windows. */
export const toShiftSettingsPayload = (settings) => {
  const raw =
    typeof settings.toObject === 'function'
      ? settings.toObject()
      : { ...settings };
  ensureDepartmentWindows(raw);
  return {
    _id: raw._id,
    timezone: raw.timezone || 'Asia/Karachi',
    startTime: raw.sales.startTime,
    endTime: raw.sales.endTime,
    weekendDays: [...raw.sales.weekendDays],
    sales: { ...raw.sales, weekendDays: [...raw.sales.weekendDays] },
    tech: { ...raw.tech, weekendDays: [...raw.tech.weekendDays] },
    updatedBy: raw.updatedBy || null,
    updatedAt: raw.updatedAt || null,
    createdAt: raw.createdAt || null,
  };
};

export const getOrCreateShiftSettings = async () => {
  let settings = await Shift.findOne({});

  if (!settings) {
    settings = await Shift.create({
      ...DEFAULT_SALES,
      sales: { ...DEFAULT_SALES },
      tech: { ...DEFAULT_TECH },
    });
    return settings;
  }

  if (ensureDepartmentWindows(settings)) {
    await settings.save();
  }

  return settings;
};

/**
 * Update one department window (sales | tech).
 * Always mirrors Sales onto legacy top-level fields.
 */
export const updateDepartmentShiftSettings = async ({
  department,
  startTime,
  endTime,
  weekendDays,
  updatedById,
}) => {
  const dept = String(department || '').trim().toLowerCase();
  if (dept !== 'sales' && dept !== 'tech') {
    throw new Error("department must be 'sales' or 'tech'");
  }

  const settings = await getOrCreateShiftSettings();
  ensureDepartmentWindows(settings);

  const current =
    settings[dept] || (dept === 'sales' ? DEFAULT_SALES : DEFAULT_TECH);
  const next = normalizeWindow(
    {
      startTime: startTime !== undefined ? startTime : current.startTime,
      endTime: endTime !== undefined ? endTime : current.endTime,
      weekendDays:
        weekendDays !== undefined ? weekendDays : current.weekendDays,
    },
    dept === 'sales' ? DEFAULT_SALES : DEFAULT_TECH
  );

  settings[dept] = next;

  if (dept === 'sales') {
    settings.startTime = next.startTime;
    settings.endTime = next.endTime;
    settings.weekendDays = [...next.weekendDays];
  }

  settings.updatedBy = updatedById;
  await settings.save();

  return settings;
};

/** @deprecated Prefer updateDepartmentShiftSettings */
export const updateShiftSettings = async ({
  startTime,
  endTime,
  weekendDays,
  updatedById,
  department = 'sales',
}) =>
  updateDepartmentShiftSettings({
    department,
    startTime,
    endTime,
    weekendDays,
    updatedById,
  });
