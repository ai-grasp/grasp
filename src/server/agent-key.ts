/** Kennung eines Agenten — ohne Abhängigkeiten, auch im Frontend genutzt. */

export const SLUG_PATTERN = "[a-z0-9]+(?:-[a-z0-9]+)*";

const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** "Code Prüfer" → "code-pruefer" */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUTS[c]!)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** "global-$slug" bzw. "project-$projslug-$slug" */
export const agentKey = (slug: string, projectSlug?: string) =>
  projectSlug ? `project-${projectSlug}-${slug}` : `global-${slug}`;
