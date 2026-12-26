/**
 * Abfragesprache der Workflow-Regeln, z.B.
 * `label = bug AND author NOT IN bots()`. Ohne Abhängigkeiten: Server und
 * Editor nutzen dieselbe Grammatik.
 *
 *   or   := and (OR and)*
 *   and  := not (AND not)*
 *   not  := NOT not | "(" or ")" | Feld Operator Wert(e) | Feld IS [NOT] EMPTY
 */

export const FIELDS = ["label", "author", "title", "body", "assignee", "milestone"] as const;
export type Field = (typeof FIELDS)[number];

export const GROUPS = ["maintainers", "contributors", "firstTimers", "external", "bots", "codeowners"] as const;
export type Group = (typeof GROUPS)[number];

/** Was die Abfrage von einem Issue wissen muss. */
export interface QueryIssue {
  title: string;
  author: string;
  labels: string[];
  body: string;
  assignees: string[];
  milestone: string | null;
  /** GitHubs author_association; fehlt bei anderen Providern. */
  association?: string | null;
  bot?: boolean | null;
  codeowner?: boolean | null;
}

/** Selbst gepflegte Gruppe eines Projekts. */
export interface CustomGroup {
  name: string;
  members: string[];
}

export type Value = { text: string } | { group: Group } | { custom: string };

export type Expr =
  | { type: "and"; items: Expr[] }
  | { type: "or"; items: Expr[] }
  | { type: "not"; item: Expr }
  | { type: "empty"; field: Field; negated: boolean }
  | { type: "compare"; field: Field; contains: boolean; negated: boolean; values: Value[] };

export type QueryErrorCode =
  | "unterminated"
  | "expectedField"
  | "unknownField"
  | "expectedOperator"
  | "expectedValue"
  | "expectedSymbol"
  | "unknownGroup"
  | "groupOnlyAuthor"
  | "groupNeedsIn"
  | "trailing"
  | "tooDeep";

export class QueryError extends Error {
  constructor(
    readonly code: QueryErrorCode,
    readonly from: number,
    readonly to: number,
    readonly detail = "",
  ) {
    super(`${code} at ${from}${detail ? `: ${detail}` : ""}`);
  }
}

export interface Token {
  kind: "word" | "string" | "symbol";
  text: string;
  from: number;
  to: number;
  /** Zeichenkette ohne schließendes Anführungszeichen. */
  open?: boolean;
}

const TOKEN = /\s+|"(?:\\.|[^"\\])*("?)|!=|!~|[=~(),]|[^\s"=!~(),]+|!/g;

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  for (const match of source.matchAll(TOKEN)) {
    const [raw] = match;
    const from = match.index;
    const to = from + raw.length;
    if (/^\s/.test(raw)) continue;
    if (raw.startsWith('"')) {
      const open = match[1] !== '"';
      const text = raw.slice(1, open ? undefined : -1).replace(/\\(.)/g, "$1");
      tokens.push({ kind: "string", text, from, to, open });
    } else {
      tokens.push({ kind: /^(!=|!~|!|[=~(),])$/.test(raw) ? "symbol" : "word", text: raw, from, to });
    }
  }
  return tokens;
}

const KEYWORDS = ["and", "or", "not", "in"];
const MAX_DEPTH = 30;

