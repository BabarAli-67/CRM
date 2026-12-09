import api from '../config/api.config.js';

/** @param {{ month?: number, year?: number }} [params] */
export const getMonthlyReport = async (params = {}) => {
  const response = await api.get('/reports/monthly', { params });
  return response.data.data;
};

/**
 * Sales department performance (Agents + Closers).
 * @param {{ preset?: 'today'|'week'|'month'|'custom', from?: string, to?: string }} [params]
 */
export const getSalesDepartmentReport = async (params = {}) => {
  const response = await api.get('/reports/sales-department', { params });
  return response.data.data;
};

/**
 * Super Admin — assign / update a monthly sales target for an Agent or Closer.
 * @param {string} userId
 * @param {{ amount: number, periodKey?: string }} payload
 */
export const setSalesTarget = async (userId, payload) => {
  const response = await api.put(`/reports/sales-targets/${userId}`, payload);
  return response.data.data;
};

/**
 * CST department clients + payment / tech summary (Admin + Auditor).
 * @param {{ preset?: 'today'|'week'|'month'|'custom', from?: string, to?: string }} [params]
 */
export const getCstDepartmentReport = async (params = {}) => {
  const response = await api.get('/reports/cst-department', { params });
  return response.data.data;
};

/** Tech department projects + silent intern activity (Admin + Auditor). */
export const getTechDepartmentReport = async () => {
  const response = await api.get('/reports/tech-department');
  return response.data.data;
};

/**
 * Unified employee performance (Sales / Tech / CST).
 * @param {{ month?: string }} [params] YYYY-MM PKT
 */
export const getPerformanceReport = async (params = {}) => {
  const response = await api.get('/reports/performance', { params });
  return response.data.data;
};
