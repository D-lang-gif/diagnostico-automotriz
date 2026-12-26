import {
  Activity,
  Cable,
  Car,
  ClipboardList,
  Gauge,
  Radio,
  ScrollText,
  Settings,
  ShieldAlert,
} from "lucide";

type IconNode = [tag: string, attrs: Record<string, string | number | undefined>][];

const icons = {
  activity: Activity,
  cable: Cable,
  car: Car,
  "clipboard-list": ClipboardList,
  gauge: Gauge,
  radio: Radio,
  "scroll-text": ScrollText,
  settings: Settings,
  "shield-alert": ShieldAlert,
} as Record<string, IconNode>;

export type IconName = keyof typeof icons;

export function icon(name: IconName): string {
  const node = icons[name] ?? [];
  const children = node
    .map(([tag, attrs]) => {
      const rendered = Object.entries(attrs)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}="${String(value)}"`)
        .join(" ");
      return `<${tag} ${rendered}></${tag}>`;
    })
    .join("");
  return `<svg class="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
}

export function paintIcons(): void {
  /* Los iconos ya se emiten como SVG en el marcado. */
}
