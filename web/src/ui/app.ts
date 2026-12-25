import { BluetoothTransport, bluetoothSupported } from "../obd/bluetooth";
import { Elm327Client, type InitReport } from "../obd/elm327";
import { listNativeDevices, nativeNetworkInfo, nativePlatform, NativeTransport } from "../obd/native";
import { SerialTransport, serialSupported } from "../obd/serial";
import { DiagnosticSession } from "../obd/session";
import { SimulatorTransport } from "../obd/simulator";
import type { ByteTransport, PidSample, TransportKind } from "../obd/types";

type View = "conexion" | "vehiculo" | "dtc" | "vivo" | "freeze" | "monitores" | "registro";

interface LogRow {
  ts: string;
  values: Record<string, string>;
}

const state = {
  view: "conexion" as View,
  session: null as DiagnosticSession | null,
  client: null as Elm327Client | null,
  busy: false,
  status: "Sin conexión",
  error: "",
  initReport: null as InitReport | null,
  liveTimer: 0,
  logging: false,
  logRows: [] as LogRow[],
  devices: [] as { id: string; name: string; transport: string; detail: string }[],
  wifiHost: "192.168.0.10",
  wifiPort: "35000",
  bleUuid: "",
  networkNote: "",
};

export function mountApp(root: HTMLElement): void {
  const render = () => {
    root.innerHTML = layout();
    bind(root, render);
  };
  render();
  void detectNetwork(render);
}

function layout(): string {
  const sim = state.session?.snapshot.simulator;
  const platform = nativePlatform();
  return `
    <header>
      <div>
        <h1>Diagnóstico Automotriz</h1>
        <p>OBD-II real por adaptador. Los datos del simulador se marcan como tales.</p>
      </div>
      <div class="muted">${escapeHtml(state.status)}</div>
    </header>
    ${browserBanner(platform)}
    ${sim ? `<div class="banner sim">MODO SIMULADOR — no hay vehículo ni adaptador conectado. Los valores no provienen de un auto.</div>` : ""}
    ${state.error ? `<div class="banner bad">${escapeHtml(state.error)}</div>` : ""}
    <nav>
      ${navBtn("conexion", "Conexión")}
      ${navBtn("vehiculo", "Vehículo")}
      ${navBtn("dtc", "Códigos")}
      ${navBtn("vivo", "En vivo")}
      ${navBtn("freeze", "Freeze frame")}
      ${navBtn("monitores", "Monitores")}
      ${navBtn("registro", "Registro")}
    </nav>
    <main>${viewHtml()}</main>
    <dialog id="clear-dialog">
      <form method="dialog">
        <h2>Borrar códigos DTC</h2>
        <p>Esta operación envía el Modo 04. El motor debe estar apagado y el vehículo detenido. Se borran códigos almacenados, pendientes y el freeze frame. Los códigos permanentes no se borran con este comando.</p>
        <p>Las pruebas de actuadores permanecen deshabilitadas.</p>
        <div class="row">
          <button class="btn" value="cancel">Cancelar</button>
          <button class="btn danger" id="confirm-clear" value="ok">Confirmar borrado</button>
        </div>
      </form>
    </dialog>
  `;
}

function browserBanner(platform: string): string {
  if (platform === "android") {
    return `<div class="banner warn">App Android: USB OTG (CH340, FTDI, CP210x, PL2303, CDC-ACM), Bluetooth Classic SPP, BLE y Wi-Fi TCP.</div>`;
  }
  if (platform === "ios") {
    return `<div class="banner warn">App iOS: solo BLE y Wi-Fi TCP. iPhone no usa adaptadores USB-serial genéricos (requieren accesorios MFi) y Bluetooth Classic SPP no está disponible para apps de terceros.</div>`;
  }
  const serial = serialSupported() ? "Web Serial disponible" : "Web Serial no disponible";
  const ble = bluetoothSupported() ? "Web Bluetooth disponible" : "Web Bluetooth no disponible";
  return `<div class="banner warn">${serial}. ${ble}. Usa Chrome o Edge. En Android, Chrome admite ambos. Safari e iOS no exponen Web Serial ni Web Bluetooth. Wi-Fi TCP, USB OTG y Bluetooth Classic SPP requieren la app nativa.</div>`;
}

function navBtn(id: View, label: string): string {
  return `<button data-view="${id}" class="${state.view === id ? "active" : ""}">${label}</button>`;
}

