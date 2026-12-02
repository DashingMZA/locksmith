# Locksmith landing page

One static page that says what Locksmith is, how far along it is, and collects emails for the waiting list. Built from the design system (`@locksmith-hq/ui`): its tokens, both fonts, the mark and wordmark, and the kit's `RelayPath`, `Pill`, `ScopeChip`, `Table`, `Alert`, `Button` and `Input`.

```sh
npm run dev --workspace apps/site     # http://127.0.0.1:5174
npm run build --workspace apps/site   # static files in apps/site/dist
npm test --workspace apps/site
```

## Growing the page

- **Words** are in `src/content.ts`. A line is listed as built only when it is in this repository today; when something ships, move its line.
- **Sections** are one file each in `src/sections/`, in the order `src/App.tsx` lists them. A new section (pricing, docs, customers) is a file that wraps its content in `Section`, a line in `App.tsx` and, if it deserves one, a link in `Header.tsx`.
- **Page layout and display type** are in `src/site.css`. Anything that looks like a control comes from the kit, not from here.

## The waiting list

The form posts `{"email": "...", "source": "site"}` as JSON to the address in `VITE_WAITLIST_URL`, set at build time. Any 2xx answer means saved; 400 or 422 means the address was refused; 429 means slow down. The endpoint must allow the site's origin (CORS) for `POST` with a `content-type` header.

Without `VITE_WAITLIST_URL` the form tells the visitor that the list is not connected and saves nothing. The endpoint and the hosting are not in this repository.
