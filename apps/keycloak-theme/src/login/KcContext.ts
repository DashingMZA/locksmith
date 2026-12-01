import type { ExtendKcContext } from "keycloakify/login";
import type { KcEnvName, ThemeName } from "../kc.gen";

export type KcContext = ExtendKcContext<
  { themeName: ThemeName; properties: Record<KcEnvName, string> },
  // oxlint-disable-next-line typescript/no-empty-object-type
  {}
>;
