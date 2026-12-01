import { i18nBuilder } from "keycloakify/login";
import type { ThemeName } from "../kc.gen";

export const { useI18n } = i18nBuilder.withThemeName<ThemeName>().build();
