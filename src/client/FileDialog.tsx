import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import CloseIcon from "@mui/icons-material/Close";
import { Dialog, DialogContent, DialogTitle, IconButton, Stack, Typography } from "@mui/material";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFileContent } from "./api";

/** Eine Datei des Default-Branches schreibgeschützt anzeigen. */
export function FileDialog({
  slug,
  repoId,
  path,
  onClose,
}: {
  slug: string;
  repoId: number;
  path: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, error } = useFileContent(slug, repoId, path);

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle component="div">
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Typography component="h2" sx={{ flex: 1, fontFamily: "monospace", wordBreak: "break-all" }}>
            {path}
          </Typography>
          {data && (
            <Typography variant="body2" color="text.secondary">
              {data.commit.slice(0, 7)}
            </Typography>
          )}
          <IconButton aria-label={t("common.close")} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ height: "70vh" }}>
        {error && <Typography color="error">{error.message}</Typography>}
        {!data && !error && <Typography color="text.secondary">{t("common.loading")}</Typography>}
        {data && data.content === null && (
          <Typography color="text.secondary">
            {t(data.binary ? "projectDetail.files.binary" : "projectDetail.files.tooLarge")}
          </Typography>
        )}
        {data && data.content !== null && <CodeView path={path} content={data.content} />}
      </DialogContent>
    </Dialog>
  );
}

function CodeView({ path, content }: { path: string; content: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const language = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          // Fokussierbar bleiben, damit Suchen und Kopieren gehen.
          EditorView.contentAttributes.of({ "aria-label": path, "aria-readonly": "true" }),
          search(),
          keymap.of(searchKeymap),
          oneDark,
          language.of([]),
          EditorView.theme({ "&": { height: "100%", fontSize: "13px" }, ".cm-scroller": { overflow: "auto" } }),
        ],
      }),
    });
    let closed = false;
    const match = LanguageDescription.matchFilename(languages, path.slice(path.lastIndexOf("/") + 1));
    // Ohne passende Sprache bleibt es bei reinem Text.
    void match?.load().then((support) => {
      if (!closed) view.dispatch({ effects: language.reconfigure(support) });
    });
    return () => {
      closed = true;
      view.destroy();
    };
  }, [path, content]);

  return <div ref={host} style={{ height: "100%" }} />;
}
