import { BluetoothTransport, bluetoothSupported } from "../obd/bluetooth";
import { Elm327Client, type InitReport } from "../obd/elm327";
import { listNativeDevices, nativeNetworkInfo, nativePlatform, NativeTransport, requestNativePermissions } from "../obd/native";
import { SerialTransport, serialSupported } from "../obd/serial";
import { DiagnosticSession } from "../obd/session";
import { SimulatorTransport } from "../obd/simulator";
import type { ByteTransport, DtcRecord, PidSample, TransportKind } from "../obd/types";
import { icon, type IconName } from "./icons";
import { decodePid } from "../obd/pids";
import { CAPABILITY, OEM_MESSAGE } from "../advanced/matrix";
import { UdsFlashSession } from "../advanced/flash";
import { fordSpareKeySteps, gmRelearnSteps, RelearnClock, type TimedStep } from "../advanced/relearn";
import { parseVoltage } from "../advanced/safety";
import { SeedKeyProvider } from "../advanced/security";
import { BrandSimulatorUds } from "../advanced/simulator";

type View = "conexion" | "vehiculo" | "dtc" | "vivo" | "freeze" | "monitores" | "registro" | "avanzado" | "ajustes";

interface LogRow {
  ts: string;
  values: Record<string, string>;
}

const NAV: { id: View; label: string; short: string; icon: IconName }[] = [
  { id: "conexion", label: "Conexión", short: "Conexión", icon: "cable" },
  { id: "vehiculo", label: "Vehículo", short: "Vehículo", icon: "car" },
  { id: "dtc", label: "Códigos DTC", short: "DTC", icon: "shield-alert" },
  { id: "vivo", label: "Datos en vivo", short: "En vivo", icon: "activity" },
  { id: "freeze", label: "Freeze frame", short: "Freeze", icon: "clipboard-list" },
  { id: "monitores", label: "Monitores", short: "Monitores", icon: "gauge" },
  { id: "registro", label: "Registro", short: "Registro", icon: "scroll-text" },
  { id: "avanzado", label: "Avanzado", short: "Avanzado", icon: "shield-alert" },
  { id: "ajustes", label: "Ajustes", short: "Ajustes", icon: "settings" },
];

const GAUGE_PIDS = [
  { pid: 0x0c, max: 8000 },
  { pid: 0x0d, max: 240 },
  { pid: 0x05, max: 130 },
  { pid: 0x04, max: 100 },
];

const CHART_PIDS = [0x0c, 0x05, 0x11];

const state = {
  view: "conexion" as View,
  session: null as DiagnosticSession | null,
  client: null as Elm327Client | null,
  busy: false,
  liveRunning: false,
  status: "Sin conexión",
  error: "",
  initReport: null as InitReport | null,
  liveTimer: 0,
  logging: false,
  logRows: [] as LogRow[],
  history: {} as Record<number, number[]>,
  devices: [] as { id: string; name: string; transport: string; detail: string }[],
  wifiHost: "192.168.0.10",
  wifiPort: "35000",
  bleUuid: "",
  networkNote: "",
  brand: "ford",
  authorized: false,
  advancedLog: [] as string[],
  relearn: null as RelearnClock | null,
  relearnTimer: 0,
  calBytes: null as Uint8Array | null,
  calName: "",
};

export function mountApp(root: HTMLElement): void {
  const render = () => {
    root.innerHTML = layout();
    bind(root, render);
    drawCharts(root);
  };
  render();
  void detectNetwork(render);
}

