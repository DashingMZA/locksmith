import type { ComponentProps } from "react";
import { cn } from "cn";

export interface BrandIconProps extends Omit<ComponentProps<"span">, "children"> {
  /** The logo as SVG markup: a product's or provider's mark, such as an AI tool or a sign-in provider. */
  svg: string;
  /**
   * The logo is one colour. It is then drawn in the text colour (`currentColor`), so it reads in light and dark themes.
   * Leave it off for a logo whose own colours matter.
   * @default false
   */
  mono?: boolean;
  /**
   * Width and height in pixels.
   * @default 28
   */
  size?: number;
}

const url = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

// Another company's logo, from its SVG. lucide has no brand marks, so integrations and sign-in providers use this.
// It is decorative (aria-hidden): name the brand in text beside it.
export function BrandIcon({ svg, mono = false, size = 28, className, style, ...props }: BrandIconProps) {
  return (
    <span
      aria-hidden
      data-slot="brand-icon"
      data-mono={mono || undefined}
      className={cn("ls-brand-icon", className)}
      style={{
        width: size,
        height: size,
        ...(mono
          ? { maskImage: `url("${url(svg)}")`, WebkitMaskImage: `url("${url(svg)}")` }
          : { backgroundImage: `url("${url(svg)}")` }),
        ...style,
      }}
      {...props}
    />
  );
}
