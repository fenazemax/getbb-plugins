import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { UrlLink, useRpc } from "@get-bb/plugin-sdk/app";
import type { Details, Job, Repository, rpcContract } from "./contract";
import { safeLink } from "./remote";

const labels: Record<string, string> = {
  open: "Открыт", opened: "Открыт", draft: "Черновик", success: "Пройдено", failure: "Ошибка", failed: "Ошибка",
  running: "Выполняется", in_progress: "Выполняется", pending: "Ожидает", queued: "В очереди", waiting: "Ожидает",
  preparing: "Подготовка", created: "Создано", waiting_for_resource: "Ожидание ресурса", scheduled: "Запланировано",
  requested: "Запрошено", startup_failure: "Ошибка запуска", stale: "Устарело",
  canceled: "Отменено", cancelled: "Отменено", skipped: "Пропущено", manual: "Ручной запуск", neutral: "Нейтрально",
  timed_out: "Истекло время", action_required: "Нужно действие", blocked: "Заблокирован", clean: "Готов к слиянию",
  mergeable: "Готов к слиянию", dirty: "Конфликт", conflict: "Конфликт", behind: "Ветка отстаёт",
  checking: "Проверяется", ci_must_pass: "Нужен успешный CI", ci_still_running: "CI выполняется",
  APPROVED: "Одобрено", REVIEW_REQUIRED: "Нужно ревью", CHANGES_REQUESTED: "Запрошены изменения",
  not_approved: "Нужно ревью", discussions_not_resolved: "Есть открытые обсуждения",
};
const status = (value: string) => labels[value] ?? value.replaceAll("_", " ");
const timestamp = (value: number | string) => new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
const runtime = (seconds: number) => seconds >= 60 ? Math.floor(seconds / 60) + " мин " + seconds % 60 + " с" : seconds + " с";
const Link = ({ url, children, className, title }: { url: string; children: string; className?: string; title?: string }) => {
  const href = safeLink(url);
  return href ? <UrlLink href={href} className={className} title={title}>{children}</UrlLink> : <span className={className} title={title}>{children}</span>;
};

type CiTone = "pending" | "success" | "failure" | "neutral";
const PENDING_STATUSES = new Set([
  "running", "in_progress", "pending", "queued", "waiting", "preparing", "created",
  "waiting_for_resource", "scheduled", "requested",
]);
const FAILURE_STATUSES = new Set(["failure", "failed", "timed_out", "action_required", "startup_failure"]);

const ciTone = (value: string): CiTone => {
  const normalized = value.toLowerCase();
  if (normalized === "success") return "success";
  if (FAILURE_STATUSES.has(normalized)) return "failure";
  if (PENDING_STATUSES.has(normalized)) return "pending";
  return "neutral";
};

const hasPendingCi = (data: Details | null): boolean =>
  Boolean(data?.runs.some(run => ciTone(run.status) === "pending" || run.jobs.some(job => ciTone(job.status) === "pending")));

