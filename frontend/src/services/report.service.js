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

/** CST department clients + payment / tech summary (Admin + Auditor). */
export const getCstDepartmentReport = async () => {
  const response = await api.get('/reports/cst-department');
  return response.data.data;
};

/** Tech department projects + silent intern activity (Admin + Auditor). */
export const getTechDepartmentReport = async () => {
  const response = await api.get('/reports/tech-department');
  return response.data.data;
};