function layout(): string {
  const sim = state.session?.snapshot.simulator;
  const snap = state.session?.snapshot;
  const platform = nativePlatform();
  return `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <div class="mark">RMV Séptimo Ángel</div>
          <div class="product">RMV Diagnóstico Automotriz</div>
        </div>
        <div class="topmeta">
          <div class="meta-item"><span>VIN</span><strong>${escapeHtml(snap?.vin || "—")}</strong></div>
          <div class="meta-item"><span>Protocolo</span><strong>${escapeHtml(snap?.protocolNumber || "—")}</strong></div>
          <div class="status-pill ${statusClass()}"><i></i>${escapeHtml(state.status)}</div>
        </div>
      </header>
      <div class="banners">
        ${browserBanner(platform)}
        ${sim ? `<div class="banner sim">MODO SIMULADOR. No hay vehículo ni adaptador. Los valores no provienen de un auto.</div>` : ""}
        ${state.error ? `<div class="banner fault">${escapeHtml(state.error)}</div>` : ""}
      </div>
      <div class="workspace">
        <nav class="sidenav" aria-label="Secciones">${NAV.map((item) => navBtn(item, false)).join("")}</nav>
        <main>${state.busy ? loadingState() : viewHtml()}</main>
      </div>
      <nav class="bottomnav" aria-label="Secciones">${NAV.map((item) => navBtn(item, true)).join("")}</nav>
    </div>
    <dialog id="clear-dialog">
      <h2>Borrar códigos DTC</h2>
      <p>Se envía el Modo 04. El motor debe estar apagado y el vehículo detenido. Se borran códigos almacenados, pendientes y el freeze frame. Los códigos permanentes no se borran con este comando.</p>
      <p>Las pruebas de actuadores permanecen deshabilitadas.</p>
      <div class="toolbar">
        <button class="btn" id="cancel-clear">Cancelar</button>
        <button class="btn danger" id="confirm-clear">Confirmar borrado</button>
      </div>
    </dialog>
  `;
}

function statusClass(): string {
  if (state.busy) return "warn";
  if (state.error) return "fault";
  if (state.session?.snapshot.simulator) return "sim";
  if (state.session) return "ok";
  return "";
}

function browserBanner(platform: string): string {
  if (platform === "android") {
    return `<div class="banner info">Android: USB OTG, Bluetooth Classic SPP, BLE y Wi-Fi TCP.</div>`;
  }
  if (platform === "ios") {
    return `<div class="banner info">iOS: solo BLE y Wi-Fi TCP. USB-serial genérico requiere MFi. Bluetooth Classic SPP no está disponible.</div>`;
  }
  const serial = serialSupported() ? "Web Serial disponible" : "Web Serial no disponible";
  const ble = bluetoothSupported() ? "Web Bluetooth disponible" : "Web Bluetooth no disponible";
  return `<div class="banner info">${serial}. ${ble}. Requiere Chrome o Edge. Safari e iOS no exponen estas APIs.</div>`;
}

function navBtn(item: (typeof NAV)[number], compact: boolean): string {
  return `<button class="navbtn ${state.view === item.id ? "active" : ""}" data-view="${item.id}">${icon(item.icon)}<span>${compact ? item.short : item.label}</span></button>`;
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
    case "avanzado":
      return advancedView();
    case "ajustes":
      return settingsView();
  }
}

function pagehead(title: string, detail: string): string {
  return `<div class="pagehead"><div><h1>${title}</h1><p>${detail}</p></div></div>`;
}

