import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { UrlLink, useRpc } from "@get-bb/plugin-sdk/app";
import type { Details, Job, Repository, rpcContract } from "./contract";
import { safeLink } from "./remote";

const labels: Record<string, string> = {
  open: "Открыт", opened: "Открыт", draft: "Черновик", success: "Пройдено", failure: "Ошибка", failed: "Ошибка",
  running: "Выполняется", in_progress: "Выполняется", pending: "Ожидает", queued: "В очереди", waiting: "Ожидает",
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
const Link = ({ url, children }: { url: string; children: string }) => {
  const href = safeLink(url);
  return href ? <UrlLink href={href}>{children}</UrlLink> : <span>{children}</span>;
};
const State = ({ value }: { value: string }) => <span className="br-state" data-status={value}>{status(value)}</span>;
const Timing = ({ job }: { job: Job }) => <small>
  {job.duration !== null ? runtime(job.duration) : ""}{job.date ? (job.duration === null ? "" : " · ") + timestamp(job.date) : ""}
</small>;
const Results = ({ data }: { data: Details }) => <>
  <section className="br-section">
    <h3>Проверки CI</h3>
    {!data.runs.length && <p className="br-muted">{data.publishedSha ? "Для этого коммита пока нет проверок." : "Ветка ещё не опубликована."}</p>}
    {data.runs.map(run => <details className="br-run" key={run.id} open>
      <summary><strong>{run.name}</strong><State value={run.status} /><Timing job={run} /></summary>
      <div className="br-job"><Link url={run.url}>Открыть запуск ↗</Link><small>Заданий: {run.jobs.length}</small></div>
      {run.jobs.map(job => <div className="br-job" key={job.id}>
        <Link url={job.url}>{job.name}</Link><State value={job.status} /><Timing job={job} />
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
    const timer = window.setInterval(() => { void refresh(undefined, true); }, 60_000);
    return () => { request.current += 1; window.clearInterval(timer); };
  }, [environmentId]);

  const choose = (next: Selection) => {
    if (!selection || keyOf(next) !== keyOf(selection)) {
      setSelection(next);
      setData(null);
      void refresh(next);
    }
  };
  return { repository, selection, data, error, loading, choose, refresh };
};

const windowBounds = (x: number, y: number, width: number, height: number) => {
  const w = Math.min(window.innerWidth - 16, Math.max(340, width));
  const h = Math.min(window.innerHeight - 16, Math.max(290, height));
  return { x: Math.max(8, Math.min(x, window.innerWidth - w - 8)), y: Math.max(8, Math.min(y, window.innerHeight - h - 8)), width: w, height: h };
};

export default ({ environmentId, close }: { environmentId: string; close: () => void }) => {
  const { repository, selection, data, error, loading, choose, refresh } = useReviews(environmentId);
  const [bounds, setBounds] = useState(() => windowBounds(window.innerWidth - 620, 80, 590, window.innerHeight - 150));
  const pointer = useRef<{ id: number; x: number; y: number; resize: boolean; initial: typeof bounds } | null>(null);
  const [query, setQuery] = useState("");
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
  const updateQuery = (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value);
  const selectRemote = (event: ChangeEvent<HTMLSelectElement>) => {
    setQuery("");
    choose({ remote: event.target.value, branch: repository?.current ?? "" });
  };
  const selectBranch = (event: ChangeEvent<HTMLSelectElement>) => {
    if (repository) choose({ remote: repository.remote.name, branch: event.target.value });
  };
  const selectReview = (event: ChangeEvent<HTMLSelectElement>) => {
    if (selection) choose({ ...selection, reviewKey: event.target.value });
  };
  const forceRefresh = () => { void refresh(undefined, true); };
  const review = data?.reviews.find(item => item.key === data.selectedKey);
  const provider = repository?.remote.provider;
  const kind = provider === "gitlab" ? "MR" : "PR";
  const branches = repository?.branches.filter(branch => branch.name === selection?.branch || branch.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const pointerHandlers = { onPointerDown: begin, onPointerMove: move, onPointerUp: stop, onPointerCancel: stop, onLostPointerCapture: stop };

  return createPortal(<section ref={panel} tabIndex={-1} role="dialog" aria-label="Ветки и ревью"
    data-bb-plugin="branch-reviews" data-bb-plugin-root="branch-reviews" className="br-window"
    style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <header className="br-toolbar" {...pointerHandlers}>
      <strong>Ветки и ревью</strong>
      <button type="button" onClick={forceRefresh} disabled={loading} aria-label="Обновить" title="Обновить">↻</button>
      <button type="button" onClick={close} aria-label="Закрыть" title="Закрыть">×</button>
    </header>
    <div className="br-scroll" aria-busy={loading}>
      {repository && <div className="br-controls">
        {repository.remotes.length > 1 ?
          <select aria-label="Репозиторий" value={selection?.remote ?? repository.remote.name} onChange={selectRemote}>
            {repository.remotes.map(remote => <option key={remote.name} value={remote.name}>{remote.name} · {remote.label}</option>)}
          </select> : <small>{repository.remote.label}</small>}
        <input aria-label="Поиск ветки" placeholder="Поиск ветки" value={query} onChange={updateQuery} />
        {branches.length ? <select aria-label="Ветка" value={selection?.branch ?? ""} onChange={selectBranch}>
          {branches.map(branch => <option key={branch.name} value={branch.name}>{branch.name} {branch.local && !branch.published ? "(локальная)" : !branch.local ? "(удалённая)" : ""}</option>)}
        </select> : <p className="br-muted">Нет веток.</p>}
      </div>}
      {error && <div className="br-error" role="alert">{error} {data && <small>Данные на {timestamp(data.updatedAt)}.</small>}
        <button type="button" onClick={forceRefresh}>Повторить</button>
      </div>}
      {!data && loading && <p className="br-muted" role="status">Загрузка…</p>}
      {data && <>
        <section className="br-section">
          {data.reviews.length > 1 && <select aria-label={kind} value={data.selectedKey ?? ""} onChange={selectReview}>
            {data.reviews.map(item => <option key={item.key} value={item.key}>{provider === "gitlab" ? "!" : "#"}{item.id} · {item.title} → {item.base}</option>)}
          </select>}
          {review ? <>
            <div className="br-review-top">
              <Link url={review.url}>{(provider === "gitlab" ? "!" : "#") + review.id + " ↗"}</Link>
              <State value={review.status} />{review.checks.map(check => <State key={check} value={check} />)}
            </div>
            <h2>{review.title}</h2><small>Обновлено {timestamp(review.updatedAt)}</small>
          </> : <p className="br-muted">Открытого {kind} нет.</p>}
          <p>Целевая ветка <code>{data.base || "—"}</code> · {data.behind === null ? "Отставание неизвестно" : data.behind ? "Отставание: " + data.behind + " комм." : "Ветка актуальна"}</p>
          {data.publishedSha && <small>CI для <code>{data.publishedSha.slice(0, 8)}</code></small>}
          {Boolean(data.unpublished) && <p>Локальных коммитов без публикации: {data.unpublished}</p>}
          {data.publishedSha && data.unpublished === null && data.local && <p>Не удалось сравнить локальный и опубликованный коммиты.</p>}
        </section>
        <Results data={data} />
      </>}
    </div>
    <div className="br-resize" data-resize="true" aria-hidden="true" {...pointerHandlers} />
  </section>, document.body);
};
