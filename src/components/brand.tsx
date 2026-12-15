// Logo de ANAX dibujado en SVG para que se vea nítido a cualquier tamaño.
// ΛИΛ en el color del texto y la X con su trazo azul por delante.
export const ANAX_BLUE = "#2e7bff";

export function AnaxLogo({
  className,
  title = "ANAX",
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="48 148 830 205"
      {...(title
        ? { role: "img", "aria-label": title }
        : { "aria-hidden": true })}
      fill="none"
      stroke="currentColor"
      strokeWidth={52}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M74 327 L148 174 L222 327" />
      <path d="M284 327 L284 174 L432 327 L432 174" />
      <path d="M494 327 L568 174 L642 327" />
      {/* Trazo blanco de la X, cortado donde pasa el azul */}
      <path d="M706 174 L756 236 M800 291 L852 327" />
      <path d="M706 327 L852 174" stroke={ANAX_BLUE} />
    </svg>
  );
}

export function AnaxMark({
  size = 40,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`ana-mark ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <AnaxLogo title="" />
    </span>
  );
}
