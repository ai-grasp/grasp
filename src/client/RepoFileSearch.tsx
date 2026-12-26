import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFileSearch } from "./api";

/** Suche über die indexierten Pfade des Default-Branches. */
export function RepoFileSearch({ slug, repoId }: { slug: string; repoId: number }) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const { data, error } = useFileSearch(slug, repoId, useDeferredValue(query).trim());
  const index = data?.index;

  return (
    <div className="repo-search">
      <input
        type="search"
        value={query}
        placeholder={t("projectDetail.search.placeholder")}
        aria-label={t("projectDetail.search.placeholder")}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p className="error">{error.message}</p>}
      {index?.error && <p className="error">{index.error}</p>}
      {data && (
        <p className="muted stats-note">
          {index?.commit
            ? t("projectDetail.search.indexed", {
                count: index.fileCount,
                branch: index.branch,
                commit: index.commit.slice(0, 7),
                time: new Date(index.indexedAt!).toLocaleString(i18n.resolvedLanguage),
              })
            : t("projectDetail.search.notIndexed")}
        </p>
      )}
      {query.trim() !== "" && data && (
        <>
          <p className="muted stats-note">
            {t("projectDetail.search.results", { shown: data.matches.length, total: data.total })}
          </p>
          <ul className="repo-search-results">
            {data.matches.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
