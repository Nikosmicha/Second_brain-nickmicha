import { useEffect, useState } from "react";
import type { SearchHit } from "@sb/core";
import type { AppContext } from "../App";
import { useT } from "../i18n";

export function SearchView({ ctx }: { ctx: AppContext }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: SearchHit[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.trim() === "") return;
    const timer = setTimeout(() => {
      ctx.vault.index.search(query, 30).then(
        (hits) => {
          setResult({ query, hits });
          setError(null);
        },
        (e: unknown) => setError(String(e)),
      );
    }, 150);
    return () => clearTimeout(timer);
  }, [query, ctx.vault, ctx.revision]);

  // Only show results that belong to what is typed now.
  const hits = query.trim() !== "" && result?.query === query ? result.hits : null;

  return (
    <div className="page">
      <div>
        <input
          autoFocus
          className="search-input"
          placeholder={t("search.placeholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className="hint" style={{ color: "var(--muted)", fontSize: 13, margin: "6px 2px 0" }}>{t("search.hint")}</p>
      </div>
      {error && <div className="error">{error}</div>}
      {hits && hits.length === 0 && <div className="placeholder">{t("search.none")}</div>}
      {hits && hits.length > 0 && (
        <ul className="results">
          {hits.map((h) => (
            <li key={h.path} className="result" onClick={() => ctx.openNote(h.path)}>
              <div className="title">{h.title}</div>
              <div className="where">{h.path}</div>
              <p>
                {h.snippet.map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
