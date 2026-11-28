import { marked } from 'marked';
import { useMemo, type MouseEvent } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { card, input, link } from '../../components/ui';
import { OFFICIAL_LINKS, RULE_TOPICS, ruleText, ruleTopic, searchRules } from '../../tcg/rules';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const GROUPS = ['Basics', 'Cards', 'Building', 'Reference'] as const;

/** Markdown → HTML, with in-app links prefixed by the site's base path so they also open in a new tab */
function render(md: string): string {
  const html = marked.parse(md, { async: false });
  return html.replace(/href="\/(?!\/)/g, `href="${BASE}/`).replace(/<a href="http/g, '<a target="_blank" rel="noreferrer" href="http');
}

export function RulesPage() {
  const { topic = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const q = params.get('q') ?? '';
  const current = ruleTopic(topic);
  const text = current && ruleText(current.id);
  const html = useMemo(() => (text ? render(text) : ''), [text]);
  const hits = useMemo(() => searchRules(q), [q]);

  if (!topic) return <Navigate to="start-here" replace />;
  if (!current) return <Navigate to="/tcg/rules/start-here" replace />;

  // in-app links inside the rendered Markdown go through the router instead of reloading the page
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href || a.target || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    if (href.startsWith(`${BASE}/`)) {
      e.preventDefault();
      navigate(href.slice(BASE.length));
      window.scrollTo({ top: 0 });
    }
  };

  return (
    <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
      <aside className="space-y-3">
        <input
          value={q}
          onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
          placeholder="Search the rules…"
          className={`${input} w-full`}
          aria-label="Search the rules"
        />
        {q ? (
          <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
            {hits.length ? (
              hits.map((h) => (
                <Link key={h.topic.id} to={`/tcg/rules/${h.topic.id}?q=${encodeURIComponent(q)}`} className="block p-2 hover:bg-slate-50 dark:hover:bg-slate-800">
                  <div className="text-sm font-medium">{h.topic.title}</div>
                  <div className="text-xs text-slate-500">{h.snippet}</div>
                </Link>
              ))
            ) : (
              <p className="p-2 text-sm text-slate-500">Nothing matches “{q}”.</p>
            )}
          </div>
        ) : (
          <>
            {/* phones: a picker, so the topic list doesn't push the text off the screen */}
            <select
              value={current.id}
              onChange={(e) => navigate(`/tcg/rules/${e.target.value}`)}
              className={`${input} w-full md:hidden`}
              aria-label="Rules topic"
            >
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {RULE_TOPICS.filter((t) => t.group === g).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <nav className="hidden space-y-3 md:block">
              {GROUPS.map((g) => (
                <div key={g}>
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</div>
                  {RULE_TOPICS.filter((t) => t.group === g).map((t) => (
                    <Link
                      key={t.id}
                      to={`/tcg/rules/${t.id}`}
                      title={t.blurb}
                      className={`block rounded px-2 py-1 text-sm ${
                        t.id === current.id ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {t.title}
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
          </>
        )}
      </aside>

      <article className={`${card} min-w-0 p-4 md:p-6`}>
        <div className="rules-md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
        <Pager id={current.id} />
        <footer className="mt-6 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-800">
          <p className="mb-1">A plain-language summary. The official documents win any disagreement:</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {OFFICIAL_LINKS.map((l) => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noreferrer" className={link}>
                  {l.label} ↗
                </a>
              </li>
            ))}
          </ul>
        </footer>
      </article>
    </div>
  );
}

function Pager({ id }: { id: string }) {
  const i = RULE_TOPICS.findIndex((t) => t.id === id);
  const prev = RULE_TOPICS[i - 1];
  const next = RULE_TOPICS[i + 1];
  return (
    <div className="mt-6 flex justify-between gap-2 text-sm">
      {prev ? (
        <Link to={`/tcg/rules/${prev.id}`} className={link}>
          ← {prev.title}
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link to={`/tcg/rules/${next.id}`} className={link}>
          {next.title} →
        </Link>
      )}
    </div>
  );
}