function viewHtml(): string {
  switch (state.view) {
    case "conexion":
      return connectionView();
    case "vehiculo":
      return vehicleView();
    case "dtc":
      return dtcView();
    case "vivo":
      return liveView();
    case "freeze":
      return freezeView();
    case "monitores":
      return monitorsView();
    case "registro":
      return logView();
  }
}

function connectionView(): string {
  const platform = nativePlatform();
  const devices = state.devices
    .map(
      (d) => `<tr>
        <td>${escapeHtml(d.transport)}</td>
        <td>${escapeHtml(d.name)}</td>
        <td>${escapeHtml(d.detail)}</td>
        <td><button class="btn" data-connect-native="${escapeHtml(d.transport)}" data-id="${escapeHtml(d.id)}">Conectar</button></td>
      </tr>`,
    )
    .join("");
  const steps = state.initReport
    ? `<table><thead><tr><th>Paso</th><th>Resultado</th><th>Detalle</th></tr></thead><tbody>
        ${state.initReport.steps
          .map((s) => `<tr><td>${escapeHtml(s.name)}</td><td>${s.ok ? "OK" : "FALLÓ"}</td><td>${escapeHtml(s.detail)}</td></tr>`)
          .join("")}
      </tbody></table>`
    : `<p class="muted">Todavía no se ejecutó la secuencia de inicio.</p>`;

  return `
    <section class="panel">
      <h2>Prueba de conexión</h2>
      <p class="muted">Cada transporte habla con un adaptador real. El simulador es un modo aparte y queda etiquetado.</p>
      <div class="row">
        <button class="btn primary" id="scan">Buscar adaptadores</button>
        <button class="btn" id="usb" ${platform === "web" ? "" : "hidden"}>USB serial (Web Serial)</button>
        <button class="btn" id="ble" ${platform === "web" ? "" : "hidden"}>Bluetooth LE (Web Bluetooth)</button>
        <button class="btn" id="sim">Modo simulador</button>
        <button class="btn" id="disconnect" ${state.session ? "" : "disabled"}>Desconectar</button>
      </div>
      <div class="row">
        <label>UUID BLE opcional <input id="ble-uuid" value="${escapeHtml(state.bleUuid)}" placeholder="FFE0 o UUID completo" /></label>
      </div>
      <div class="row">
        <label>Host Wi-Fi <input id="wifi-host" value="${escapeHtml(state.wifiHost)}" /></label>
        <label>Puerto <input id="wifi-port" value="${escapeHtml(state.wifiPort)}" /></label>
        <button class="btn" id="wifi" ${platform === "web" ? "disabled" : ""}>Conectar Wi-Fi TCP</button>
      </div>
      <p class="muted">Wi-Fi ELM327: 192.168.0.10:35000 por defecto. También se usan 192.168.4.1:35000 y el puerto 23. ${escapeHtml(state.networkNote)}</p>
      ${platform === "web" ? `<p class="muted">En el navegador, Wi-Fi TCP no está disponible porque la página no puede abrir sockets TCP. Instala la app Android o iOS para ese transporte.</p>` : ""}
      ${platform === "ios" ? `<p class="muted">En iOS no se listan USB ni Bluetooth Classic. Empareja o enciende el adaptador BLE, o únete a la red Wi-Fi del ELM327.</p>` : ""}
    </section>
    <section class="panel">
      <h2>Adaptadores encontrados</h2>
      ${devices ? `<table><thead><tr><th>Transporte</th><th>Nombre</th><th>Detalle</th><th></th></tr></thead><tbody>${devices}</tbody></table>` : `<p class="muted">Sin lista todavía. En el navegador, USB y BLE piden el dispositivo en el diálogo del sistema.</p>`}
    </section>
    <section class="panel">
      <h2>Secuencia ELM327</h2>
      <p class="muted">ATZ, ATE0, ATL0, ATS0, ATH1, ATSP0, 0100 y detección de protocolo.</p>
      ${steps}
    </section>
  `;
}

