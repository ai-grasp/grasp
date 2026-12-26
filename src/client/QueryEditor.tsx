import { autocompletion, completionKeymap, type CompletionContext as Context } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { forceLinting, linter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { useTheme } from "@mui/material";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { complete, type CompletionContext } from "../server/workflow-complete";
import { matchGroups, parseQuery, QueryError, usedCustomGroups, usedGroups } from "../server/workflow-query";

/** Eingabefeld für eine Regelabfrage mit Vorschlägen und Fehlermarkierung. */
export function QueryEditor({
  value,
  onChange,
  context,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  context: CompletionContext;
  label: string;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  // Der Editor lebt länger als ein Render; er liest immer die aktuellen Werte.
  const latest = useRef({ onChange, context, t });
  latest.current = { onChange, context, t };

  useEffect(() => {
    const suggest = ({ state, pos, explicit }: Context) => {
      const source = state.doc.toString();
      // Nicht schon beim Löschen ins leere Feld oder mitten im Wort aufklappen.
      if (!explicit && (pos === 0 || /[^\s"(),=~!]/.test(source.charAt(pos)))) return null;
      const { from, suggestions } = complete(source, pos, latest.current.context);
      return {
        from,
        options: suggestions.map(({ text, type }, index) => ({
          label: text,
          // Reihenfolge der Vorschläge behalten statt alphabetisch.
          sortText: String(index).padStart(4, "0"),
          type: type === "group" ? "function" : type === "value" ? "constant" : "keyword",
          // Nach Klammern und Komma kein Leerzeichen erzwingen.
          apply: text === "(" ? text : `${text} `,
        })),
      };
    };
    const lint = linter((editor) => {
      const source = editor.state.doc.toString();
      const { t, context } = latest.current;
      try {
        const expr = parseQuery(source);
        const whole = (message: string) => [{ from: 0, to: source.length, severity: "error" as const, message }];
        if (usedGroups(expr).length && !context.groups) return whole(t("workflow.error.noGroups"));
        const known = context.customGroups.map((name) => ({ name }));
        const missing = usedCustomGroups(expr).find((name) => !matchGroups(known, name).length);
        return missing === undefined ? [] : whole(t("workflow.error.noMatchingGroup", { detail: missing }));
      } catch (error) {
        if (!(error instanceof QueryError)) throw error;
        // Am Ende der Eingabe ein Zeichen zurück, sonst ist nichts zu sehen.
        const from = Math.min(error.from, Math.max(0, source.length - 1));
        return [
          {
            from,
            to: Math.max(from, error.to),
            severity: "error",
            message: t(`workflow.error.${error.code}`, { detail: error.detail }),
          },
        ];
      }
    });
    view.current = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
          autocompletion({ override: [suggest] }),
          lint,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label }),
          placeholder("label = bug AND author NOT IN bots()"),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latest.current.onChange(update.state.doc.toString());
          }),
          EditorView.theme(
            {
              "&": { border: `1px solid ${theme.palette.divider}`, borderRadius: "6px", fontSize: "14px" },
              "&.cm-focused": { outline: `2px solid ${theme.palette.primary.main}` },
              ".cm-content": { fontFamily: "monospace", caretColor: theme.palette.text.primary, padding: "8px 4px" },
              ".cm-cursor": { borderLeftColor: theme.palette.text.primary },
              ".cm-tooltip": { backgroundColor: theme.palette.background.paper },
            },
            { dark: theme.palette.mode === "dark" },
          ),
        ],
      }),
    });
    return () => view.current?.destroy();
  }, []);

  // Änderungen von außen (Beispiel angeklickt, Regel verschoben) übernehmen.
  useEffect(() => {
    const editor = view.current!;
    const current = editor.state.doc.toString();
    if (current !== value) {
      editor.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);
  useEffect(() => forceLinting(view.current!), [context.groups, context.customGroups.join("\n"), t]);

  return <div ref={host} />;
}
