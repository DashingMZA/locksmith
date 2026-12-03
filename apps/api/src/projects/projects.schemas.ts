import { z } from "zod";

const Stamps = { created_at: z.string(), updated_at: z.string() };

export const Project = z.object({ id: z.string(), name: z.string(), description: z.string(), ...Stamps });
export type Project = z.infer<typeof Project>;

export const Environment = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  description: z.string(),
  /** Tagged production: the console marks it and guards changes to it. Not tied to the environment's name or place. */
  production: z.boolean(),
  ...Stamps,
});
export type Environment = z.infer<typeof Environment>;

export const NewProject = z.strictObject({ name: z.string(), description: z.string().optional() });
export const NewEnvironment = z.strictObject({
  name: z.string(),
  description: z.string().optional(),
  production: z.boolean().optional(),
});

/** `PATCH` body of projects, environments and secrets: either field may be null, as in Rust's `Option`. */
export const Patch = z.strictObject({ name: z.string().nullish(), description: z.string().nullish() });
export type Patch = z.infer<typeof Patch>;

/** `PATCH` body of an environment: `Patch`, and the production tag. */
export const EnvironmentPatch = z.strictObject({
  name: z.string().nullish(),
  description: z.string().nullish(),
  production: z.boolean().nullish(),
});
export type EnvironmentPatch = z.infer<typeof EnvironmentPatch>;

/** One environment a new project starts with. */
export const DefaultEnvironment = z.object({ name: z.string(), production: z.boolean() });
export type DefaultEnvironment = z.infer<typeof DefaultEnvironment>;
/** The workspace's list of environments for new projects, in the order they are created. */
export const DefaultEnvironments = z.object({ items: z.array(DefaultEnvironment) });
export const NewDefaultEnvironments = z.strictObject({
  items: z.array(z.strictObject({ name: z.string(), production: z.boolean().optional() })),
});

/** A role on one project (groups and project roles, Team). */
const ProjectRole = z.enum(["admin", "developer", "viewer"]);
/**
 * The caller's own reach: `everywhere` is the role they hold on every project of the workspace (null when they hold
 * none), `projects` their roles on single projects. The higher of the two counts. The open build answers `admin`
 * everywhere for every member.
 */
export const ProjectRoles = z.object({
  everywhere: ProjectRole.nullable(),
  projects: z.array(z.object({ project_id: z.string(), role: ProjectRole })),
});
export type ProjectRoles = z.infer<typeof ProjectRoles>;

export const Paged = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next: z.string().nullable().optional() });

export const ProjectParams = z.object({ project_id: z.string() });
export const EnvironmentParams = z.object({ project_id: z.string(), environment_id: z.string() });
export const PageQuerySchema = z.object({ limit: z.number().int().min(0).optional(), cursor: z.string().optional() });
