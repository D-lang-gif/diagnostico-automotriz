import type { ByteTransport, TransportKind } from "./types";

export interface NativeDevice {
  id: string;
  name: string;
  transport: TransportKind;
  detail: string;
}

export interface NetworkHint {
  connected: boolean;
  ssid: string;
  ip: string;
  likelyElmWifi: boolean;
  suggestedHost: string;
  suggestedPort: number;
}

interface DiagTransportPlugin {
  listDevices(options: { transport: string }): Promise<{ devices: NativeDevice[] }>;
  requestPermissions(options: { transport: string }): Promise<{ granted: boolean; detail: string }>;
  connect(options: Record<string, string | number>): Promise<{ label: string }>;
  disconnect(): Promise<void>;
  write(options: { data: string }): Promise<void>;
  read(options: { timeoutMs: number }): Promise<{ data: string }>;
  networkInfo(): Promise<NetworkHint>;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: { DiagTransport?: DiagTransportPlugin };
}

function bridge(): CapacitorBridge | null {
  const cap = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  return cap ?? null;
}

export function nativePlatform(): "android" | "ios" | "web" {
  const cap = bridge();
  if (!cap?.isNativePlatform?.()) return "web";
  const platform = cap.getPlatform?.() ?? "web";
  if (platform === "android" || platform === "ios") return platform;
  return "web";
}

export function nativePlugin(): DiagTransportPlugin | null {
  return bridge()?.Plugins?.DiagTransport ?? null;
}

function b64encode(data: Uint8Array): string {
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function b64decode(data: string): Uint8Array {
  if (!data) return new Uint8Array();
  const binary = atob(data);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export class NativeTransport implements ByteTransport {
  label: string;
  constructor(
    readonly kind: TransportKind,
    private readonly options: Record<string, string | number>,
    label: string,
  ) {
    this.label = label;
  }

  async open(): Promise<void> {
    const plugin = nativePlugin();
    if (!plugin) throw new Error("El puente nativo DiagTransport no está disponible");
    const perm = await plugin.requestPermissions({ transport: this.kind });
    if (!perm.granted) throw new Error(perm.detail || "Permiso denegado");
    const result = await plugin.connect({ transport: this.kind, ...this.options });
    this.label = result.label || this.label;
  }

  async close(): Promise<void> {
    await nativePlugin()?.disconnect();
  }

  async write(data: Uint8Array): Promise<void> {
    const plugin = nativePlugin();
    if (!plugin) throw new Error("Puente nativo cerrado");
    await plugin.write({ data: b64encode(data) });
  }

  async read(timeoutMs: number): Promise<Uint8Array> {
    const plugin = nativePlugin();
    if (!plugin) throw new Error("Puente nativo cerrado");
    const result = await plugin.read({ timeoutMs });
    return b64decode(result.data);
  }
}

export async function requestNativePermissions(transport: string): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return;
  const result = await plugin.requestPermissions({ transport });
  if (!result.granted) throw new Error(result.detail || "Permiso denegado");
}

export async function listNativeDevices(transport: string): Promise<NativeDevice[]> {
  const plugin = nativePlugin();
  if (!plugin) return [];
  const result = await plugin.listDevices({ transport });
  return result.devices ?? [];
}

export async function nativeNetworkInfo(): Promise<NetworkHint | null> {
  const plugin = nativePlugin();
  if (!plugin) return null;
  return plugin.networkInfo();
}
