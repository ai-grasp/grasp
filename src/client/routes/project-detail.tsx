import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  sendJson,
  useProject,
  useProjectKeys,
  useRepoSnapshot,
  useSyncRepo,
  useUpdateRepo,
  type Repository,
  type RepoTestResult,
} from "../api";
import { RepoFileSearch } from "../RepoFileSearch";
import { RepoWorkflow } from "../RepoWorkflow";
import { ProjectGroups } from "../ProjectGroups";
import { AgentsSection } from "../AgentsSection";

/** Formularzustand für die Repo-Anbindung. */
interface RepoForm {
  cloneUrl: string;
  token: string;
  defaultBranch: string;
}

const EMPTY_FORM: RepoForm = { cloneUrl: "", token: "", defaultBranch: "main" };

/** Zahl oder "—" für die Stats-Anzeige. */
const statValue = (n: number | null, locale?: string) => (n === null ? "—" : n.toLocaleString(locale));

/**
 * Eine Repo-Zeile mit Expand für Statistiken (Commits, PRs, Issues,
 * Branches). Die Repo-Einstellungen (PAT/Branch) werden erst nach
 * Klick auf das Zahnrad-Icon eingeblendet.
 */
function RepoItem({ repo, slug }: { repo: Repository; slug: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const [expanded, setExpanded] = useState(false);
  // Aus der DB (Repo-Sync) — keine Live-Abfrage beim Provider.
  const { data: snapshot, isPending, error } = useRepoSnapshot(slug, repo.id, expanded);
  const stats = snapshot?.stats;
  const sync = useSyncRepo(slug, repo.id);
  const updateRepo = useUpdateRepo(slug);
  const [showSettings, setShowSettings] = useState(false);
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [branchDraft, setBranchDraft] = useState(repo.defaultBranch);
  const [saved, setSaved] = useState(false);
  // PAT-Test vor dem Speichern: Ergebnis + getesteter Token-Wert.
  const [tokenTest, setTokenTest] = useState<RepoTestResult | null>(null);
  const [testedToken, setTestedToken] = useState<string | null>(null);

  /** PAT gegen die Provider-API testen (gleicher Endpoint wie beim Anlegen). */
  const testToken = useMutation({
    mutationFn: () =>
      sendJson<RepoTestResult>(
        `/api/projects/${encodeURIComponent(slug)}/repos/test`,
        "POST",
        { cloneUrl: repo.cloneUrl, token: tokenDraft.trim() || undefined },
      ),
    onSuccess: (result) => {
      setTokenTest(result);
      if (result.ok) setTestedToken(tokenDraft.trim());
    },
    onError: (err) =>
      setTokenTest({ ok: false, provider: "unknown", message: String(err) }),
  });

  const saveSettings = () => {
    updateRepo.mutate(
      {
        repoId: repo.id,
        token: tokenDraft.trim() || null,
        defaultBranch: branchDraft.trim() || repo.defaultBranch,
      },
      {
        onSuccess: () => {
          setTokenDraft("");
          setTestedToken(null);
          setTokenTest(null);
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
        },
      },
    );
  };

  /**
   * Speichern erlaubt: Branch-Änderung immer; PAT nur wenn er leer ist
   * (entfernen) oder genau der getestete Wert (Test ok AND Feld
   * unverändert seit dem Test).
   */
  const tokenUnchangedSinceTest =
    testedToken !== null && tokenDraft.trim() === testedToken;
  const canSave =
    branchDraft.trim() !== repo.defaultBranch ||
    tokenDraft.trim() === "" ||
    (tokenTest?.ok === true && tokenUnchangedSinceTest);

  return (
    <li className="list-item repo-card">
      <div className="repo-card-head">
        <button
          type="button"
          className="repo-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="repo-item-text">
            <strong>{repo.fullName}</strong>
            <span className="item-meta">
              {repo.provider !== "unknown" ? `${repo.provider} · ` : ""}
              {repo.protocol.toUpperCase()} · {repo.defaultBranch} · {repo.cloneUrl}
            </span>
          </span>
          <span className="repo-chevron" aria-hidden>
            {expanded ? "▾" : "▸"}
          </span>
        </button>
        {/* Refresh: Statistiken und Labels sofort abgleichen. */}
        <button
          type="button"
          className={sync.isPending ? "repo-cog syncing" : "repo-cog"}
          aria-label={t("projectDetail.syncAria")}
          title={t("projectDetail.syncAria")}
          disabled={sync.isPending}
          onClick={() => {
            setExpanded(true);
            sync.mutate();
          }}
        >
          <span aria-hidden>↻</span>
        </button>
        {/* Workflow: Issues an Agenten weiterleiten. */}
        <button
          type="button"
          className="repo-cog"
          aria-label={t("workflow.title")}
          title={t("workflow.title")}
          aria-expanded={showWorkflow}
          onClick={() => setShowWorkflow((v) => !v)}
        >
          <span aria-hidden>⇢</span>
        </button>
        {/* Zahnrad: Repo-Einstellungen ein-/ausblenden. */}
        <button
          type="button"
          className="repo-cog"
          aria-label={t(showSettings ? "projectDetail.closeSettingsAria" : "projectDetail.editRepoAria")}
          aria-expanded={showSettings}
          onClick={() => setShowSettings((v) => !v)}
        >
          ⚙
        </button>
      </div>
      {expanded && (
        <div className="repo-stats">
          {isPending && <p className="muted">{t("projectDetail.loadingStats")}</p>}
          {error && <p className="error">{String(error)}</p>}
          {snapshot === null && <p className="muted">{t("projectDetail.notSynced")}</p>}
          {snapshot && !stats && <p className="muted">{t("projectDetail.noStats")}</p>}
          {stats && (
            <dl className="stats-grid">
              <div>
                <dt>{t("projectDetail.stats.commits")}</dt>
                <dd>{statValue(stats.commits, locale)}</dd>
              </div>
              <div>
                <dt>{t("projectDetail.stats.pullRequests")}</dt>
                <dd>{statValue(stats.pullRequests, locale)}</dd>
              </div>
              <div>
                <dt>{t("projectDetail.stats.issues")}</dt>
                <dd>{statValue(stats.issues, locale)}</dd>
              </div>
              <div>
                <dt>{t("projectDetail.stats.branches")}</dt>
                <dd>{statValue(stats.branches, locale)}</dd>
              </div>
            </dl>
          )}
          {stats && (
            <p className="muted stats-note">
              {t("projectDetail.stats.asOf", {
                time: new Date(stats.fetchedAt).toLocaleString(locale),
              })}
            </p>
          )}
          {sync.error && <p className="error">{sync.error.message}</p>}
          {snapshot?.labels && (
            <div className="repo-labels">
              {snapshot.labels.length === 0 && (
                <span className="muted">{t("projectDetail.noLabels")}</span>
              )}
              {snapshot.labels.map((label) => (
                <span key={label.name} className="repo-label" title={label.description ?? undefined}>
                  <span className="repo-label-dot" style={{ background: label.color ?? "var(--muted)" }} />
                  {label.name}
                </span>
              ))}
            </div>
          )}
          <RepoFileSearch slug={slug} repoId={repo.id} />
          {repo.tokenUser && (
            <p className="stats-note">
              {t("projectDetail.patUser", { user: repo.tokenUser })}
            </p>
          )}
        </div>
      )}
      {showWorkflow && <RepoWorkflow repo={repo} slug={slug} />}
      {/* Einstellungen nur nach Zahnrad-Klick. */}
      {showSettings && (
        <div className="repo-settings">
          <h3>{t("projectDetail.editRepo")}</h3>
          <label>
            {t("projectDetail.pat")}
            <input
              type="password"
              value={tokenDraft}
              placeholder={t(
                repo.protocol === "https"
                  ? "projectDetail.patPlaceholderHttps"
                  : "projectDetail.patPlaceholderSsh",
              )}
              onChange={(e) => {
                setTokenDraft(e.target.value);
                setTokenTest(null);
                setTestedToken(null);
              }}
            />
          </label>
          <label>
            {t("projectDetail.defaultBranch")}
            <input
              type="text"
              value={branchDraft}
              onChange={(e) => setBranchDraft(e.target.value)}
            />
          </label>

          {tokenTest && (
            <p className={tokenTest.ok ? "test-ok" : "error"}>
              {tokenTest.ok ? "✓ " : "✗ "}
              {tokenTest.provider !== "unknown" ? `[${tokenTest.provider}] ` : ""}
              {tokenTest.message}
            </p>
          )}

          <div className="key-actions">
            {/* Test-Button: nur wenn ein Token eingegeben wurde. */}
            {tokenDraft.trim() !== "" && (
              <button
                type="button"
                disabled={testToken.isPending}
                onClick={() => testToken.mutate()}
              >
                {testToken.isPending ? t("projectDetail.testingPat") : t("projectDetail.testPat")}
              </button>
            )}
            <button
              type="button"
              disabled={!canSave || updateRepo.isPending}
              onClick={saveSettings}
            >
              {updateRepo.isPending
                ? t("common.saving")
                : saved
                  ? t("common.saved")
                  : t("common.save")}
            </button>
          </div>
          {updateRepo.isError && (
            <p className="error">{String(updateRepo.error)}</p>
          )}
        </div>
      )}
    </li>
  );
}

export function ProjectDetailPage() {
  const { t } = useTranslation();
  const { slug } = useParams({ strict: false }) as { slug: string };
  const { data, isPending, error } = useProject(slug);
  const {
    data: keys,
    isPending: keysPending,
    error: keysError,
  } = useProjectKeys(slug);

  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);

  // Repo-Anbindung: Formular + Test-Ergebnis vor dem Speichern.
  const [repoForm, setRepoForm] = useState<RepoForm>(EMPTY_FORM);
  const [showRepoForm, setShowRepoForm] = useState(false);
  const [testResult, setTestResult] = useState<RepoTestResult | null>(null);

  /** HTTPS-URL? ( PAT nur dann relevant — SSH nutzt den Deploy Key.) */
  const isHttpsUrl = /^https?:\/\//i.test(repoForm.cloneUrl.trim());
  /** Test-Button aktiv: URL gefüllt. */
  const canTest = repoForm.cloneUrl.trim().length > 0;

  const rotateKeys = useMutation({
    mutationFn: () =>
      sendJson<{ publicKey: string }>(
        `/api/projects/${encodeURIComponent(slug)}/keys/rotate`,
        "POST",
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects", slug, "keys"] });
      setConfirmRotate(false);
    },
  });

  const copyPublicKey = async () => {
    if (!keys) return;
    await navigator.clipboard.writeText(keys.publicKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  /** Repo-URL → fullName-Ableitung (owner/repo aus dem Pfad). */
  const fullNameFromUrl = (url: string): string => {
    // scp-artig: git@host:owner/repo.git
    const scp = url.match(/^[^/:@]+@[^/:]+:([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
    if (scp) return `${scp[1]}/${scp[2]}`;
    // https://host/.../owner/repo.git — letzter/zweiter-to-laster Pfadteil
    const https = url.match(/^[a-z+]+:\/\/[^/]+\/(.+?)(?:\.git)?\/?$/i);
    if (https) {
      const parts = https[1]!.split("/").filter(Boolean);
      if (parts.length >= 2) return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
    }
    return url.trim();
  };

  /** Verbindung testen (vor dem Speichern). */
  const testRepo = useMutation({
    mutationFn: () =>
      sendJson<RepoTestResult>(
        `/api/projects/${encodeURIComponent(slug)}/repos/test`,
        "POST",
        {
          cloneUrl: repoForm.cloneUrl.trim(),
          token: repoForm.token.trim() || undefined,
        },
      ),
    onSuccess: (result) => setTestResult(result),
    onError: (err) => setTestResult({ ok: false, provider: "unknown", message: String(err) }),
  });

  /** Repo speichern — nur wenn der Test ok war. */
  const connectRepo = useMutation({
    mutationFn: () =>
      sendJson(
        `/api/projects/${encodeURIComponent(slug)}/repos`,
        "POST",
        {
          fullName: fullNameFromUrl(repoForm.cloneUrl),
          cloneUrl: repoForm.cloneUrl.trim(),
          token: repoForm.token.trim() || undefined,
          defaultBranch: repoForm.defaultBranch.trim() || "main",
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects", slug] });
      setRepoForm(EMPTY_FORM);
      setTestResult(null);
      setShowRepoForm(false);
    },
  });

  return (
    <div>
      <Link to="/projects" className="back">
        ← {t("common.allProjects")}
      </Link>

      {isPending && <p>{t("common.loading")}</p>}
      {error && <p className="error">{String(error)}</p>}

      {data && (
        <>
          <section className="card">
            <h1>{data.name}</h1>
            <p className="muted">
              <code>{data.slug}</code>
            </p>
            {data.description && <p>{data.description}</p>}
          </section>

          <section className="card">
            <h2>{t("projectDetail.settings")}</h2>
            <p className="muted settings-hint">{t("projectDetail.settingsHint")}</p>

            {keysPending && <p>{t("common.loading")}</p>}
            {keysError && <p className="error">{String(keysError)}</p>}
            {rotateKeys.isError && <p className="error">{String(rotateKeys.error)}</p>}

            {keys && (
              <>
                <pre className="key-box">{keys.publicKey}</pre>
                <div className="key-actions">
                  <button type="button" onClick={copyPublicKey}>
                    {copied ? t("projectDetail.keyCopied") : t("projectDetail.copyKey")}
                  </button>
                  {confirmRotate ? (
                    <>
                      <button
                        type="button"
                        className="danger"
                        disabled={rotateKeys.isPending}
                        onClick={() => rotateKeys.mutate()}
                      >
                        {rotateKeys.isPending ? t("projectDetail.rotating") : t("projectDetail.rotateConfirm")}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={rotateKeys.isPending}
                        onClick={() => setConfirmRotate(false)}
                      >
                        {t("common.cancel")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      disabled={rotateKeys.isPending}
                      onClick={() => setConfirmRotate(true)}
                    >
                      {t("projectDetail.rotateKeys")}
                    </button>
                  )}
                </div>
                {confirmRotate && (
                  <p className="muted">{t("projectDetail.rotateWarning")}</p>
                )}
              </>
            )}
          </section>

          <section className="card">
            <h2>{t("projectDetail.repositories")}</h2>
            <p className="muted settings-hint">{t("projectDetail.repositoriesHint")}</p>

            {data.repositories.length === 0 && !showRepoForm ? (
              <p className="muted">{t("projectDetail.noRepos")}</p>
            ) : (
              <ul className="list">
                {data.repositories.map((repo) => (
                  <RepoItem key={repo.id} repo={repo} slug={slug} />
                ))}
              </ul>
            )}

            {showRepoForm ? (
              <div className="repo-form">
                <label>
                  {t("projectDetail.cloneUrl")}
                  <input
                    type="text"
                    value={repoForm.cloneUrl}
                    placeholder={t("projectDetail.cloneUrlPlaceholder")}
                    onChange={(e) => {
                      setRepoForm((f) => ({ ...f, cloneUrl: e.target.value }));
                      setTestResult(null);
                    }}
                  />
                </label>
                {/* PAT nur für HTTPS-Repos — SSH nutzt den Deploy Key. */}
                {isHttpsUrl && (
                  <label>
                    {t("projectDetail.pat")}
                    <input
                      type="password"
                      value={repoForm.token}
                      placeholder={t("projectDetail.patPlaceholder")}
                      onChange={(e) => {
                        setRepoForm((f) => ({ ...f, token: e.target.value }));
                        setTestResult(null);
                      }}
                    />
                  </label>
                )}
                <label>
                  {t("projectDetail.defaultBranch")}
                  <input
                    type="text"
                    value={repoForm.defaultBranch}
                    onChange={(e) => setRepoForm((f) => ({ ...f, defaultBranch: e.target.value }))}
                  />
                </label>

                {testResult && (
                  <p className={testResult.ok ? "test-ok" : "error"}>
                    {testResult.ok ? "✓ " : "✗ "}
                    {testResult.provider !== "unknown" ? `[${testResult.provider}] ` : ""}
                    {testResult.message}
                  </p>
                )}

                <div className="key-actions">
                  <button
                    type="button"
                    disabled={!canTest || testRepo.isPending}
                    onClick={() => testRepo.mutate()}
                  >
                    {testRepo.isPending ? t("projectDetail.testing") : t("projectDetail.testAccess")}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={testResult?.ok !== true || connectRepo.isPending}
                    onClick={() => connectRepo.mutate()}
                  >
                    {connectRepo.isPending ? t("projectDetail.connecting") : t("projectDetail.connect")}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setShowRepoForm(false);
                      setRepoForm(EMPTY_FORM);
                      setTestResult(null);
                    }}
                  >
                    {t("common.cancel")}
                  </button>
                </div>
                {connectRepo.isError && (
                  <p className="error">{String(connectRepo.error)}</p>
                )}
              </div>
            ) : (
              <button type="button" onClick={() => setShowRepoForm(true)}>
                {t("projectDetail.connectRepo")}
              </button>
            )}
          </section>

          <section className="card">
            <h2>{t("groups.title")}</h2>
            <p className="muted settings-hint">{t("groups.hint")}</p>
            <ProjectGroups key={data.id} slug={slug} />
          </section>

          <section className="card">
            <h2>{t("agents.title")}</h2>
            <p className="muted settings-hint">{t("agents.projectHint")}</p>
            <AgentsSection key={data.id} project={data} />
          </section>
        </>
      )}
    </div>
  );
}