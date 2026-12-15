import { z } from "zod";
export class DomainError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export const normalizePhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.length === 9 ? `+34${digits}` : `+${digits.replace(/^00/, "")}`;
};
// Texto libre saneado: sin caracteres de control ni < >, y con longitud máxima.
const strip = (value: string) =>
  value.replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, "");
/** Una línea: colapsa espacios y saltos. */
export const line = (max: number, min = 0, message?: string) =>
  z
    .string()
    .transform((v) => strip(v).replace(/\s+/g, " ").trim())
    .pipe(z.string().min(min, message).max(max, `Máximo ${max} caracteres.`));
/** Texto de varias líneas (notas, mensajes). */
export const paragraph = (max: number, min = 0) =>
  z
    .string()
    .transform((v) => strip(v).trim())
    .pipe(z.string().min(min).max(max, `Máximo ${max} caracteres.`));
