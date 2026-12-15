import { Leaf, Scissors, Store, Wrench } from "lucide-react";
import type { Sector } from "@/domain/types";

/** Icono que representa cada tipo de negocio en la demo. */
export const sectorIcons = {
  clinica: Leaf,
  taller: Wrench,
  peluqueria: Scissors,
  otro: Store,
} as const;

export function SectorIcon({
  sector = "clinica",
  size = 20,
}: {
  sector?: Sector;
  size?: number;
}) {
  const Icon = sectorIcons[sector] ?? Leaf;
  return <Icon size={size} aria-hidden />;
}
