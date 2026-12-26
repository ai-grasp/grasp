/** Vorschläge zur Cursorposition für den Abfrage-Editor. */
import { FIELDS, GROUPS, quoteValue, tokenize, type Field, type Token } from "./workflow-query";

export interface Suggestion {
  text: string;
  type: "field" | "operator" | "value" | "group" | "keyword";
}

export interface CompletionContext {
  labels: string[];
  authors: string[];
  assignees: string[];
  milestones: string[];
  /** Gruppen gibt es nur, wenn der Provider sie kennt. */
  groups: boolean;
  /** Namen der eigenen Gruppen des Projekts. */
  customGroups: string[];
}

/** Was an der Stelle nach den bisherigen Tokens stehen darf. */
type State = "term" | "operator" | "is" | "empty" | "in" | "value" | "set" | "item" | "itemEnd" | "groupName" | "groupClose" | "join";

function stateAfter(tokens: Token[]) {
  let state: State = "term";
  let field: Field | undefined;
  let inList = false;
  let previous = "";
  for (const token of tokens) {
    const word = token.kind === "string" ? "" : token.text.toLowerCase();
    switch (state as State) {
      case "term":
        if (word !== "not" && word !== "(") {
          field = FIELDS.find((f) => f === word);
          state = "operator";
        }
        break;
      case "operator":
        state = word === "not" ? "in" : word === "in" ? "set" : word === "is" ? "is" : "value";
        break;
      case "is":
        state = word === "not" ? "empty" : "join";
        break;
      case "empty":
        state = "join";
        break;
      case "in":
        state = "set";
        break;
      case "set":
        if (word === "(") {
          inList = true;
          state = "item";
        } else state = "join";
        break;
      case "value":
        state = "join";
        break;
      case "item":
        state = "itemEnd";
        break;
      case "itemEnd":
        if (word === "(") state = previous === "group" ? "groupName" : "groupClose";
        else if (word === ",") state = "item";
        else if (word === ")") {
          inList = false;
          state = "join";
        }
        break;
      case "groupName":
        state = "groupClose";
        break;
      case "groupClose":
        state = inList ? "itemEnd" : "join";
        break;
      case "join":
        // `IN bots(` ohne Liste: die Klammer gehört zur Gruppe.
        if (word === "(") state = previous === "group" ? "groupName" : "groupClose";
        else if (word === "and" || word === "or") state = "term";
        break;
    }
    previous = word;
  }
  return { state: state as State, field };
}

export function complete(source: string, cursor: number, context: CompletionContext) {
  const before = source.slice(0, cursor);
  const tokens = tokenize(before);
  const last = tokens.at(-1);
  // Angefangenes Wort am Cursor wird ersetzt, nicht mitgezählt.
  const partial = last && last.to === cursor && (last.kind === "word" || last.open) ? last : undefined;
  if (partial) tokens.pop();
  const from = partial?.from ?? cursor;
  const quoted = partial?.kind === "string";
  const { state, field } = stateAfter(tokens);

  const make = (type: Suggestion["type"], texts: readonly string[]) =>
    texts.map((text): Suggestion => ({ text, type }));
  const values = () => {
    // Freitext (title, body) hat keine Vorschläge.
    const known = {
      label: context.labels,
      author: context.authors,
      assignee: context.assignees,
      milestone: context.milestones,
      title: [],
      body: [],
    }[field!] ?? [];
    return make("value", [...new Set(known)].map((v) => (quoted ? `"${v.replace(/["\\]/g, "\\$&")}"` : quoteValue(v))));
  };
  const quote = (name: string) => `"${name.replace(/["\\]/g, "\\$&")}"`;
  const groups = () =>
    field === "author" && !quoted
      ? make("group", [
          ...(context.groups ? GROUPS.map((g) => `${g}()`) : []),
          ...context.customGroups.map((name) => `group(${quote(name)})`),
          ...(context.customGroups.length ? ["group(*)"] : []),
        ])
      : [];

  const suggestions: Suggestion[] = {
    term: () => [...make("field", FIELDS), ...make("keyword", ["NOT"])],
    operator: () =>
      make("operator", [
        "=", "!=", "~", "!~", "IN", "NOT IN",
        // Autor und Titel sind nie leer.
        ...(field === "author" || field === "title" ? [] : ["IS EMPTY", "IS NOT EMPTY"]),
      ]),
    is: () => make("operator", ["EMPTY", "NOT EMPTY"]),
    empty: () => make("operator", ["EMPTY"]),
    in: () => make("operator", ["IN"]),
    value: values,
    set: () => [...groups(), ...make("keyword", ["("])],
    item: () => [...groups(), ...values()],
    itemEnd: () => make("keyword", [",", ")"]),
    groupName: () => make("value", [...context.customGroups.map(quote), ...(quoted ? [] : ["*"])]),
    groupClose: () => make("keyword", [")"]),
    join: () => make("keyword", ["AND", "OR"]),
  }[state]();
  return { from, suggestions };
}
