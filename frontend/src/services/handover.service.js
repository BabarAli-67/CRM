import api from '../config/api.config.js';

export const getHandoverQueue = async () => {
  const response = await api.get('/handover/queue');
  return response.data.data.leads;
};

export const getTechPipeline = async () => {
  const response = await api.get('/handover/tech-pipeline');
  return response.data.data.leads;
};

export const getCstClients = async (state = 'active') => {
  const response = await api.get('/handover/cst-clients', {
    params: { state },
  });
  return response.data.data.leads || [];
};

export const setCstClientState = async (leadId, cstClientState) => {
  const response = await api.patch(`/handover/${leadId}/cst-client-state`, {
    cstClientState,
  });
  return response.data.data.lead;
};

export const getTechList = async () => {
  const response = await api.get('/handover/tech-list');
  return response.data.data.techs;
};

/** Move pending_review client into the Onboard tab (no tech assign yet). */
export const markClientOnboarded = async (leadId) => {
  const response = await api.patch(`/handover/${leadId}/onboard`);
  return response.data.data.lead;
};

/** CST Client Detail — save Activation Call Yes/No (+ timestamp when Yes). */
export const setActivationCall = async (leadId, done) => {
  const response = await api.patch(`/handover/${leadId}/activation-call`, {
    done: Boolean(done),
  });
  return response.data.data.lead;
};

/** CST Client Detail — persist Onboarding Welcome Email send status. */
export const setWelcomeEmail = async (leadId, { sent, toEmail }) => {
  const response = await api.patch(`/handover/${leadId}/welcome-email`, {
    sent: Boolean(sent),
    ...(toEmail != null ? { toEmail } : {}),
  });
  return response.data.data.lead;
};

/** Active retention schedules for CST dashboard exact-time alerts. */
export const getRetentionReminders = async () => {
  const response = await api.get('/handover/retention-reminders');
  return response.data.data.leads;
};

/** Schedule / update / clear retention (pass at: null to clear). */
export const setRetention = async (leadId, at) => {
  const response = await api.patch(`/handover/${leadId}/retention`, {
    at: at == null ? null : at,
  });
  return response.data.data.lead;
};

/** Mark retention exact-time alert as fired / acknowledged. */
export const markRetentionAlert = async (leadId, { exactTimeFired }) => {
  const response = await api.patch(`/handover/${leadId}/retention/alert`, {
    exactTimeFired: Boolean(exactTimeFired),
  });
  return response.data.data.lead;
};

/** Mark retention callback done. */
export const markRetentionDone = async (leadId) => {
  const response = await api.patch(`/handover/${leadId}/retention/done`);
  return response.data.data.lead;
};

/**
 * Mark Retention Paid for the current cycle.
 * @param {string} leadId
 * @param {{ amount: number, serviceName: string, note?: string, paidAt?: string }} payload
 */
export const markRetentionPaid = async (leadId, payload) => {
  const response = await api.patch(`/handover/${leadId}/retention/paid`, {
    amount: Number(payload?.amount) || 0,
    serviceName: String(payload?.serviceName || '').trim(),
    ...(payload?.note != null ? { note: payload.note } : {}),
    ...(payload?.paidAt != null ? { paidAt: payload.paidAt } : {}),
  });
  return response.data.data.lead;
};

/** CST Client Detail — save Products / Services & Custom Scope. */
export const setServiceScope = async (leadId, { selected, otherNote }) => {
  const response = await api.patch(`/handover/${leadId}/service-scope`, {
    selected: Array.isArray(selected) ? selected : [],
    otherNote: otherNote ?? null,
  });
  return response.data.data.lead;
};

/**
 * CST Client Detail — unified save for all portfolio sections.
 * Pass only the sections you want to write; future sections can be added
 * to the same payload (keywords, reports, …).
 */
export const saveClientPortfolio = async (leadId, payload) => {
  const response = await api.patch(`/handover/${leadId}/portfolio`, payload);
  return response.data.data.lead;
};

/** CST — update Base / Upsell / Total pending balances (recomputes Collected). */
export const updateClientBalances = async (leadId, payload) => {
  const response = await api.patch(`/handover/${leadId}/balances`, payload);
  return response.data.data.lead;
};

