import type { DiffSpec, GitSummary } from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import DiffPanel from './DiffPanel';
import { type GitApi, KIND_LETTER } from './GitPanel';
import { useLiveTick } from './liveTick';
import { type ReviewParams, reviewItems } from './review';

export type { ReviewParams } from './review';

/** How many files open with their diffs showing; the rest open on a click, to keep it light. */
const OPEN_AT_FIRST = 3;
/** How many more files Open all opens at a time: each open file holds a diff editor (#295). */
export const OPEN_ALL_STEP = 20;

/**
 * One open file's diff, which reads again only while it is on screen (or close to it): with many
 * files open, a repo change would otherwise read every one of them again.
 */
function ReviewDiff({
  git,
  flightId,
  spec,
  visible,
  refreshKey,
}: {
  git: GitApi;
  flightId: string;
  spec: DiffSpec;
  visible: boolean;
  refreshKey?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(true);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((seen) => setNear(seen.some((e) => e.isIntersecting)), {
      rootMargin: '300px 0px',
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="review-diff" ref={box}>
      <DiffPanel
        git={git}
        params={{ flightId, spec }}
        visible={visible && near}
        {...(refreshKey !== undefined ? { refreshKey } : {})}
      />
    </div>
  );
}

/**
 * Every diff of a flight's working tree changes or branch changes in one read-only tab (#262),
 * like a pull request's files: an index to jump from, then each file, which opens to its diff.
 * Only open files hold a diff editor. It follows the repo as it changes, like the Git view.
 */
export default function ReviewPanel({
  git,
  params,
  visible,
}: {
  git: GitApi;
  params: ReviewParams;
  visible: boolean;
}) {
  const tick = useLiveTick(params.flightId);
  const [summary, setSummary] = useState<GitSummary | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick only says the repo changed
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    git.summary(params.flightId).then(
      (s) => {
        if (cancelled) return;
        setSummary(s);
        setError(null);
      },
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [git, params.flightId, visible, tick]);

  if (error) return <p className="git-note error">Could not read the changes: {error}</p>;
  if (summary === undefined) return <p className="git-note">Reading the changes...</p>;
  if (summary === null) return <p className="git-note">This folder is not in a git repository.</p>;

  const items = reviewItems(summary, params.which);
  const total =
    params.which === 'branch'
      ? summary.totals.branchFiles
      : summary.totals.staged + summary.totals.unstaged;
  const shown = open ?? new Set(items.slice(0, OPEN_AT_FIRST).map((i) => i.key));
  const closed = items.filter((i) => !shown.has(i.key));
  // A branch diff (base..HEAD) changes only when HEAD does: the newest of the branch's commits.
  const headKey = params.which === 'branch' ? (summary.commits[0]?.sha ?? '') : undefined;
  const toggle = (key: string, to = !shown.has(key)) => {
    const next = new Set(shown);
    if (to) next.add(key);
    else next.delete(key);
    setOpen(next);
  };
  const jump = (key: string) => {
    toggle(key, true);
    requestAnimationFrame(() =>
      document
        .getElementById(`review-${params.flightId}-${key}`)
        ?.scrollIntoView({ block: 'start' }),
    );
  };

  if (items.length === 0) {
    return (
      <p className="git-note">
        {params.which === 'branch' ? 'The branch has no changes of its own.' : 'No changes.'}
      </p>
    );
  }
  return (
    <div className="review">
      <div className="review-head">
        <span>
          {items.length === total
            ? `${total} file${total === 1 ? '' : 's'}`
            : `The first ${items.length} of ${total} files`}
          {params.which === 'branch' && summary.base ? ` since ${summary.base}` : ''}
        </span>
        {closed.length > 0 && (
          <button
            type="button"
            className="link-button"
            title={`Open the next ${Math.min(OPEN_ALL_STEP, closed.length)} files' diffs`}
            onClick={() =>
              setOpen(new Set([...shown, ...closed.slice(0, OPEN_ALL_STEP).map((i) => i.key)]))
            }
          >
            {closed.length > OPEN_ALL_STEP ? `Open next ${OPEN_ALL_STEP}` : 'Open all'}
          </button>
        )}
        <button type="button" className="link-button" onClick={() => setOpen(new Set())}>
          Close all
        </button>
      </div>
      <ol className="review-index" aria-label="Files">
        {items.map((item) => (
          <li key={item.key}>
            <button type="button" className="link-button" onClick={() => jump(item.key)}>
              <span className={`kind kind-${item.file.kind}`}>{KIND_LETTER[item.file.kind]}</span>{' '}
              {item.file.path}
            </button>
          </li>
        ))}
      </ol>
      {items.map((item) => {
        const isOpen = shown.has(item.key);
        return (
          <section key={item.key} id={`review-${params.flightId}-${item.key}`}>
            <button
              type="button"
              className="review-file"
              aria-expanded={isOpen}
              onClick={() => toggle(item.key)}
            >
              <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
              <span className={`kind kind-${item.file.kind}`}>{KIND_LETTER[item.file.kind]}</span>
              <span className="file">{item.file.path}</span>
              <span className="dir">{item.label}</span>
            </button>
            {isOpen && (
              <ReviewDiff
                git={git}
                flightId={params.flightId}
                spec={item.spec}
                visible={visible}
                {...(headKey !== undefined ? { refreshKey: headKey } : {})}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
