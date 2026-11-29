import { z } from "zod";
import { OrgRole } from "./orgs.schemas.js";

/** One member of the bound org. `email` is null for an identity whose issuer gave none. */
export const Member = z.object({
  user_id: z.string(),
  email: z.string().nullable(),
  role: OrgRole,
  created_at: z.string(),
});
export type Member = z.infer<typeof Member>;
