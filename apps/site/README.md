# Locksmith landing page

One static page that says what Locksmith is (secrets management for people, teams and organizations, built for AI agents), how far along it is, and collects emails for the waiting list. It keeps the brand of the design system (`@locksmith-hq/ui`): its tokens, both fonts, the mark and wordmark, and kit parts such as `RelayPath`, `Timeline`, `LeaseTimer`, `ScopeChip`, `Pill`, `Table`, `Accordion`, `Button` and `Input`. The page opens dark; a visitor can switch to light.

```sh
npm run dev --workspace apps/site     # http://127.0.0.1:5174
npm run build --workspace apps/site   # static files in apps/site/dist
npm test --workspace apps/site
```

## How the page is laid out

- **A list of screens.** The hero is the first screen alone, and every section after it is one screen tall at a desktop size, so a screen never shows the next section's heading. `Ways` is two screens tall on a desktop: it holds the screen while its three steps open with the scroll.
- **One pair of edges.** The header, every section and the footer stand on `.wrap` and its twelve columns. A split puts the words on five columns and the picture on seven.
- **The vault dial.** The hero's picture is the Locksmith mark as the face of a combination dial, as large as the screen allows, with one call's terminal and ledger entry at its corners. It draws its bolts back with each call, and stays open under the pointer and once a visitor has joined.
- **Pictures of the product.** The hero's pieces, the app window and the tables are made from the product's own parts. Their names, ids and times are made up for the picture and follow `apps/desktop/src/mock.ts`.
- **No two sections alike.** After the hero: `Leak` sets the same call side by side, `Frame` shows the app, `Ways` holds the screen, `Platform` shows the secrets manager for one developer, a team and an organization side by side, `Secrets` puts the table across the page, `Readers` sets the security model as large type, `Questions` keeps its heading on the left while every answer stays open, and `Open` lays the build out as one track. The close sets the promise large beside the vault mark.
- **Motion with a purpose.** The hero arrives once on load. In `Leak` the two terminals run in step once they come into view, the key lines resolve out of ciphertext and the transcript counts roll on the kit's `Combination` wheels; "Run again" replays them. In `Frame` the kit's `HoldToConfirm` really revokes the open session in the picture. `Ways` follows the scroll inside its own section, the close's vault opens under the pointer and once a visitor has joined, and buttons and links answer the pointer. Anything that loops has a pause button, and everything rests under reduced motion.
- **The agents' own marks.** `public/agents` holds the marks of the coding agents with a plugin in `integrations/`, from the CC0 sets named in `icons-credits.json`. Each mark belongs to its owner and names a tool Locksmith works with, nothing more.

## Growing the page

- **Words** are in `src/content.ts`. A line says something is built only when it is in this repository today; when something ships, change its line.
- **Sections** are one file each in `src/sections/`, in the order `src/App.tsx` lists them. A new section (pricing, docs, customers) is a `<section>` with one `.wrap`, its `h2` first, then its content; add a line in `App.tsx` and, if it deserves one, a link in `Nav.tsx`. Keep it to one screen of content.
- **Pages** of their own (`/products/`, `/pricing/`) are an `index.html` in a folder of that name, an entry in `src/` that wraps its sections in `Subpage` (`src/pages.tsx`), and a line in `vite.config.ts`'s `input`. Link them from `Nav.tsx`, the footer in `Closing.tsx`, and the home section they grow out of.
- **Page layout and display type** are in `src/site.css`.

## The waiting list

The form posts `{"email": "...", "source": "site"}` as JSON to the address in `VITE_WAITLIST_URL`, set at build time. Any 2xx answer means saved; 400 or 422 means the address was refused; 429 means slow down. The endpoint must allow the site's origin (CORS) for `POST` with a `content-type` header.

Without `VITE_WAITLIST_URL` the form tells the visitor that the list is not connected and saves nothing. The endpoint and the hosting are not in this repository.
