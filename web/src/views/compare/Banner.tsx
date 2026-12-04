// Editorial banner shared by the Comparator, Karma Chains and Open Renaissance views: a copperplate banner
// mounted as an obsidian plate (it stays obsidian in both themes, like the cosmic stage), with the page title set
// on an obsidian band so it stays legible on parchment too. Desktop: the band overlays the lower part of the
// engraving; phones: the band sits below the image. Motion: a slow settle + pointer/scroll parallax (transform only,
// off under prefers-reduced-motion).
import { useRef, type ReactNode } from "react";
import { Art } from "../../components/Asset";
import { useParallax } from "../../lib/motion";
import "./banner.css";

export function EditorialBanner({ art, alt, eyebrow, title, children, align = "left", className = "", label }: {
  art: string;
  alt: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  /** extra band content below the title (glosses, a lede line, actions) */
  children?: ReactNode;
  align?: "left" | "center";
  className?: string;
  label?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  useParallax(stage, 9);
  return (
    <figure className={`eb obsidian eb-${align}${className ? ` ${className}` : ""}`} aria-label={label}>
      <div className="eb-stage" ref={stage}>
        <div className="eb-art">
          <Art name={art} alt={alt} priority sizes="(max-width: 900px) 100vw, min(1720px, 100vw)" />
        </div>
        <span className="eb-crop tl" aria-hidden /><span className="eb-crop tr" aria-hidden />
        <span className="eb-crop bl" aria-hidden /><span className="eb-crop br" aria-hidden />
      </div>
      <figcaption className="eb-band">
        {eyebrow ? <div className="eyebrow eb-eyebrow">{eyebrow}</div> : null}
        <h1 className="display-1 eb-title">{title}</h1>
        {children}
      </figcaption>
    </figure>
  );
}
