import { spaces } from "./data";

// The pages whose tabs are part of the page: moving between them keeps the heading and the tabs in place.
const TABBED = new Set(["members", "mcp", "notifications"]);

/**
 * The part of a route that makes it a new page, so the console shows its full-page loader only when this changes.
 * A change of tab, the toggle of environments or a filter is not a new page. A project page is
 * secrets/<project>/<tab> and an Agent Gateway page access/<tab>; an address that leaves out the tab
 * (`#/secrets/<project>`, `#/access`) opens the product's first tab, so it is the same page as that tab.
 */
export function pageKey(route: string[]): string {
  const [page = "", ...rest] = route;
  if (TABBED.has(page)) return page;
  const first = (product: string) => spaces[product]?.[0]?.[0] ?? "";
  if (page === "access") return `access/${rest[0] ?? first("access")}`;
  if (page === "secrets" && rest[0]) return `secrets/${rest[0]}/${rest[1] ?? first("secrets")}`;
  return route.slice(0, 3).join("/");
}
