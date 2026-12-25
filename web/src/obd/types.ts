export type TransportKind =
  | "serial"
  | "bluetooth"
  | "simulator"
  | "usb-otg"
  | "spp"
  | "ble-native"
  | "wifi-tcp";

export interface ByteTransport {
  readonly kind: TransportKind;
  readonly label: string;
  open(): Promise<void>;
  close(): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  read(timeoutMs: number): Promise<Uint8Array>;
}

export interface AuditEntry {
  ts: string;
  dir: "TX" | "RX" | "SYS";
  text: string;
}

export interface DtcRecord {
  code: string;
  description: string;
  status: "stored" | "pending" | "permanent";
  mil: boolean;
}

export interface PidSample {
  pid: number;
  name: string;
  value: number | string | null;
  unit: string;
  raw: string;
  supported: boolean;
}

export interface SessionSnapshot {
  source: TransportKind;
  simulator: boolean;
  protocol: string;
  protocolNumber: string;
  vin: string | null;
  voltage: string | null;
  dtcs: DtcRecord[];
  freeze: PidSample[];
  freezeDtc: string | null;
  readiness: ReadinessReport | null;
  live: PidSample[];
}

export interface ReadinessReport {
  milOn: boolean;
  dtcCount: number;
  ignition: "chispa" | "compresion" | "desconocido";
  monitors: { name: string; available: boolean; complete: boolean }[];
}