function connectionView(): string {
  const platform = nativePlatform();
  const devices = state.devices
    .map(
      (d) => `<tr>
        <td>${escapeHtml(transportLabel(d.transport))}</td>
        <td>${escapeHtml(d.name)}</td>
        <td>${escapeHtml(d.detail)}</td>
        <td><button class="btn" data-connect-native="${escapeHtml(d.transport)}" data-id="${escapeHtml(d.id)}">Conectar</button></td>
      </tr>`,
    )
    .join("");
  const steps = state.initReport
    ? `<div class="tablewrap"><table><thead><tr><th>Paso</th><th>Resultado</th><th>Detalle</th></tr></thead><tbody>
        ${state.initReport.steps
          .map(
            (s) =>
              `<tr><td class="code">${escapeHtml(s.name)}</td><td><span class="chip ${s.ok ? "ok" : "fault"}">${s.ok ? "OK" : "Falló"}</span></td><td>${escapeHtml(s.detail)}</td></tr>`,
          )
          .join("")}
      </tbody></table></div>`
    : emptyState("Sin secuencia", "La inicialización ELM327 todavía no se ejecutó.");

  return `
    ${pagehead("Conexión", "Cada transporte habla con un adaptador real. El simulador es un modo aparte.")}
    <section class="panel">
      <h2>Adaptador</h2>
      <div class="toolbar">
        <button class="btn primary" id="scan">${icon("radio")} Buscar</button>
        <button class="btn" id="usb" ${platform === "web" ? "" : "hidden"}>USB serial</button>
        <button class="btn" id="ble" ${platform === "web" ? "" : "hidden"}>Bluetooth LE</button>
        <button class="btn" id="wifi" ${platform === "web" ? "disabled" : ""}>Wi-Fi TCP</button>
        <button class="btn" id="sim">Modo simulador</button>
        <button class="btn" id="disconnect" ${state.session || state.client ? "" : "disabled"}>Desconectar</button>
      </div>
      <p class="note">Wi-Fi: ${escapeHtml(state.wifiHost)}:${escapeHtml(state.wifiPort)}. ${escapeHtml(state.networkNote || "Host y puerto se editan en Ajustes.")}</p>
      ${platform === "web" ? `<p class="note">Wi-Fi TCP, USB OTG y Bluetooth Classic SPP requieren la app nativa.</p>` : ""}
    </section>
    <section class="panel">
      <h2>Adaptadores</h2>
      ${devices ? `<div class="tablewrap"><table><thead><tr><th>Transporte</th><th>Nombre</th><th>Detalle</th><th></th></tr></thead><tbody>${devices}</tbody></table></div>` : emptyState("Sin búsqueda", "Busca adaptadores o abre el selector del navegador.")}
    </section>
    <section class="panel">
      <h2>Secuencia ELM327</h2>
      <p class="note">ATZ, ATE0, ATL0, ATS0, ATH1, ATSP0, 0100 y detección de protocolo.</p>
      ${steps}
    </section>
  `;
}

function vehicleView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return needConnection("Vehículo");
  const pids = state.session?.supportedPids.map((p) => p.toString(16).toUpperCase().padStart(2, "0")).join(" ") || "—";
  return `
    ${pagehead("Vehículo", "Identificación leída de la ECU o del simulador.")}
    <section class="panel">
      <h2>Identificación</h2>
      <dl class="kv">
        <dt>Origen</dt><dd>${snap.simulator ? "SIMULADOR" : escapeHtml(state.client?.label ?? snap.source)}</dd>
        <dt>Protocolo</dt><dd>${escapeHtml(snap.protocol || "—")} (${escapeHtml(snap.protocolNumber || "—")})</dd>
        <dt>VIN</dt><dd>${escapeHtml(snap.vin || "No leído")}</dd>
        <dt>Voltaje</dt><dd>${escapeHtml(snap.voltage || "No leído")}</dd>
        <dt>PID</dt><dd>${escapeHtml(pids)}</dd>
      </dl>
      <div class="toolbar" style="margin-top:16px"><button class="btn" id="refresh-id">Leer VIN y voltaje</button></div>
    </section>
  `;
}

