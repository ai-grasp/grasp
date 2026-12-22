import { useTranslation } from "react-i18next";

export function AboutPage() {
  const { t } = useTranslation();
  return (
    <div>
      <h1>{t("about.title")}</h1>
      <div className="card">
        <h2>{t("about.stack")}</h2>
        <ul className="about-list">
          <li>
            <strong>{t("about.runtime")}:</strong> {t("about.runtimeValue")}
          </li>
          <li>
            <strong>{t("about.backend")}:</strong> Elysia
          </li>
          <li>
            <strong>{t("about.frontend")}:</strong> React 19 + TanStack Router + TanStack Query
          </li>
        </ul>
        <p>
          {t("about.devMode", { code: "bun run dev" })}
          <br />
          {t("about.prodMode", { code: "bun run build → ./dist/grasp" })}
        </p>
      </div>
    </div>
  );
}