function vehicleView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return emptyNeedConnection();
  return `
    <section class="panel">
      <h2>Identificación</h2>
      <table>
        <tr><th>Origen</th><td>${snap.simulator ? "SIMULADOR" : escapeHtml(state.client?.label ?? snap.source)}</td></tr>
        <tr><th>Protocolo</th><td>${escapeHtml(snap.protocol || "—")} (${escapeHtml(snap.protocolNumber || "—")})</td></tr>
        <tr><th>VIN</th><td>${escapeHtml(snap.vin || "No leído")}</td></tr>
        <tr><th>Voltaje</th><td>${escapeHtml(snap.voltage || "No leído")}</td></tr>
        <tr><th>PID soportados</th><td>${state.session?.supportedPids.map((p) => p.toString(16).toUpperCase().padStart(2, "0")).join(" ") || "—"}</td></tr>
      </table>
      <div class="row"><button class="btn" id="refresh-id">Volver a leer VIN y voltaje</button></div>
    </section>
  `;
}

function dtcView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return emptyNeedConnection();
  const rows = snap.dtcs
    .map(
      (d) => `<tr><td>${escapeHtml(d.code)}</td><td>${escapeHtml(statusEs(d.status))}</td><td>${escapeHtml(d.description)}</td></tr>`,
    )
    .join("");
  return `
    <section class="panel">
      <h2>Códigos de falla</h2>
      <p class="muted">Modo 03 almacenados, Modo 07 pendientes, Modo 0A permanentes. Descripciones genéricas SAE J2012.</p>
      <div class="row">
        <button class="btn" id="refresh-dtc">Leer códigos</button>
        <button class="btn danger" id="clear-dtc">Borrar códigos</button>
      </div>
      ${rows ? `<table><thead><tr><th>Código</th><th>Estado</th><th>Descripción</th></tr></thead><tbody>${rows}</tbody></table>` : `<p>No hay códigos reportados por la ECU en esta lectura.</p>`}
    </section>
  `;
}

function liveView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return emptyNeedConnection();
  return `
    <section class="panel">
      <h2>Datos en vivo</h2>
      <div class="row">
        <button class="btn primary" id="live-start">Iniciar lectura</button>
        <button class="btn" id="live-stop">Detener</button>
        <button class="btn" id="log-toggle">${state.logging ? "Detener CSV" : "Registrar CSV"}</button>
        <button class="btn" id="csv">Exportar CSV</button>
      </div>
      <div class="grid">${snap.live.map(metric).join("") || `<p class="muted">Pulsa iniciar para pedir PID a la ECU.</p>`}</div>
    </section>
  `;
}

function freezeView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return emptyNeedConnection();
  return `
    <section class="panel">
      <h2>Freeze frame</h2>
      <div class="row"><button class="btn" id="refresh-freeze">Leer freeze frame</button></div>
      <p>DTC asociado: ${escapeHtml(snap.freezeDtc || "Ninguno reportado")}</p>
      <div class="grid">${snap.freeze.map(metric).join("")}</div>
    </section>
  `;
}

function monitorsView(): string {
  const report = state.session?.snapshot.readiness;
  if (!state.session) return emptyNeedConnection();
  if (!report) return `<section class="panel"><h2>Monitores</h2><p>La ECU no entregó el PID 01.</p><button class="btn" id="refresh-mon">Leer monitores</button></section>`;
  const rows = report.monitors
    .map((m) => `<tr><td>${escapeHtml(m.name)}</td><td>${m.available ? "Disponible" : "No disponible"}</td><td>${m.available ? (m.complete ? "Completo" : "Incompleto") : "—"}</td></tr>`)
    .join("");
  return `
    <section class="panel">
      <h2>Preparación de monitores</h2>
      <p>MIL: ${report.milOn ? "encendida" : "apagada"}. DTC: ${report.dtcCount}. Encendido: ${report.ignition}.</p>
      <button class="btn" id="refresh-mon">Leer monitores</button>
      <table><thead><tr><th>Monitor</th><th>Soporte</th><th>Estado</th></tr></thead><tbody>${rows}</tbody></table>
    </section>
  `;
}

function logView(): string {
  const audit = state.client?.audit ?? [];
  const lines = audit
    .map((e) => `<div class="${e.dir.toLowerCase()}">${escapeHtml(e.ts)} ${e.dir} ${escapeHtml(e.text)}</div>`)
    .join("");
  return `
    <section class="panel">
      <h2>Auditoría de comandos</h2>
      <p class="muted">Cada comando enviado al adaptador y cada respuesta quedan registrados.</p>
      <div class="audit">${lines || "Sin comandos todavía."}</div>
    </section>
  `;
}

