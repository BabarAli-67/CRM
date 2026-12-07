import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import useAuth from './useAuth.hook.js';
import { getShift } from '../services/shift.service.js';

const isTechDepartmentRole = (role) =>
  role === 'tech_team' || role === 'tech_head';

/**
 * Shared shift settings + server-skewed clock.
 * Uses the `shiftSettings` query so Super Admin saves re-render consumers immediately.
 * `settings` resolves to the caller's department window (Sales or Tech).
 */
export default function useShiftClock() {
  const { user } = useAuth();
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['shiftSettings'],
    queryFn: getShift,
    refetchInterval: 5 * 60 * 1000,
    staleTime: 30_000,
  });

  const raw = data?.settings ?? null;

  const settings = useMemo(() => {
    if (!raw) return null;
    const dept = isTechDepartmentRole(user?.role) ? 'tech' : 'sales';
    const win = raw[dept];
    if (win?.startTime && win?.endTime) {
      return {
        ...raw,
        startTime: win.startTime,
        endTime: win.endTime,
        weekendDays: Array.isArray(win.weekendDays)
          ? win.weekendDays
          : raw.weekendDays,
        department: dept,
      };
    }
    return { ...raw, department: dept };
  }, [raw, user?.role]);

  const offsetMs = useMemo(() => {
    if (!data?.serverTime) return 0;
    return new Date(data.serverTime).getTime() - Date.now();
  }, [data?.serverTime]);

  const now = useCallback(() => new Date(Date.now() + offsetMs), [offsetMs]);

  return {
    settings,
    rawSettings: raw,
    now,
    loading: isLoading && !settings,
    refreshing: isFetching,
  };
}
