import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateMilestone } from '../../services/handover.service.js';

/** Visual steps — API `assigned` displays as Pending. */
const STEPS = [
  { key: 'assigned', label: 'Pending' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'ongoing_seo', label: 'Ongoing (SEO)' },
  { key: 'completed', label: 'Completed' },
];

/** Default for non-Developer / non-SEO roles (Content, Design, SMM, …). */
const NEXT_OPTIONS = {
  assigned: [{ value: 'in_progress', label: 'Start in Progress' }],
  in_progress: [
    { value: 'ongoing_seo', label: 'Mark → Ongoing (SEO)' },
    { value: 'completed', label: 'Task Completed' },
  ],
  ongoing_seo: [
    { value: 'in_progress', label: 'Start in Progress' },
    { value: 'completed', label: 'Task Completed' },
  ],
};

/** Developers: In Progress first, then Web Ongoing (SEO). No Completed on card. */
const DEVELOPER_NEXT_OPTIONS = {
  assigned: [{ value: 'in_progress', label: 'In Progress' }],
  in_progress: [{ value: 'ongoing_seo', label: 'Web Ongoing (SEO)' }],
  ongoing_seo: [],
};

/** SEO Experts: start work + complete (no Developer handoff button). */
const SEO_NEXT_OPTIONS = {
  assigned: [{ value: 'in_progress', label: 'Start in Progress' }],
  in_progress: [{ value: 'completed', label: 'Task Completed' }],
  ongoing_seo: [
    { value: 'in_progress', label: 'Start in Progress' },
    { value: 'completed', label: 'Task Completed' },
  ],
};

export const DEVELOPER_WEBSITE_URL_REQUIRED_MSG =
  'Please enter and save the Website URL before moving to Ongoing SEO';

const hasSavedWebsiteUrl = (url) => Boolean(String(url || '').trim());

/**
 * Forward-only milestone stepper for tech-assigned projects.
 *
 * @param {string} leadId
 * @param {string} [status] Current handover.cstStatus / techStatus
 * @param {boolean} [developerHandoffOnly] Developer: In Progress → Web Ongoing (SEO)
 * @param {string} [developedWebsiteUrl] Saved Developer Website URL (required for SEO handoff)
 * @param {string} [websiteUrlDraft] Current Website URL input (detect unsaved draft)
 * @param {boolean} [seoStatusActions] SEO Expert: Start in Progress + Task Completed
 * @param {boolean} [actionsDisabled] Lock all next-step buttons (SEO waiting gate)
 * @param {string} [disabledNote] Subtle note shown when locked
 * @param {(lead: object) => void} [onUpdated]
 */
