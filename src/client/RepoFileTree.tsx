import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory, type FileTree } from "./api";
import { FileDialog } from "./FileDialog";

/** Dateibaum des Default-Branches; Ordner werden beim Aufklappen geladen. */
export function RepoFileTree({ slug, repoId }: { slug: string; repoId: number }) {
  const { t, i18n } = useTranslation();
  const { data, error } = useDirectory(slug, repoId, "");
  const index = data?.index;
  const [file, setFile] = useState<string | null>(null);

  return (
    <div className="repo-tree">
      {error && <p className="error">{error.message}</p>}
      {index?.error && <p className="error">{index.error}</p>}
      {data && (
        <p className="muted stats-note">
          {index?.commit
            ? t("projectDetail.files.indexed", {
                count: index.fileCount,
                branch: index.branch,
                commit: index.commit.slice(0, 7),
                time: new Date(index.indexedAt!).toLocaleString(i18n.resolvedLanguage),
              })
            : t("projectDetail.files.notIndexed")}
        </p>
      )}
      {data && data.entries.length > 0 && (
        <div className="repo-tree-scroll">
          <Entries slug={slug} repoId={repoId} entries={data.entries} onOpen={setFile} />
        </div>
      )}
      {file && <FileDialog slug={slug} repoId={repoId} path={file} onClose={() => setFile(null)} />}
    </div>
  );
}

interface NodeProps {
  slug: string;
  repoId: number;
  /** Datei anzeigen. */
  onOpen: (path: string) => void;
}

function Entries({ entries, ...props }: NodeProps & { entries: FileTree["entries"] }) {
  return (
    <ul>
      {entries.map((entry) =>
        entry.directory ? (
          <Folder key={`d:${entry.path}`} {...props} entry={entry} />
        ) : (
          <li key={entry.path}>
            <button type="button" className="repo-tree-row" onClick={() => props.onOpen(entry.path)}>
              {/* Platzhalter, damit Dateien unter den Ordnernamen stehen. */}
              <span className="repo-tree-gap" />
              <InsertDriveFileOutlinedIcon fontSize="inherit" />
              {entry.name}
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

function Folder({ entry, ...props }: NodeProps & { entry: FileTree["entries"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" className="repo-tree-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? <ExpandMoreIcon fontSize="inherit" /> : <ChevronRightIcon fontSize="inherit" />}
        <FolderOutlinedIcon fontSize="inherit" />
        {entry.name}
      </button>
      {open && <FolderContent {...props} dir={entry.path} />}
    </li>
  );
}

function FolderContent({ dir, ...props }: NodeProps & { dir: string }) {
  const { t } = useTranslation();
  const { data, error } = useDirectory(props.slug, props.repoId, dir);
  if (error) return <p className="error">{error.message}</p>;
  if (!data) return <p className="muted stats-note">{t("common.loading")}</p>;
  return <Entries {...props} entries={data.entries} />;
}