/** CST — set Document Sign Yes/No + optional signed file. */
export const updateClientSignedDocument = async (
  leadId,
  { documentSigned, file }
) => {
  const formData = new FormData();
  formData.append('documentSigned', documentSigned ? 'yes' : 'no');
  if (file) formData.append('signedDocument', file);
  const response = await api.patch(
    `/handover/${leadId}/signed-document`,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } }
  );
  return response.data.data.lead;
};

export const clientSignedDocumentUrl = (leadId) =>
  `/handover/${leadId}/signed-document`;

/** CST Client Detail — append one upsell (+ optional new saved card). */
export const addClientUpsell = async (leadId, payload) => {
  const response = await api.post(`/handover/${leadId}/upsell`, payload);
  return response.data.data.lead;
};

/** CST / Tech — post a shared client comment with optional mentions + files. */
export const addClientComment = async (leadId, { body, mentionIds, files }) => {
  const formData = new FormData();
  formData.append('body', body || '');
  formData.append('mentions', JSON.stringify(mentionIds || []));
  for (const file of files || []) {
    formData.append('files', file);
  }
  const response = await api.post(`/handover/${leadId}/comments`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data.data.lead;
};

/** Mark client comments as read for the current CST / Tech user. */
export const markClientCommentsRead = async (leadId) => {
  const response = await api.patch(`/handover/${leadId}/comments/read`);
  return response.data.data;
};

/** Unread client-comment inbox for CST / Tech notification bell. */
export const getCommentNotifications = async () => {
  const response = await api.get('/handover/comment-notifications');
  return response.data.data;
};

export const clientCommentAttachmentUrl = (leadId, commentId, filename) =>
  `/handover/${leadId}/comments/${commentId}/files/${encodeURIComponent(
    filename
  )}`;

/** Delete a comment file attachment (image, PDF, doc, video, etc.). */
export const deleteClientCommentAttachment = async (
  leadId,
  commentId,
  filename
) => {
  const response = await api.delete(
    `/handover/${leadId}/comments/${commentId}/files/${encodeURIComponent(
      filename
    )}`
  );
  return response.data.data.lead;
};

/** Deep-link to the shared Comments tab for CST / Tech Head / Tech Team. */
export const clientCommentsPath = (role, leadId) => {
  if (role === 'tech_team') {
    return `/dashboard/tech-team/client/${leadId}?tab=comments`;
  }
  if (role === 'tech_head') {
    return `/dashboard/tech-head/client/${leadId}?tab=comments`;
  }
  return `/dashboard/cst-manager/client/${leadId}?tab=comments&from=onboard`;
};

/** Tech — save live portfolio keywords.
 * Keywords are upsert-merged server-side; pass removeKeywordIds to delete. */
export const saveLivePortfolio = async (leadId, payload) => {
  const response = await api.patch(`/handover/${leadId}/live-portfolio`, payload);
  return response.data.data.lead;
};

/** Upload monthly report PDF (Tech). */
export const uploadMonthlyReport = async (
  leadId,
  { title, reportMonth, file }
) => {
  const formData = new FormData();
  formData.append('title', title || '');
  if (reportMonth) formData.append('reportMonth', reportMonth);
  formData.append('report', file);
  const response = await api.post(
    `/handover/${leadId}/monthly-reports`,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } }
  );
  return response.data.data.lead;
};

/** Fetch monthly report PDF blob (auth). Throws with a clear message on API errors. */
export const fetchMonthlyReportBlob = async (leadId, filename) => {
  if (!leadId || !filename) {
    throw new Error('Report file URL or data is missing.');
  }

  try {
    const response = await api.get(
      `/handover/${leadId}/monthly-reports/${encodeURIComponent(filename)}`,
      { responseType: 'blob' }
    );
    const blob = response.data;
    const type = String(blob?.type || '').toLowerCase();
    if (type.includes('json') || type.startsWith('text/')) {
      let message = 'Failed to load monthly report PDF.';
      try {
        const parsed = JSON.parse(await blob.text());
        if (parsed?.message) message = String(parsed.message);
      } catch {
        // ignore
      }
      throw new Error(message);
    }
    if (!(blob instanceof Blob) || blob.size === 0) {
      throw new Error('PDF file is empty or missing.');
    }
    return type.includes('pdf')
      ? blob
      : new Blob([blob], { type: 'application/pdf' });
  } catch (err) {
    if (err instanceof Error && !err.response) throw err;
    const data = err?.response?.data;
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text());
        if (parsed?.message) throw new Error(String(parsed.message));
      } catch (inner) {
        if (inner instanceof Error && inner.message) throw inner;
      }
    }
    throw new Error(
      err?.response?.data?.message ||
        err?.message ||
        'Failed to load monthly report PDF.'
    );
  }
};