/** Wert so schreiben, dass er wieder als derselbe Wert gelesen wird. */
export function quoteValue(value: string): string {
  return /^[^\s"=!~(),]+$/.test(value) && !KEYWORDS.includes(value.toLowerCase())
    ? value
    : `"${value.replace(/["\\]/g, "\\$&")}"`;
}

/** null: leere Abfrage, passt auf jedes Issue. */
export function parseQuery(source: string): Expr | null {
  const tokens = tokenize(source);
  if (tokens.length === 0) return null;
  let pos = 0;
  let depth = 0;

  const fail = (code: QueryErrorCode, token = tokens[pos], detail = ""): never => {
    throw new QueryError(code, token?.from ?? source.length, token?.to ?? source.length, detail);
  };
  const isKeyword = (word: string) => {
    const token = tokens[pos];
    return token?.kind === "word" && token.text.toLowerCase() === word;
  };
  const eatKeyword = (word: string) => isKeyword(word) && ++pos > 0;
  const eatSymbol = (symbol: string) =>
    tokens[pos]?.kind === "symbol" && tokens[pos]!.text === symbol && ++pos > 0;
  const expectSymbol = (symbol: string) => {
    if (!eatSymbol(symbol)) fail("expectedSymbol", tokens[pos], symbol);
  };

  const value = (field: Field, inList: boolean): Value => {
    const token = tokens[pos];
    if (!token || token.kind === "symbol") return fail("expectedValue");
    if (token.open) return fail("unterminated");
    if (token.kind === "word" && KEYWORDS.includes(token.text.toLowerCase())) return fail("expectedValue");
    pos++;
    if (token.kind !== "word" || !eatSymbol("(")) return { text: token.text };
    const custom = token.text.toLowerCase() === "group";
    const group = GROUPS.find((g) => g.toLowerCase() === token.text.toLowerCase());
    if (!group && !custom) return fail("unknownGroup", token, token.text);
    if (field !== "author") return fail("groupOnlyAuthor", token);
    if (!inList) return fail("groupNeedsIn", token);
    if (group) {
      expectSymbol(")");
      return { group };
    }
    const name = tokens[pos];
    if (!name || name.kind === "symbol") return fail("expectedValue");
    if (name.open) return fail("unterminated");
    pos++;
    expectSymbol(")");
    return { custom: name.text };
  };

  const comparison = (): Expr => {
    const token = tokens[pos];
    if (!token || token.kind !== "word") return fail("expectedField");
    const field = FIELDS.find((f) => f === token.text.toLowerCase());
    if (!field) return fail("unknownField", token, token.text);
    pos++;

    if (eatKeyword("is")) {
      const negated = eatKeyword("not");
      if (!eatKeyword("empty")) fail("expectedSymbol", tokens[pos], "EMPTY");
      return { type: "empty", field, negated };
    }

    const negatedIn = eatKeyword("not");
    if (eatKeyword("in")) {
      const values: Value[] = [];
      // `IN bots()` geht ohne eigene Klammern.
      if (tokens[pos]?.kind === "word") values.push(value(field, true));
      else {
        expectSymbol("(");
        do values.push(value(field, true));
        while (eatSymbol(","));
        expectSymbol(")");
      }
      return { type: "compare", field, contains: false, negated: negatedIn, values };
    }
    const operator = tokens[pos];
    if (negatedIn || operator?.kind !== "symbol" || !["=", "!=", "~", "!~"].includes(operator.text)) {
      return fail("expectedOperator");
    }
    pos++;
    return {
      type: "compare",
      field,
      contains: operator.text.endsWith("~"),
      negated: operator.text.startsWith("!"),
      values: [value(field, false)],
    };
  };

  const unary = (): Expr => {
    if (++depth > MAX_DEPTH) return fail("tooDeep");
    let expr: Expr;
    if (eatKeyword("not")) expr = { type: "not", item: unary() };
    else if (eatSymbol("(")) {
      expr = or();
      expectSymbol(")");
    } else expr = comparison();
    depth--;
    return expr;
  };
  const chain = (type: "and" | "or", next: () => Expr): Expr => {
    const items = [next()];
    while (eatKeyword(type)) items.push(next());
    return items.length === 1 ? items[0]! : ({ type, items } as Expr);
  };
  const and = () => chain("and", unary);
  const or = (): Expr => chain("or", and);

  const expr = or();
  if (pos < tokens.length) fail("trailing");
  return expr;
}

/** Alle Werte aller Vergleiche. */
function allValues(expr: Expr | null): Value[] {
  if (!expr || expr.type === "empty") return [];
  if (expr.type === "not") return allValues(expr.item);
  return expr.type === "compare" ? expr.values : expr.items.flatMap(allValues);
}

/** Die eingebauten Gruppen der Abfrage. */
export function usedGroups(expr: Expr | null): Group[] {
  return [...new Set(allValues(expr).flatMap((v) => ("group" in v ? [v.group] : [])))];
}

/** Die Namen der eigenen Gruppen der Abfrage. */
export function usedCustomGroups(expr: Expr | null): string[] {
  return [...new Set(allValues(expr).flatMap((v) => ("custom" in v ? [v.custom] : [])))];
}

export const findGroup = <T extends { name: string }>(groups: T[], name: string) =>
  groups.find((g) => g.name.toLowerCase() === name.toLowerCase());

/** `*` steht für beliebig viele Zeichen; Groß-/Kleinschreibung zählt nicht. */
function matchesName(name: string, pattern: string): boolean {
  const parts = pattern.toLowerCase().split("*");
  const value = name.toLowerCase();
  if (parts.length === 1) return value === parts[0];
  const first = parts.shift()!;
  const last = parts.pop()!;
  if (!value.startsWith(first)) return false;
  // Ohne RegExp: viele `*` dürfen nicht zu endlosem Backtracking führen.
  let pos = first.length;
  for (const part of parts) {
    const at = value.indexOf(part, pos);
    if (at < 0) return false;
    pos = at + part.length;
  }
  return value.length - last.length >= pos && value.endsWith(last);
}

/** Alle Gruppen, die ein Name oder Muster wie `team-*` meint. */
export const matchGroups = <T extends { name: string }>(groups: T[], pattern: string): T[] =>
  groups.filter((g) => matchesName(g.name, pattern));

/** true/false, oder null = lässt sich nicht feststellen. */
export type Truth = boolean | null;

const MAINTAINERS = ["OWNER", "MEMBER", "COLLABORATOR"];
const FIRST_TIMERS = ["FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "NONE"];

function inGroup(group: Group, issue: QueryIssue): Truth {
  if (group === "bots") return issue.bot ?? null;
  if (group === "codeowners") return issue.codeowner ?? null;
  const association = issue.association;
  if (!association) return null;
  if (group === "maintainers") return MAINTAINERS.includes(association);
  if (group === "external") return !MAINTAINERS.includes(association);
  if (group === "contributors") return association === "CONTRIBUTOR";
  return FIRST_TIMERS.includes(association);
}

/** ODER über drei Wahrheitswerte: true gewinnt, sonst zählt Unbekanntes. */
const any = (values: Truth[]): Truth =>
  values.includes(true) ? true : values.includes(null) ? null : false;
const not = (value: Truth): Truth => (value === null ? null : !value);

/** Die Werte eines Felds, kleingeschrieben. */
function valuesOf(field: Field, issue: QueryIssue): string[] {
  return {
    label: issue.labels,
    // Bots heißen bei GitHub "name[bot]"; `author = dependabot` soll passen.
    author: issue.bot ? [issue.author, issue.author.replace(/\[bot\]$/, "")] : [issue.author],
    title: [issue.title],
    body: [issue.body],
    assignee: issue.assignees,
    // Ohne Milestone passt nur `!=`, `!~` und `NOT IN`.
    milestone: issue.milestone === null ? [] : [issue.milestone],
  }[field].map((v) => v.toLowerCase());
}

export function evaluate(expr: Expr | null, issue: QueryIssue, groups: CustomGroup[] = []): Truth {
  if (!expr) return true;
  if (expr.type === "not") return not(evaluate(expr.item, issue, groups));
  if (expr.type === "or") return any(expr.items.map((item) => evaluate(item, issue, groups)));
  if (expr.type === "and") return not(any(expr.items.map((item) => not(evaluate(item, issue, groups)))));

  const actual = valuesOf(expr.field, issue);
  if (expr.type === "empty") return actual.every((v) => v === "") !== expr.negated;
  const result = any(
    expr.values.map((v) => {
      if ("group" in v) return inGroup(v.group, issue);
      if ("custom" in v) {
        // Passt keine Gruppe (mehr), ist die Zugehörigkeit unbekannt.
        const matching = matchGroups(groups, v.custom);
        return matching.length
          ? matching.some((g) => g.members.some((m) => actual.includes(m.toLowerCase())))
          : null;
      }
      const wanted = v.text.toLowerCase();
      return actual.some((a) => (expr.contains ? a.includes(wanted) : a === wanted));
    }),
  );
  return expr.negated ? not(result) : result;
}
