import matrix from "./capability-matrix.json";

export interface Procedure {
  id: string;
  title: string;
  standalone: boolean;
  note: string;
}

export interface BrandPlugin {
  name: string;
  oem: string;
  procedures: Procedure[];
}

export const CAPABILITY = matrix as { brands: Record<string, BrandPlugin> };

export const OEM_MESSAGE: Record<string, string> = {
  ford: "El seed-key o PIN de Ford requiere Ford Security / FDRS o un algoritmo licenciado. Esta herramienta no lo calcula.",
  gm: "El seed-key o PIN de GM requiere SPS2 + ACDelco TDS o un algoritmo licenciado. Esta herramienta no lo calcula.",
  nissan: "El seed-key o PIN de Nissan requiere NERS/CONSULT, gateway seguro o un algoritmo licenciado. Esta herramienta no lo calcula.",
};
