/**
 * The team console's sections (D-204), each at its own address under
 * `/team/`, such as `/team/people`; `/team` itself is the overview. Every
 * host serves the page itself there (deploy/headers.ts), and
 * public/route-boot.js opens the site's code for them. No imports: the
 * build's host configuration reads it.
 */
export const TEAM_SECTIONS = ['people', 'invitations', 'designs', 'domain', 'plan', 'leave'] as const;
export const TEAM_SECTION_PATHS: readonly string[] = TEAM_SECTIONS.map((id) => `/team/${id}`);
