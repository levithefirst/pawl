/**
 * Page settings used at build time by web/vite.config.ts.
 *
 * REPO_PUBLIC is the one switch for GitHub links. While the repository is
 * private, links to it would 404 for anyone outside it, so the build turns
 * every `<a data-repo ...>` in index.html into plain text with a short note.
 * Set it to true when the repository goes public and rebuild.
 */
export const REPO_PUBLIC = false;

/** What a private repository link becomes, after its own text. */
export const PRIVATE_NOTE = " (in the repository, which is private for now)";

/**
 * Rewrites repository links for a private repo. Exported for the tests.
 * `<a data-repo href="...">text</a>` becomes
 * `<span class="repo-path">text</span> (in the repository, which is private for now)`.
 */
export function rewriteRepoLinks(html: string, isPublic: boolean): string {
  if (isPublic) return html.replace(/<a data-repo /g, "<a ");
  return html.replace(/<a data-repo [^>]*>([^<]*)<\/a>/g, (_m, text: string) => `<span class="repo-path">${text}</span>${PRIVATE_NOTE}`);
}