export const assignHandover = async (leadId, payload) => {
  const body =
    typeof payload === 'string' ? { techId: payload } : { ...payload };
  const response = await api.patch(`/handover/${leadId}/assign`, body);
  return response.data.data.lead;
};

export const getMyTaskStats = async () => {
  const response = await api.get('/handover/my-task-stats');
  return (
    response.data.data || {
      totalTasks: 0,
      tasksPending: 0,
      tasksCompleted: 0,
    }
  );
};

export const confirmKeywordsRanked = async (leadId) => {
  const response = await api.patch(
    `/handover/${leadId}/confirm-keywords-ranked`
  );
  return response.data.data.lead;
};

export const getMyProjects = async () => {
  const response = await api.get('/handover/my-projects');
  return response.data.data.leads || [];
};

export const getMyCompletedProjects = async () => {
  const response = await api.get('/handover/my-projects/completed');
  return response.data.data.leads || [];
};

export const getMyPriorityProjects = async () => {
  const response = await api.get('/handover/my-projects/priority');
  return response.data.data.leads || [];
};

export const updateMilestone = async (leadId, milestone) => {
  const response = await api.patch(`/handover/${leadId}/milestone`, {
    milestone,
  });
  return response.data.data.lead;
};

export const saveDevelopedWebsiteUrl = async (leadId, developedWebsiteUrl) => {
  const response = await api.patch(
    `/handover/${leadId}/developed-website-url`,
    { developedWebsiteUrl }
  );
  return response.data.data.lead;
};

/** SEO Expert — Content Writer / Designer / SMM roster for creative requests. */
export const getCreativeTeam = async () => {
  const response = await api.get('/handover/creative-team');
  return response.data.data.members || [];
};

/** Content / Design / Social — SEO-requested tasks for My Projects. */
export const getMyCreativeRequests = async () => {
  const response = await api.get('/handover/my-creative-requests');
  return response.data.data.tasks || [];
};

/** SEO Expert — request Content / Creative / Social help on a project. */
export const createCreativeRequest = async (leadId, payload) => {
  const response = await api.post(
    `/handover/${leadId}/creative-requests`,
    payload
  );
  return response.data.data;
};

/** Assignee / SEO — update creative request status (optional submission link/note). */
export const updateCreativeRequestStatus = async (
  leadId,
  requestId,
  status,
  extra = {}
) => {
  const body = { status };
  if (extra.submissionLink != null) {
    body.submissionLink = extra.submissionLink;
  }
  if (extra.submissionNote != null) {
    body.submissionNote = extra.submissionNote;
  }
  const response = await api.patch(
    `/handover/${leadId}/creative-requests/${requestId}/status`,
    body
  );
  return response.data.data.lead;
};

/** Mentor — Interns assigned under the logged-in specialist. */
export const getMyInterns = async () => {
  const response = await api.get('/handover/my-interns');
  return response.data.data.interns || [];
};

/** Intern — mentor-assigned tasks for My Projects. */
export const getMyInternTasks = async () => {
  const response = await api.get('/handover/my-intern-tasks');
  return response.data.data.tasks || [];
};

/** Mentor — assign work to an Intern on a project. */
export const createInternTask = async (leadId, payload) => {
  const response = await api.post(`/handover/${leadId}/intern-tasks`, payload);
  return response.data.data;
};

/** Intern / mentor — update intern task status (optional submission link/note). */
export const updateInternTaskStatus = async (
  leadId,
  taskId,
  status,
  extra = {}
) => {
  const body = { status };
  if (extra.submissionLink != null) {
    body.submissionLink = extra.submissionLink;
  }
  if (extra.submissionNote != null) {
    body.submissionNote = extra.submissionNote;
  }
  const response = await api.patch(
    `/handover/${leadId}/intern-tasks/${taskId}/status`,
    body
  );
  return response.data.data.lead;
};

/** Super Admin override (Phase 3.4.3) — requires overrideReason. */
export const reassignHandover = async (leadId, payload) => {
  const response = await api.patch(`/handover/${leadId}/reassign`, payload);
  return response.data.data.lead;
};