function metric(sample: PidSample): string {
  const value = sample.value === null || sample.value === undefined ? "—" : String(sample.value);
  return `<div class="metric"><div class="name">${escapeHtml(sample.name)}</div><div class="value">${escapeHtml(value)} <span class="unit">${escapeHtml(sample.unit)}</span></div></div>`;
}

function emptyNeedConnection(): string {
  return `<section class="panel"><p>Conecta un adaptador o entra al modo simulador desde la pantalla Conexión.</p></section>`;
}

function statusEs(status: string): string {
  if (status === "stored") return "Almacenado";
  if (status === "pending") return "Pendiente";
  return "Permanente";
}

function bind(root: HTMLElement, render: () => void): void {
  root.querySelectorAll<HTMLButtonElement>("nav button").forEach((btn) => {
    btn.onclick = () => {
      state.view = btn.dataset.view as View;
      render();
    };
  });
  on(root, "#scan", () => scan(render));
  on(root, "#usb", () => connectWeb("serial", render));
  on(root, "#ble", () => connectWeb("bluetooth", render));
  on(root, "#sim", () => connectTransport(new SimulatorTransport(), render));
  on(root, "#disconnect", () => disconnect(render));
  on(root, "#wifi", () => connectWifi(render));
  on(root, "#refresh-id", () => run(render, async () => state.session?.refreshIdentity()));
  on(root, "#refresh-dtc", () => run(render, async () => state.session?.refreshDtcs()));
  on(root, "#refresh-freeze", () => run(render, async () => state.session?.readFreezeFrame()));
  on(root, "#refresh-mon", () => run(render, async () => state.session?.refreshReadiness()));
  on(root, "#live-start", () => startLive(render));
  on(root, "#live-stop", () => stopLive());
  on(root, "#log-toggle", () => {
    state.logging = !state.logging;
    render();
  });
  on(root, "#csv", () => exportCsv());
  on(root, "#clear-dtc", () => {
    const dialog = root.querySelector<HTMLDialogElement>("#clear-dialog");
    dialog?.showModal();
  });
  const confirm = root.querySelector<HTMLButtonElement>("#confirm-clear");
  if (confirm) {
    confirm.onclick = (ev) => {
      ev.preventDefault();
      root.querySelector<HTMLDialogElement>("#clear-dialog")?.close();
      void run(render, async () => state.session?.clearDtcs());
    };
  }
  root.querySelectorAll<HTMLButtonElement>("[data-connect-native]").forEach((btn) => {
    btn.onclick = () => {
      const transport = btn.dataset.connectNative as TransportKind;
      const id = btn.dataset.id ?? "";
      void connectNative(transport, id, render);
    };
  });
  const uuid = root.querySelector<HTMLInputElement>("#ble-uuid");
  if (uuid) uuid.onchange = () => {
    state.bleUuid = uuid.value.trim();
  };
  const host = root.querySelector<HTMLInputElement>("#wifi-host");
  if (host) host.onchange = () => {
    state.wifiHost = host.value.trim();
  };
  const port = root.querySelector<HTMLInputElement>("#wifi-port");
  if (port) port.onchange = () => {
    state.wifiPort = port.value.trim();
  };
}

function on(root: HTMLElement, selector: string, fn: () => void): void {
  const el = root.querySelector<HTMLButtonElement>(selector);
  if (el) el.onclick = () => fn();
}

async function scan(render: () => void): Promise<void> {
  state.error = "";
  state.devices = [];
  const platform = nativePlatform();
  if (platform === "web") {
    state.devices.push({
      id: "web-serial",
      name: serialSupported() ? "Selector Web Serial" : "Web Serial no disponible",
      transport: "serial",
      detail: "Chrome/Edge. El diálogo del navegador lista los puertos USB CDC/ELM327.",
    });
    state.devices.push({
      id: "web-ble",
      name: bluetoothSupported() ? "Selector Web Bluetooth" : "Web Bluetooth no disponible",
      transport: "bluetooth",
      detail: "Clones BLE con servicio FFE0, FFF0 o Nordic UART.",
    });
    render();
    return;
  }
  await run(render, async () => {
    const kinds = platform === "android" ? ["usb-otg", "spp", "ble-native"] : ["ble-native"];
    for (const kind of kinds) {
      const found = await listNativeDevices(kind);
      state.devices.push(...found);
    }
    await detectNetwork(() => undefined);
  });
}

