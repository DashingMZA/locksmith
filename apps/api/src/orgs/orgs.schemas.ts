import { z } from "zod";

/** Rust `MAX_NAME_CHARS`, counted in Unicode scalar values like `chars().count()`. */
export const MAX_NAME_CHARS = 200;

/** The body of a create, and of a rename. */
export const NewOrg = z.strictObject({ name: z.string() });

/** Plain strings, as in the frozen contract (the `format` is not part of the compared shape). */
export const Org = z.object({
  id: z.string(),
  name: z.string(),
  region: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Org = z.infer<typeof Org>;

/** T6 decision 6: roles are data. Only member management reads them until T2. */
export const OrgRole = z.enum(["owner", "admin", "member"]);
export type OrgRole = z.infer<typeof OrgRole>;

/** One org of `GET /v1/orgs`: `personal` marks the caller's own default org, `role` is the caller's role in it. */
export const OrgListItem = z.object({ id: z.string(), name: z.string(), personal: z.boolean(), role: OrgRole });
export type OrgListItem = z.infer<typeof OrgListItem>;

export const OrgParams = z.object({ org_id: z.string() });

/** The longest icon data URL: 64 KB of image, base64, inside the API's 100 KB body limit (migration 0033). */
export const MAX_ICON_CHARS = 90_000;
/** An image data URL the console shows as an `<img>`: PNG, JPEG, WebP or SVG, base64. */
export const ICON_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
/** The workspace's icon (its logo), or null when it has none. */
export const OrgIcon = z.object({ icon: z.string().nullable() });
export type OrgIcon = z.infer<typeof OrgIcon>;
export const NewOrgIcon = z.strictObject({ icon: z.string().nullable() });