function dtcView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return needConnection("Códigos DTC");
  const rows = snap.dtcs.map(dtcRow).join("");
  return `
    ${pagehead("Códigos DTC", "Modo 03 almacenados, Modo 07 pendientes, Modo 0A permanentes.")}
    <section class="panel">
      <div class="toolbar">
        <button class="btn" id="refresh-dtc">Leer códigos</button>
        <button class="btn danger" id="clear-dtc">Borrar códigos</button>
      </div>
      ${
        rows
          ? `<div class="tablewrap"><table><thead><tr><th>Código</th><th>Severidad</th><th>Estado</th><th>Descripción</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : emptyState("Sin códigos", "La ECU no reportó DTC en esta lectura.")
      }
    </section>
  `;
}

function dtcRow(d: DtcRecord): string {
  const severity = d.status === "pending" ? "warn" : "fault";
  const label = d.status === "pending" ? "Advertencia" : "Falla";
  return `<tr>
    <td class="code">${escapeHtml(d.code)}</td>
    <td><span class="chip ${severity}">${label}</span></td>
    <td>${escapeHtml(statusEs(d.status))}</td>
    <td>${escapeHtml(d.description)}</td>
  </tr>`;
}

function liveView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return needConnection("Datos en vivo");
  const byPid = new Map(snap.live.map((sample) => [sample.pid, sample]));
  const gauges = GAUGE_PIDS.map((item) => gaugeCard(byPid.get(item.pid), item.max)).join("");
  const others = snap.live.filter((sample) => !GAUGE_PIDS.some((item) => item.pid === sample.pid));
  return `
    ${pagehead("Datos en vivo", state.liveRunning ? "Lectura periódica de PID soportados." : "Inicia la lectura para pedir PID a la ECU.")}
    <section class="panel">
      <div class="toolbar">
        <button class="btn primary" id="live-start">Iniciar</button>
        <button class="btn" id="live-stop">Detener</button>
        <button class="btn" id="log-toggle">${state.logging ? "Detener registro" : "Registrar CSV"}</button>
        <button class="btn" id="csv">Exportar CSV</button>
      </div>
      ${snap.live.length ? `<div class="gauges">${gauges}</div><div class="readouts">${others.map(readout).join("")}</div>` : emptyState("Sin muestras", "Pulsa Iniciar para leer los PID.")}
      <div class="charts">
        ${CHART_PIDS.map((pid) => chartCard(byPid.get(pid), pid)).join("")}
      </div>
    </section>
  `;
}

function freezeView(): string {
  const snap = state.session?.snapshot;
  if (!snap) return needConnection("Freeze frame");
  return `
    ${pagehead("Freeze frame", "Condiciones capturadas cuando se almacenó el DTC.")}
    <section class="panel">
      <div class="toolbar"><button class="btn" id="refresh-freeze">Leer freeze frame</button></div>
      <dl class="kv"><dt>DTC</dt><dd>${escapeHtml(snap.freezeDtc || "Ninguno reportado")}</dd></dl>
      <div class="readouts" style="margin-top:16px">${snap.freeze.map(readout).join("") || ""}</div>
      ${snap.freeze.length ? "" : emptyState("Sin freeze frame", "No hay cuadro congelado reportado.")}
    </section>
  `;
}

function monitorsView(): string {
  const report = state.session?.snapshot.readiness;
  if (!state.session) return needConnection("Monitores");
  if (!report) {
    return `${pagehead("Monitores", "Preparación según PID 01.")}<section class="panel"><button class="btn" id="refresh-mon">Leer monitores</button>${emptyState("Sin datos", "La ECU no entregó el PID 01.")}</section>`;
  }
  const rows = report.monitors
    .map((m) => {
      const chip = !m.available ? `<span class="chip muted">No aplica</span>` : m.complete ? `<span class="chip ok">Completo</span>` : `<span class="chip warn">Incompleto</span>`;
      return `<tr><td>${escapeHtml(m.name)}</td><td>${m.available ? "Disponible" : "No disponible"}</td><td>${chip}</td></tr>`;
    })
    .join("");
  return `
    ${pagehead("Monitores", "Estado de preparación desde el último borrado.")}
    <section class="panel">
      <div class="toolbar"><button class="btn" id="refresh-mon">Leer monitores</button></div>
      <dl class="kv">
        <dt>MIL</dt><dd>${report.milOn ? "Encendida" : "Apagada"}</dd>
        <dt>DTC</dt><dd>${report.dtcCount}</dd>
        <dt>Encendido</dt><dd>${escapeHtml(report.ignition)}</dd>
      </dl>
      <div class="tablewrap" style="margin-top:16px"><table><thead><tr><th>Monitor</th><th>Soporte</th><th>Estado</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
  `;
}

function logView(): string {
  const audit = state.client?.audit ?? [];
  const lines = audit.map((e) => `<div class="${e.dir.toLowerCase()}">${escapeHtml(e.ts)}  ${e.dir}  ${escapeHtml(e.text)}</div>`).join("");
  return `
    ${pagehead("Registro", "Auditoría de cada comando enviado al adaptador.")}
    <section class="panel">
      <div class="audit">${lines || "Sin comandos."}</div>
    </section>
  `;
}

function advancedView(): string {
  const plugin = CAPABILITY.brands[state.brand];
  const rows = (plugin?.procedures ?? [])
    .map(
      (item) => `<tr>
        <td>${escapeHtml(item.title)}</td>
        <td><span class="chip ${item.standalone ? "ok" : "warn"}">${item.standalone ? "Guiado" : "OEM"}</span></td>
        <td>${escapeHtml(item.note)}</td>
        <td><button class="btn" data-proc="${escapeHtml(item.id)}">Abrir</button></td>
      </tr>`,
    )
    .join("");
  const step = state.relearn?.current();
  return `
    ${pagehead("Avanzado", "Ford, Chevrolet/GM y Nissan. Lo que exige algoritmo OEM no se simula como si fuera real.")}
    <section class="panel">
      <div class="toolbar">
        <button class="btn ${state.brand === "ford" ? "primary" : ""}" data-brand="ford">Ford</button>
        <button class="btn ${state.brand === "gm" ? "primary" : ""}" data-brand="gm">Chevrolet / GM</button>
        <button class="btn ${state.brand === "nissan" ? "primary" : ""}" data-brand="nissan">Nissan</button>
      </div>
      <p class="note">${escapeHtml(OEM_MESSAGE[state.brand] ?? "")}</p>
      <div class="tablewrap"><table><thead><tr><th>Procedimiento</th><th>Alcance</th><th>Límite</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
    <section class="panel">
      <h2>Reaprendizaje temporizado</h2>
      ${step ? `<p>${escapeHtml(step.name)}. Ignición ${step.ignition}. ${state.relearn?.accelerate ? "Simulador acelerado." : `${step.seconds} s.`}</p>` : `<p class="note">Abre un procedimiento guiado. El simulador se etiqueta y puede acelerar el reloj.</p>`}
      <div class="toolbar">
        <button class="btn" id="relearn-sim">Simular tiempos</button>
        <button class="btn" id="relearn-stop">Detener</button>
      </div>
    </section>
    <section class="panel">
      <h2>Reprogramación</h2>
      <p class="note">Puede inutilizar el módulo. Motor apagado, mantenedor de batería y voltaje mínimo de 12.5 V. El archivo de calibración lo aporta el usuario. El navegador solo ejecuta el simulador; J2534 está en el CLI.</p>
      <div class="toolbar">
        <label class="btn">Archivo de calibración<input id="cal-file" type="file" hidden /></label>
        <button class="btn danger" id="flash-sim">Reprogramar en simulador</button>
      </div>
      <p class="note">${state.calName ? `Archivo: ${escapeHtml(state.calName)}` : "Sin archivo de calibración."} Rol autorizado: ${state.authorized ? "sí" : "no"}.</p>
      <div class="audit">${state.advancedLog.map((line) => `<div>${escapeHtml(line)}</div>`).join("") || "Sin operaciones avanzadas."}</div>
    </section>
  `;
}

function settingsView(): string {
  return `
    ${pagehead("Ajustes", "Parámetros de conexión. No modifican la ECU.")}
    <section class="panel">
      <h2>Adaptador</h2>
      <div class="fields">
        <label class="field">UUID BLE<input id="ble-uuid" value="${escapeHtml(state.bleUuid)}" placeholder="FFE0 o UUID completo" /></label>
        <label class="field">Host Wi-Fi<input id="wifi-host" value="${escapeHtml(state.wifiHost)}" /></label>
        <label class="field">Puerto<input id="wifi-port" value="${escapeHtml(state.wifiPort)}" /></label>
      </div>
      <p class="note">Valores habituales: 192.168.0.10:35000, 192.168.4.1:35000 y puerto 23.</p>
    </section>
    <section class="panel">
      <h2>Límites</h2>
      <p class="note">Las pruebas de actuadores están deshabilitadas. El borrado de DTC exige confirmación, motor apagado y vehículo detenido.</p>
      <div class="toolbar"><button class="btn ${state.authorized ? "danger" : ""}" id="toggle-auth">${state.authorized ? "Desactivar rol autorizado" : "Activar rol autorizado"}</button></div>
      <p class="note">El rol autorizado habilita escritura y reprogramación en esta sesión. No sustituye la autorización OEM.</p>
      <p class="note">Safari e iOS no soportan Web Serial ni Web Bluetooth. iPhone no usa adaptadores USB-serial genéricos ni Bluetooth Classic SPP.</p>
    </section>
  `;
}

function gaugeCard(sample: PidSample | undefined, max: number): string {
  const value = typeof sample?.value === "number" ? sample.value : null;
  const ratio = value === null ? 0 : Math.max(0, Math.min(1, (value + (sample?.unit === "°C" ? 40 : 0)) / (max + (sample?.unit === "°C" ? 40 : 0))));
  return `<article class="gauge">
    <div class="label">${escapeHtml(sample?.name || "Sin dato")}</div>
    <div class="readout">${value === null ? "—" : formatNumber(value)}<span class="unit">${escapeHtml(sample?.unit || "")}</span></div>
    <div class="meter" aria-hidden="true"><span style="width:${Math.round(ratio * 100)}%"></span></div>
  </article>`;
}

function readout(sample: PidSample): string {
  const value = sample.value === null || sample.value === undefined ? "—" : String(sample.value);
  return `<article class="readout-card"><div class="label">${escapeHtml(sample.name)}</div><div class="value">${escapeHtml(value)} <span class="unit">${escapeHtml(sample.unit)}</span></div></article>`;
}

function chartCard(sample: PidSample | undefined, pid: number): string {
  const title = sample?.name || decodePid(pid, []).name;
  const unit = sample?.unit || "";
  return `<article class="chart"><header><span>${escapeHtml(title)}</span><span>${escapeHtml(unit)}</span></header><canvas data-chart="${pid}" width="320" height="120"></canvas></article>`;
}

function drawCharts(root: HTMLElement): void {
  root.querySelectorAll<HTMLCanvasElement>("canvas[data-chart]").forEach((canvas) => {
    const pid = Number(canvas.dataset.chart);
    const series = state.history[pid] ?? [];
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = "#2c3640";
    ctx.beginPath();
    ctx.moveTo(0, h - 1);
    ctx.lineTo(w, h - 1);
    ctx.stroke();
    if (series.length < 2) return;
    const min = Math.min(...series);
    const max = Math.max(...series);
    const span = max - min || 1;
    ctx.strokeStyle = "#c6a15b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    series.forEach((value, index) => {
      const x = (index / (series.length - 1)) * (w - 4) + 2;
      const y = h - 8 - ((value - min) / span) * (h - 16);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });
}

function emptyState(title: string, detail: string): string {
  return `<div class="empty"><strong>${escapeHtml(title)}</strong>${escapeHtml(detail)}</div>`;
}

function loadingState(): string {
  return `<div class="loading"><strong>Inicializando</strong>Secuencia ELM327 en curso.</div>`;
}

function needConnection(title: string): string {
  return `${pagehead(title, "Se requiere una sesión abierta.")}${emptyState("Sin conexión", "Conecta un adaptador o entra al modo simulador.")}`;
}

function statusEs(status: string): string {
  if (status === "stored") return "Almacenado";
  if (status === "pending") return "Pendiente";
  return "Permanente";
}

function transportLabel(kind: string): string {
  const labels: Record<string, string> = {
    serial: "USB serial",
    bluetooth: "Bluetooth LE",
    "usb-otg": "USB OTG",
    spp: "SPP",
    "ble-native": "BLE",
    "wifi-tcp": "Wi-Fi TCP",
  };
  return labels[kind] ?? kind;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function bind(root: HTMLElement, render: () => void): void {
  root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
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
  on(root, "#live-stop", () => {
    stopLive();
    render();
  });
  on(root, "#log-toggle", () => {
    state.logging = !state.logging;
    render();
  });
  on(root, "#csv", () => exportCsv());
  on(root, "#clear-dtc", () => root.querySelector<HTMLDialogElement>("#clear-dialog")?.showModal());
  on(root, "#cancel-clear", () => root.querySelector<HTMLDialogElement>("#clear-dialog")?.close());
  const confirm = root.querySelector<HTMLButtonElement>("#confirm-clear");
  if (confirm) {
    confirm.onclick = () => {
      root.querySelector<HTMLDialogElement>("#clear-dialog")?.close();
      void run(render, async () => state.session?.clearDtcs());
    };
  }
  root.querySelectorAll<HTMLButtonElement>("[data-connect-native]").forEach((btn) => {
    btn.onclick = () => {
      const transport = btn.dataset.connectNative as TransportKind;
      const id = btn.dataset.id ?? "";
      if (transport === "serial") void connectWeb("serial", render);
      else if (transport === "bluetooth") void connectWeb("bluetooth", render);
      else void connectNative(transport, id, render);
    };
  });
  bindField(root, "#ble-uuid", (value) => {
    state.bleUuid = value;
  });
  bindField(root, "#wifi-host", (value) => {
    state.wifiHost = value;
  });
  bindField(root, "#wifi-port", (value) => {
    state.wifiPort = value;
  });
  root.querySelectorAll<HTMLButtonElement>("[data-brand]").forEach((btn) => {
    btn.onclick = () => {
      state.brand = btn.dataset.brand ?? "ford";
      render();
    };
  });
  root.querySelectorAll<HTMLButtonElement>("[data-proc]").forEach((btn) => {
    btn.onclick = () => openProcedure(btn.dataset.proc ?? "", render);
  });
  on(root, "#relearn-sim", () => startRelearn(render, true));
  on(root, "#relearn-stop", () => stopRelearn(render));
  on(root, "#toggle-auth", () => {
    state.authorized = !state.authorized;
    state.advancedLog.push(state.authorized ? "Rol autorizado activado en esta sesión." : "Rol autorizado desactivado.");
    render();
  });
  on(root, "#flash-sim", () => void runFlashSimulator(render));
  const file = root.querySelector<HTMLInputElement>("#cal-file");
  if (file) {
    file.onchange = () => {
      const chosen = file.files?.[0];
      if (!chosen) return;
      void chosen.arrayBuffer().then((buf) => {
        state.calBytes = new Uint8Array(buf);
        state.calName = chosen.name;
        render();
      });
    };
  }
}

function openProcedure(id: string, render: () => void): void {
  const plugin = CAPABILITY.brands[state.brand];
  const procedure = plugin?.procedures.find((item) => item.id === id);
  if (!procedure) return;
  state.advancedLog.push(`${procedure.title}: ${procedure.note}`);
  if (!procedure.standalone) {
    state.error = OEM_MESSAGE[state.brand] ?? procedure.note;
    render();
    return;
  }
  state.error = "";
  const steps = stepsFor(id);
  state.relearn = steps ? new RelearnClock(steps, false) : null;
  render();
}

function stepsFor(id: string): TimedStep[] | null {
  if (id === "gm-relearn-30") return gmRelearnSteps("30");
  if (id === "gm-relearn-10") return gmRelearnSteps("10");
  if (id === "ford-pats-spare") return fordSpareKeySteps();
  return null;
}

function startRelearn(render: () => void, simulate: boolean): void {
  if (!state.relearn) {
    state.error = "Abre primero un procedimiento guiado.";
    render();
    return;
  }
  if (simulate) {
    state.relearn = new RelearnClock(state.relearn.steps, true);
    state.advancedLog.push("MODO SIMULADOR de marca: reloj acelerado, no es un vehículo.");
  }
  if (state.relearnTimer) window.clearInterval(state.relearnTimer);
  state.relearnTimer = window.setInterval(() => {
    if (!state.relearn) return;
    state.relearn.tick(1);
    if (state.relearn.done) {
      window.clearInterval(state.relearnTimer);
      state.relearnTimer = 0;
      state.advancedLog.push("Secuencia temporizada completa.");
    }
    if (state.view === "avanzado") render();
  }, simulate ? 200 : 1000);
  render();
}

function stopRelearn(render: () => void): void {
  if (state.relearnTimer) window.clearInterval(state.relearnTimer);
  state.relearnTimer = 0;
  render();
}

async function runFlashSimulator(render: () => void): Promise<void> {
  state.error = "";
  try {
    if (!state.calBytes) throw new Error("Selecciona el archivo de calibración del usuario.");
    const voltage = parseVoltage(state.session?.snapshot.voltage) ?? (state.session?.snapshot.simulator ? 12.6 : null);
    const session = new UdsFlashSession(new BrandSimulatorUds(), new SeedKeyProvider(state.brand, true));
    await session.run(state.calBytes, {
      engineOff: true,
      voltage,
      maintainer: true,
      authorized: state.authorized,
      confirmed: window.confirm("SIMULADOR. Reprogramar puede inutilizar un módulo real. ¿Continuar solo en el simulador?"),
    });
    state.advancedLog.push("MODO SIMULADOR: reprogramación de laboratorio terminada. No se escribió ningún módulo.");
    state.advancedLog.push(...session.audit);
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  render();
}

function bindField(root: HTMLElement, selector: string, set: (value: string) => void): void {
  const el = root.querySelector<HTMLInputElement>(selector);
  if (el) el.onchange = () => set(el.value.trim());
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
      detail: "Chrome o Edge. El diálogo lista puertos USB CDC y ELM327.",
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
      try {
        if (kind === "spp" || kind === "ble-native") await requestNativePermissions(kind);
        const found = await listNativeDevices(kind);
        state.devices.push(...found);
      } catch (err) {
        state.devices.push({
          id: kind,
          name: "No disponible",
          transport: kind,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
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
    ? `Red: ${info.ssid || "sin SSID"} ${info.ip || ""}${info.likelyElmWifi ? ". Compatible con ELM327 Wi-Fi." : "."}`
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
  await connectTransport(new NativeTransport("wifi-tcp", { host: state.wifiHost, port }, `Wi-Fi ${state.wifiHost}:${port}`), render);
}

async function connectNative(kind: TransportKind, id: string, render: () => void): Promise<void> {
  await connectTransport(new NativeTransport(kind, { deviceId: id, uuid: state.bleUuid }, `${kind} ${id}`), render);
}

async function connectTransport(transport: ByteTransport, render: () => void): Promise<void> {
  stopLive();
  state.error = "";
  state.busy = true;
  state.status = "Conectando";
  state.history = {};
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
      state.view = "conexion";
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
    state.status = transport.kind === "simulator" ? "Simulador" : "Conectado";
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
  state.history = {};
  state.status = "Sin conexión";
  state.view = "conexion";
  render();
}

function startLive(render: () => void): void {
  stopLive();
  state.liveRunning = true;
  const tick = async () => {
    if (!state.session) return;
    try {
      const samples = await state.session.pollLive();
      for (const sample of samples) {
        if (typeof sample.value === "number") {
          const series = state.history[sample.pid] ?? [];
          series.push(sample.value);
          state.history[sample.pid] = series.slice(-40);
        }
      }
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
  state.liveRunning = false;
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
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