export default function MilestoneStepper({
  leadId,
  status = 'assigned',
  developerHandoffOnly = false,
  developedWebsiteUrl = '',
  websiteUrlDraft,
  seoStatusActions = false,
  actionsDisabled = false,
  disabledNote = '',
  onUpdated,
}) {
  const queryClient = useQueryClient();
  const [websiteUrlWarning, setWebsiteUrlWarning] = useState('');

  const current =
    status === 'assigned_to_tech' ? 'assigned' : status || 'assigned';

  const currentIndex = Math.max(
    0,
    STEPS.findIndex((s) => s.key === current)
  );
  const optionMap = developerHandoffOnly
    ? DEVELOPER_NEXT_OPTIONS
    : seoStatusActions
      ? SEO_NEXT_OPTIONS
      : NEXT_OPTIONS;
  const nextOptions = optionMap[current] || [];
  const isComplete = current === 'completed';
  // When on Ongoing (SEO), treat that step as reached even if we skipped visually
  // from In Progress; Completed still shows as last.
  const displayIndex =
    current === 'ongoing_seo'
      ? STEPS.findIndex((s) => s.key === 'ongoing_seo')
      : currentIndex;
  const savedWebsiteUrl = String(developedWebsiteUrl || '').trim();
  const draftWebsiteUrl =
    websiteUrlDraft === undefined
      ? savedWebsiteUrl
      : String(websiteUrlDraft || '').trim();
  const hasSavedDevelopedWebsiteUrl = hasSavedWebsiteUrl(savedWebsiteUrl);
  const typedButUnsaved =
    Boolean(draftWebsiteUrl) && draftWebsiteUrl !== savedWebsiteUrl;
  const needsWebsiteUrlForSeo =
    developerHandoffOnly && !hasSavedDevelopedWebsiteUrl;

  useEffect(() => {
    if (hasSavedDevelopedWebsiteUrl) {
      setWebsiteUrlWarning('');
    }
  }, [hasSavedDevelopedWebsiteUrl, leadId]);

  const mutation = useMutation({
    mutationFn: (milestone) => updateMilestone(leadId, milestone),
    onSuccess: (lead) => {
      setWebsiteUrlWarning('');
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myCompletedProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myPriorityProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myTaskStats'] });
      queryClient.invalidateQueries({ queryKey: ['handoverQueue'] });
      queryClient.invalidateQueries({ queryKey: ['cstTechPipeline'] });
      queryClient.invalidateQueries({ queryKey: ['pipeline', 'leads'] });
      queryClient.invalidateQueries({ queryKey: ['techHeadAssigned'] });
      queryClient.invalidateQueries({ queryKey: ['techHeadPriority'] });
      queryClient.invalidateQueries({ queryKey: ['techHeadBadges'] });
      onUpdated?.(lead);
    },
  });

  const showDeveloperWebsiteWarning =
    developerHandoffOnly &&
    current === 'in_progress' &&
    (Boolean(websiteUrlWarning) ||
      needsWebsiteUrlForSeo ||
      (typedButUnsaved && !hasSavedDevelopedWebsiteUrl));

  return (
    <div className="space-y-3">
      <ol className="flex flex-wrap items-center gap-2">
        {STEPS.map((step, index) => {
          const done =
            index < displayIndex || (isComplete && index < STEPS.length - 1);
          const active = index === displayIndex && !isComplete;
          const reached = index <= displayIndex || isComplete;

          return (
            <li key={step.key} className="flex items-center gap-2">
              {index > 0 ? (
                <span
                  className={[
                    'hidden h-px w-6 sm:block',
                    reached ? 'bg-orange-500/70' : 'bg-zinc-700',
                  ].join(' ')}
                  aria-hidden
                />
              ) : null}
              <span
                className={[
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ring-1 ring-inset',
                  done || (isComplete && index === displayIndex)
                    ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                    : active
                      ? 'bg-orange-600/20 text-orange-200 ring-orange-500/40'
                      : 'bg-zinc-800/60 text-zinc-500 ring-zinc-700/60',
                ].join(' ')}
              >
                <span
                  className={[
                    'flex h-5 w-5 items-center justify-center rounded-full text-[10px]',
                    done || isComplete
                      ? 'bg-emerald-500/30 text-emerald-200'
                      : active
                        ? 'bg-orange-600 text-white'
                        : 'bg-zinc-700 text-zinc-400',
                  ].join(' ')}
                >
                  {done || isComplete ? '✓' : index + 1}
                </span>
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        {!isComplete ? (
          nextOptions.map((opt) => {
            const isSeoHandoff =
              developerHandoffOnly && opt.value === 'ongoing_seo';
            const urlBlocksSeo = isSeoHandoff && needsWebsiteUrlForSeo;
            const hardDisabled = mutation.isPending || actionsDisabled;
            const visuallyBlocked = hardDisabled || urlBlocksSeo;
            const blockTitle = actionsDisabled
              ? disabledNote || undefined
              : urlBlocksSeo
                ? DEVELOPER_WEBSITE_URL_REQUIRED_MSG
                : undefined;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={hardDisabled}
                aria-disabled={visuallyBlocked}
                title={blockTitle}
                onClick={() => {
                  if (actionsDisabled) return;
                  if (isSeoHandoff && needsWebsiteUrlForSeo) {
                    setWebsiteUrlWarning(DEVELOPER_WEBSITE_URL_REQUIRED_MSG);
                    return;
                  }
                  setWebsiteUrlWarning('');
                  mutation.mutate(opt.value);
                }}
                className={[
                  'rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-500',
                  visuallyBlocked
                    ? 'cursor-not-allowed opacity-50'
                    : '',
                  'disabled:cursor-not-allowed disabled:opacity-50',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {mutation.isPending ? 'Updating…' : opt.label}
              </button>
            );
          })
        ) : (
          <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/35">
            Completed
          </span>
        )}

        {actionsDisabled && disabledNote ? (
          <p className="w-full text-xs text-amber-400/90">{disabledNote}</p>
        ) : null}

        {showDeveloperWebsiteWarning ? (
          <p role="alert" className="w-full text-xs text-amber-400/90">
            {websiteUrlWarning || DEVELOPER_WEBSITE_URL_REQUIRED_MSG}
          </p>
        ) : null}

        {mutation.isError ? (
          <p role="alert" className="text-xs text-red-300">
            {mutation.error?.response?.data?.message ||
              'Failed to update milestone.'}
          </p>
        ) : null}
      </div>
    </div>
  );
}
