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

export const MemberParams = z.object({ user_id: z.string() });
export const PatchMember = z.strictObject({ role: OrgRole });

/** The address is trimmed and lower-cased before it is checked: an invite is bound to that exact form. */
export const NewInvite = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  role: OrgRole,
});

/** An invite as it is listed: never its token, nor the token's hash. */
export const Invite = z.object({
  id: z.string(),
  email: z.string(),
  role: OrgRole,
  invited_by: z.string(),
  created_at: z.string(),
  expires_at: z.string(),
  accepted_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
});
export type Invite = z.infer<typeof Invite>;
export const InviteParams = z.object({ invite_id: z.string() });

/** The create response: the only place the invite token is ever returned (T6 decision 3). */
export const InviteCreated = z.object({ invite: Invite, token: z.string() });
export type InviteCreated = z.infer<typeof InviteCreated>;

/** The token travels in the body, never a query string, so it stays out of access logs. */
export const AcceptInvite = z.strictObject({ token: z.string() });
export const AcceptedInvite = z.object({ org_id: z.string(), role: OrgRole });
export type AcceptedInvite = z.infer<typeof AcceptedInvite>;