async function detectNetwork(render: () => void): Promise<void> {
  const info = await nativeNetworkInfo();
  if (!info) {
    state.networkNote = "";
    return;
  }
  state.networkNote = info.connected
    ? `Red actual: ${info.ssid || "sin SSID"} IP ${info.ip || "—"}${info.likelyElmWifi ? ". Parece la red de un ELM327 Wi-Fi." : "."}`
    : "Sin red Wi-Fi detectada.";
  if (info.suggestedHost) state.wifiHost = info.suggestedHost;
  if (info.suggestedPort) state.wifiPort = String(info.suggestedPort);
  render();
}

async function connectWeb(kind: "serial" | "bluetooth", render: () => void): Promise<void> {
  if (kind === "serial") {
    if (!serialSupported()) {
      state.error = "Web Serial requiere Chrome o Edge.";
      render();
      return;
    }
    await connectTransport(new SerialTransport(), render);
    return;
  }
  if (!bluetoothSupported()) {
    state.error = "Web Bluetooth requiere Chrome o Edge.";
    render();
    return;
  }
  await connectTransport(new BluetoothTransport(state.bleUuid || undefined), render);
}

async function connectWifi(render: () => void): Promise<void> {
  if (nativePlatform() === "web") {
    state.error = "Wi-Fi TCP solo está disponible en la app nativa.";
    render();
    return;
  }
  const port = Number(state.wifiPort || "35000");
  await connectTransport(
    new NativeTransport("wifi-tcp", { host: state.wifiHost, port }, `Wi-Fi ${state.wifiHost}:${port}`),
    render,
  );
}

async function connectNative(kind: TransportKind, id: string, render: () => void): Promise<void> {
  await connectTransport(new NativeTransport(kind, { deviceId: id, uuid: state.bleUuid }, `${kind} ${id}`), render);
}

async function connectTransport(transport: ByteTransport, render: () => void): Promise<void> {
  stopLive();
  state.error = "";
  state.busy = true;
  state.status = "Conectando…";
  render();
  try {
    if (state.client) await state.client.disconnect();
    const client = new Elm327Client(transport);
    await client.connect();
    const report = await client.initializeDetailed();
    state.initReport = report;
    const failed = report.steps.find((s) => !s.ok);
    if (failed) {
      state.client = client;
      state.status = `Falló ${failed.name}`;
      state.error = `La inicialización se detuvo en ${failed.name}: ${failed.detail}`;
      return;
    }
    const session = new DiagnosticSession(client);
    session.snapshot.protocol = report.protocol;
    session.snapshot.protocolNumber = report.protocolNumber;
    await session.refreshIdentity();
    await session.discoverPids();
    await session.refreshDtcs();
    await session.refreshReadiness();
    await session.readFreezeFrame();
    state.client = client;
    state.session = session;
    state.status = transport.kind === "simulator" ? "Simulador activo" : `Conectado: ${transport.label}`;
    state.view = "vehiculo";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
    state.status = "Error de conexión";
  } finally {
    state.busy = false;
    render();
  }
}

async function disconnect(render: () => void): Promise<void> {
  stopLive();
  if (state.client) await state.client.disconnect();
  state.client = null;
  state.session = null;
  state.status = "Sin conexión";
  state.view = "conexion";
  render();
}

function startLive(render: () => void): void {
  stopLive();
  const tick = async () => {
    if (!state.session) return;
    try {
      const samples = await state.session.pollLive();
      if (state.logging) {
        const values: Record<string, string> = {};
        for (const sample of samples) values[sample.name] = sample.value === null ? "" : String(sample.value);
        state.logRows.push({ ts: new Date().toISOString(), values });
      }
      if (state.view === "vivo") render();
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
      render();
    }
  };
  void tick();
  state.liveTimer = window.setInterval(() => void tick(), 1500);
}

function stopLive(): void {
  if (state.liveTimer) window.clearInterval(state.liveTimer);
  state.liveTimer = 0;
}

function exportCsv(): void {
  if (state.logRows.length === 0) {
    state.error = "No hay muestras registradas.";
    return;
  }
  const keys = Array.from(new Set(state.logRows.flatMap((row) => Object.keys(row.values))));
  const header = ["timestamp", ...keys].join(",");
  const lines = state.logRows.map((row) => [row.ts, ...keys.map((k) => csvCell(row.values[k] ?? ""))].join(","));
  const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sesion-obd-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

async function run(render: () => void, fn: () => Promise<unknown>): Promise<void> {
  state.error = "";
  try {
    await fn();
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  render();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