const CiStatusIcon = ({ value }: { value: string }) => {
  const tone = ciTone(value);
  const label = status(value);
  return (
    <span className={`br-ci-icon is-${tone}`} title={label} role="img" aria-label={label}>
      {tone === "pending" ? (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="br-ci-spinner">
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : tone === "success" ? (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M5 8.2 7.1 10.3 11.2 5.8" stroke="#09090b" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : tone === "failure" ? (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M5.5 5.5 10.5 10.5M10.5 5.5 5.5 10.5" stroke="#09090b" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 8h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
};

const RunSummaryBadge = ({ jobs }: { jobs: Job[] }) => {
  if (!jobs.length) return null;
  let passed = 0;
  let failed = 0;
  for (const job of jobs) {
    const tone = ciTone(job.status);
    if (tone === "success") passed += 1;
    else if (tone === "failure") failed += 1;
  }
  if (failed > 0) {
    const text = failed === 1 ? "1 ошибка" : `${failed} ошибки`;
    return <span className="br-ci-count is-failure" title={`Пройдено: ${passed} из ${jobs.length}, ошибок: ${failed}`}>{text}</span>;
  }
  const allPassed = passed === jobs.length;
  return (
    <span className={`br-ci-count${allPassed ? " is-success" : ""}`} title={`Пройдено заданий: ${passed} из ${jobs.length}`}>
      {passed}/{jobs.length}
    </span>
  );
};

const State = ({ value }: { value: string }) => <span className="br-state" data-status={value}>{status(value)}</span>;
const Timing = ({ job }: { job: Job }) => <small className="br-timing">
  {job.duration !== null ? runtime(job.duration) : ""}{job.date ? (job.duration === null ? "" : " · ") + timestamp(job.date) : ""}
</small>;
const Results = ({ data }: { data: Details }) => <>
  <section className="br-section">
    <h3>Проверки CI</h3>
    {!data.runs.length && <p className="br-muted">{data.publishedSha ? "Для этого коммита пока нет проверок." : "Ветка ещё не опубликована."}</p>}
    {data.runs.map(run => <details className="br-run" key={run.id} open>
      <summary>
        <CiStatusIcon value={run.status} />
        <strong className="br-run-name">{run.name}</strong>
        <RunSummaryBadge jobs={run.jobs} />
        <Timing job={run} />
        <span onClick={event => event.stopPropagation()}>
          <Link url={run.url} className="br-ci-ext" title="Открыть запуск в браузере">↗</Link>
        </span>
      </summary>
      {run.jobs.map(job => <div className="br-job" key={job.id}>
        <CiStatusIcon value={job.status} />
        <Link url={job.url} className="br-ci-link">{job.name}</Link>
        <Timing job={job} />
      </div>)}
    </details>)}
  </section>
  <section className="br-section">
    <h3>Комментарии</h3>
    {!data.discussions.length && <p className="br-muted">Пока нет комментариев.</p>}
    {data.discussions.map(discussion => <article className="br-discussion" key={discussion.id}>
      {(discussion.location || discussion.resolved !== null) && <div className="br-discussion-head">
        <code>{discussion.location}</code>
        {discussion.resolved !== null && <small>{discussion.resolved ? "Решено" : "Открыто"}</small>}
      </div>}
      {discussion.messages.map(message => <div className="br-comment" key={message.id}>
        <strong>{message.author}</strong><Link url={message.url}>{timestamp(message.date) + " ↗"}</Link>
        <p>{message.body}</p>
      </div>)}
    </article>)}
  </section>
</>;

type Selection = { remote: string; branch: string; reviewKey?: string };
const keyOf = (selection: Selection) => JSON.stringify([selection.remote, selection.branch, selection.reviewKey ?? null]);

const useReviews = (environmentId: string) => {
  const rpc = useRpc<typeof rpcContract>();
  const [repository, setRepository] = useState<Repository | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [data, setData] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const live = useRef({ rpc, selection, repository });
  live.current = { rpc, selection, repository };
  const request = useRef(0);

  const refresh = async (next = live.current.selection, fetchContext = false) => {
    const version = ++request.current;
    setLoading(true);
    setError("");
    try {
      let repo = live.current.repository;
      if (fetchContext || !repo || next?.remote !== repo.remote.name) {
        repo = await live.current.rpc.call("context", next?.remote ? { environmentId, remote: next.remote } : { environmentId });
        if (version !== request.current) return;
        setRepository(repo);
      }
      const branch = next?.branch && repo.branches.some(item => item.name === next.branch) ? next.branch :
        repo.branches.find(item => item.name === repo.current)?.name ?? repo.branches[0]?.name;
      if (!branch) {
        setSelection(null);
        setData(null);
        return;
      }
      const reviewKey = branch === next?.branch ? next.reviewKey : undefined;
      const selected = { remote: repo.remote.name, branch, ...(reviewKey ? { reviewKey } : {}) };
      if (next && keyOf(selected) !== keyOf(next)) setData(null);
      setSelection(selected);
      const result = await live.current.rpc.call("details", { environmentId, ...selected });
      if (version === request.current) setData(result);
    } catch (failure) {
      if (version === request.current) setError(failure instanceof Error ? failure.message : "Не удалось обновить данные.");
    } finally {
      if (version === request.current) setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    return () => { request.current += 1; };
  }, [environmentId]);

  const ciActive = hasPendingCi(data);
  useEffect(() => {
    const intervalMs = ciActive ? 15_000 : 60_000;
    const timer = window.setInterval(() => { void refresh(undefined, true); }, intervalMs);
    return () => { window.clearInterval(timer); };
  }, [environmentId, ciActive]);

  const choose = (next: Selection) => {
    if (!selection || keyOf(next) !== keyOf(selection)) {
      setSelection(next);
      setData(null);
      void refresh(next);
    }
  };
  const merge = async (reviewKey: string) => {
    const current = live.current.selection;
    if (!current) throw new Error("Сначала выбери ветку и PR или MR.");
    const result = await live.current.rpc.call("merge", { environmentId, ...current, reviewKey });
    await refresh(current, true);
    return result;
  };
  return { repository, selection, data, error, loading, choose, refresh, merge };
};

const windowBounds = (x: number, y: number, width: number, height: number) => {
  const w = Math.min(window.innerWidth - 16, Math.max(340, width));
  const h = Math.min(window.innerHeight - 16, Math.max(290, height));
  return { x: Math.max(8, Math.min(x, window.innerWidth - w - 8)), y: Math.max(8, Math.min(y, window.innerHeight - h - 8)), width: w, height: h };
};

type ReviewsContentProps = {
  environmentId: string;
  onPopOut?: () => void;
  close?: () => void;
  headerProps?: Record<string, unknown>;
};

const ReviewsContent = ({ environmentId, onPopOut, close, headerProps }: ReviewsContentProps) => {
  const { repository, selection, data, error, loading, choose, refresh, merge } = useReviews(environmentId);
  const [query, setQuery] = useState("");
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const clearAction = () => {
    setActionError("");
    setNotice("");
  };
  const updateQuery = (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value);
  const selectRemote = (event: ChangeEvent<HTMLSelectElement>) => {
    setQuery("");
    clearAction();
    choose({ remote: event.target.value, branch: repository?.current ?? "" });
  };
  const selectBranch = (event: ChangeEvent<HTMLSelectElement>) => {
    if (repository) {
      clearAction();
      choose({ remote: repository.remote.name, branch: event.target.value });
    }
  };
  const selectReview = (event: ChangeEvent<HTMLSelectElement>) => {
    if (selection) {
      clearAction();
      choose({ ...selection, reviewKey: event.target.value });
    }
  };
  const forceRefresh = () => {
    setActionError("");
    void refresh(undefined, true);
  };
  const review = data?.reviews.find(item => item.key === data.selectedKey);
  const provider = repository?.remote.provider;
  const kind = provider === "gitlab" ? "MR" : "PR";
  const marker = provider === "gitlab" ? "!" : "#";
  const branches = repository?.branches.filter(branch => branch.name === selection?.branch || branch.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const canMerge = Boolean(review && ["open", "opened"].includes(review.status));
  const mergeReview = async () => {
    if (!review || !data) return;
    const { key, id, base } = review;
    const target = base || data.base;
    setMergingKey(key);
    setActionError("");
    setNotice("");
    try {
      const result = await merge(key);
      setNotice(result.merged ? kind + " " + marker + id + " слит" + (target ? " в " + target : "") + "." : result.message);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Не удалось слить " + kind + " " + marker + id + ".");
    } finally {
      setMergingKey(null);
    }
  };

  return <>
    <header className="br-toolbar" {...headerProps}>
      <strong>Ветки и ревью</strong>
      {onPopOut && <button type="button" onClick={onPopOut} aria-label="Открыть в плавающем окне" title="Открыть в плавающем окне">↗</button>}
      <button type="button" onClick={forceRefresh} disabled={loading || mergingKey !== null} aria-label="Обновить" title="Обновить">↻</button>
      {close && <button type="button" onClick={close} aria-label="Закрыть" title="Закрыть">×</button>}
    </header>
    <div className="br-scroll" aria-busy={loading}>
      {repository && <div className="br-controls">
        {repository.remotes.length > 1 ?
          <select aria-label="Репозиторий" value={selection?.remote ?? repository.remote.name} onChange={selectRemote} disabled={mergingKey !== null}>
            {repository.remotes.map(remote => <option key={remote.name} value={remote.name}>{remote.name} · {remote.label}</option>)}
          </select> : <small>{repository.remote.label}</small>}
        <input aria-label="Поиск ветки" placeholder="Поиск ветки" value={query} onChange={updateQuery} />
        {branches.length ? <select aria-label="Ветка" value={selection?.branch ?? ""} onChange={selectBranch} disabled={mergingKey !== null}>
          {branches.map(branch => <option key={branch.name} value={branch.name}>{branch.name} {branch.local && !branch.published ? "(локальная)" : !branch.local ? "(удалённая)" : ""}</option>)}
        </select> : <p className="br-muted">Нет веток.</p>}
      </div>}
      {error && <div className="br-error" role="alert">{error} {data && <small>Данные на {timestamp(data.updatedAt)}.</small>}
        <button type="button" onClick={forceRefresh}>Повторить</button>
      </div>}
      {notice && <div className="br-notice" role="status">{notice}</div>}
      {actionError && <div className="br-error" role="alert">{actionError}</div>}
      {!data && loading && <p className="br-muted" role="status">Загрузка…</p>}
      {data && <>
        <section className="br-section">
          {data.reviews.length > 1 && <select aria-label={kind} value={data.selectedKey ?? ""} onChange={selectReview} disabled={mergingKey !== null}>
            {data.reviews.map(item => <option key={item.key} value={item.key}>{provider === "gitlab" ? "!" : "#"}{item.id} · {item.title} → {item.base}</option>)}
          </select>}
          {review ? <>
            <div className="br-review-top">
              <Link url={review.url}>{(provider === "gitlab" ? "!" : "#") + review.id + " ↗"}</Link>
              <State value={review.status} />{review.checks.map(check => <State key={check} value={check} />)}
            </div>
            <h2>{review.title}</h2><small>Обновлено {timestamp(review.updatedAt)}</small>
            <div className="br-merge">
              <button type="button" className="br-merge-submit" onClick={mergeReview}
                disabled={mergingKey !== null || !canMerge}
                title={canMerge ? "Слить " + kind + " " + marker + review.id : review.status === "draft" ? "Черновик нельзя слить" : "Этот " + kind + " сейчас нельзя слить"}>
                {mergingKey === review.key ? "Слияние…" : "Слить " + kind + " " + marker + review.id}
              </button>
            </div>
          </> : <p className="br-muted">Открытого {kind} нет.</p>}
          <p>Целевая ветка <code>{data.base || "—"}</code> · {data.behind === null ? "Отставание неизвестно" : data.behind ? "Отставание: " + data.behind + " комм." : "Ветка актуальна"}</p>
          {data.publishedSha && <small>CI для <code>{data.publishedSha.slice(0, 8)}</code></small>}
          {Boolean(data.unpublished) && <p>Локальных коммитов без публикации: {data.unpublished}</p>}
          {data.publishedSha && data.unpublished === null && data.local && <p>Не удалось сравнить локальный и опубликованный коммиты.</p>}
        </section>
        <Results data={data} />
      </>}
    </div>
  </>;
};

export const ReviewsPanel = ({ environmentId, onPopOut }: { environmentId: string; onPopOut?: () => void }) => (
  <section className="br-panel" data-bb-plugin="branch-reviews" aria-label="Ветки и ревью">
    <ReviewsContent environmentId={environmentId} onPopOut={onPopOut} />
  </section>
);

export default ({ environmentId, close }: { environmentId: string; close: () => void }) => {
  const [bounds, setBounds] = useState(() => windowBounds(window.innerWidth - 620, 80, 590, window.innerHeight - 150));
  const pointer = useRef<{ id: number; x: number; y: number; resize: boolean; initial: typeof bounds } | null>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    const resize = () => setBounds(b => windowBounds(b.x, b.y, b.width, b.height));
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  const begin = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest("button"))) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, initial: bounds, resize: event.currentTarget.dataset.resize === "true" };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const drag = pointer.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const { x, y, width, height } = drag.initial;
    setBounds(drag.resize ? windowBounds(x, y, width + dx, height + dy) : windowBounds(x + dx, y + dy, width, height));
  };
  const stop = () => { pointer.current = null; };
  const pointerHandlers = { onPointerDown: begin, onPointerMove: move, onPointerUp: stop, onPointerCancel: stop, onLostPointerCapture: stop };

  return createPortal(<section ref={panel} tabIndex={-1} role="dialog" aria-label="Ветки и ревью"
    data-bb-plugin="branch-reviews" data-bb-plugin-root="branch-reviews" className="br-window"
    style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <ReviewsContent environmentId={environmentId} close={close} headerProps={pointerHandlers} />
    <div className="br-resize" data-resize="true" aria-hidden="true" {...pointerHandlers} />
  </section>, document.body);
};
