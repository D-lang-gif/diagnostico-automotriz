from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from datetime import datetime, timezone

from .dtc import describe_dtc, parse_dtc_payload
from .elm327 import Elm327, SerialLink
from .pids import DASHBOARD_PIDS, decode_pid, parse_pid_response, supported_from_mask
from .readiness import decode_readiness
from .simulator import SimulatorLink
from .vin import parse_vin


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="diagauto", description="Diagnóstico OBD-II/UDS")
    parser.add_argument("--port", help="Puerto serial, por ejemplo /dev/ttyUSB0 o COM3")
    parser.add_argument("--baud", type=int, default=38400)
    parser.add_argument("--simulate", action="store_true", help="Usa el simulador etiquetado, sin vehículo")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("ports", help="Lista puertos seriales")
    sub.add_parser("init", help="Inicializa el ELM327 y detecta protocolo")
    sub.add_parser("vin", help="Lee el VIN (Modo 09)")
    sub.add_parser("dtc", help="Lee DTC almacenados, pendientes y permanentes")
    clear = sub.add_parser("clear", help="Borra DTC (Modo 04)")
    clear.add_argument("--yes", action="store_true", help="Confirma motor apagado y vehículo detenido")
    sub.add_parser("pids", help="Descubre PID soportados")
    live = sub.add_parser("live", help="Lee PID en vivo")
    live.add_argument("--count", type=int, default=1)
    live.add_argument("--csv", help="Archivo CSV de salida")
    sub.add_parser("freeze", help="Lee freeze frame")
    sub.add_parser("monitors", help="Lee monitores de preparación")
    sub.add_parser("voltage", help="Lee voltaje con ATRV")

    uds = sub.add_parser("uds", help="UDS sobre SocketCAN")
    uds.add_argument("--iface", default="can0")
    uds.add_argument("--txid", default="7E0")
    uds.add_argument("--rxid", default="7E8")
    uds.add_argument("uds_cmd", choices=["session", "read", "dtc", "clear", "tester"])
    uds.add_argument("--did", default="F190")
    uds.add_argument("--yes", action="store_true")

    advanced = sub.add_parser("advanced", help="Funciones avanzadas Ford, GM y Nissan")
    advanced.add_argument("brand", choices=["ford", "gm", "nissan", "matrix"])
    advanced.add_argument("--procedure", default="")
    advanced.add_argument("--simulate", action="store_true")
    advanced.add_argument("--accelerate", action="store_true", help="Solo con --simulate: acorta los tiempos")

    args = parser.parse_args(argv)

    if args.cmd == "ports":
        return cmd_ports()
    if args.cmd == "uds":
        return cmd_uds(args)
    if args.cmd == "advanced":
        return cmd_advanced(args)

    elm = open_elm(args)
    try:
        if args.simulate:
            print("MODO SIMULADOR — no hay vehículo conectado.", file=sys.stderr)
        if args.cmd != "init":
            report = elm.initialize()
            failed = next((s for s in report["steps"] if not s["ok"]), None)
            if failed:
                print(f"Falló {failed['name']}: {failed['detail']}", file=sys.stderr)
                return 2
        return dispatch(elm, args)
    finally:
        elm.close()


def open_elm(args) -> Elm327:
    if args.simulate:
        return Elm327(SimulatorLink())
    if not args.port:
        raise SystemExit("Indica --port o usa --simulate")
    return Elm327(SerialLink(args.port, args.baud))


def dispatch(elm: Elm327, args) -> int:
    if args.cmd == "init":
        report = elm.initialize()
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if all(step["ok"] for step in report["steps"]) else 2
    if args.cmd == "vin":
        vin = parse_vin(elm.obd("0902", 8))
        print(vin or "VIN no disponible")
        return 0 if vin else 1
    if args.cmd == "voltage":
        print(elm.voltage())
        return 0
    if args.cmd == "dtc":
        print_dtcs(elm)
        return 0
    if args.cmd == "clear":
        if not args.yes:
            print("Para borrar DTC confirma con --yes. Motor apagado y vehículo detenido.", file=sys.stderr)
            return 2
        response = elm.obd("04", 8)
        if not response or response[0] != 0x44:
            detail = response.hex(" ") if response else "sin respuesta"
            print(f"La ECU no confirmó el borrado: {detail}", file=sys.stderr)
            return 2
        print("Borrado confirmado por la ECU.")
        print_dtcs(elm)
        return 0
    if args.cmd == "pids":
        print(" ".join(f"{pid:02X}" for pid in discover_pids(elm)))
        return 0
    if args.cmd == "live":
        return cmd_live(elm, args)
    if args.cmd == "freeze":
        data = elm.obd("020200")
        print(data.hex(" "))
        return 0
    if args.cmd == "monitors":
        raw = elm.obd("0101")
        payload = parse_pid_response(raw, 0x41, 0x01)
        print(json.dumps(decode_readiness(payload or b""), ensure_ascii=False, indent=2))
        return 0
    return 1


def print_dtcs(elm: Elm327) -> None:
    groups = [("03", 0x43, "almacenado"), ("07", 0x47, "pendiente"), ("0A", 0x4A, "permanente")]
    for cmd, mode, label in groups:
        try:
            codes = parse_dtc_payload(elm.obd(cmd), mode)
        except Exception as exc:  # noqa: BLE001
            print(f"{label}: sin datos ({exc})")
            continue
        if not codes:
            print(f"{label}: ninguno")
        for code in codes:
            print(f"{label}: {code} — {describe_dtc(code)}")


def discover_pids(elm: Elm327) -> list[int]:
    found: list[int] = []
    for base in (0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0):
        try:
            raw = elm.obd(f"01{base:02X}")
        except Exception:
            break
        payload = parse_pid_response(raw, 0x41, base)
        if not payload:
            break
        pids = supported_from_mask(base, payload)
        found.extend(pids)
        if base + 0x20 not in pids:
            break
    return found


def cmd_live(elm: Elm327, args) -> int:
    supported = set(discover_pids(elm))
    rows = []
    for _ in range(max(1, args.count)):
        row = {"timestamp": datetime.now(timezone.utc).isoformat()}
        for pid in DASHBOARD_PIDS:
            if supported and pid not in supported:
                continue
            try:
                raw = elm.obd(f"01{pid:02X}")
                payload = parse_pid_response(raw, 0x41, pid) or b""
                decoded = decode_pid(pid, payload)
                print(f"{decoded['name']}: {decoded['value']} {decoded['unit']}".rstrip())
                row[decoded["name"]] = decoded["value"]
            except Exception as exc:  # noqa: BLE001
                print(f"PID {pid:02X}: {exc}")
        try:
            voltage = elm.voltage()
            print(f"Voltaje ATRV: {voltage}")
            row["ATRV"] = voltage
        except Exception as exc:  # noqa: BLE001
            print(f"ATRV: {exc}")
        rows.append(row)
        if args.count > 1:
            time.sleep(1)
    if args.csv:
        keys = []
        for row in rows:
            for key in row:
                if key not in keys:
                    keys.append(key)
        with open(args.csv, "w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=keys)
            writer.writeheader()
            writer.writerows(rows)
    return 0


def cmd_advanced(args) -> int:
    from .advanced.plugins import brand_plugin, load_matrix
    from .advanced.relearn import RelearnClock, ford_spare_key_steps, gm_relearn_steps
    from .advanced.security import OEM_MESSAGE

    if args.brand == "matrix":
        print(json.dumps(load_matrix(), ensure_ascii=False, indent=2))
        return 0
    plugin = brand_plugin(args.brand)
    if not args.procedure:
        print(json.dumps(plugin, ensure_ascii=False, indent=2))
        return 0
    procedure = next((item for item in plugin["procedures"] if item["id"] == args.procedure), None)
    if procedure is None:
        print("Procedimiento desconocido", file=sys.stderr)
        return 2
    if not procedure["standalone"]:
        print(procedure["note"])
        print(OEM_MESSAGE[args.brand])
        return 3
    if not args.simulate:
        print("Procedimiento guiado. Ejecuta los pasos en el vehículo. Esta orden no envía seed-key.")
    else:
        print("MODO SIMULADOR — tiempos de laboratorio, no es un vehículo.", file=sys.stderr)
    if args.procedure == "gm-relearn-30":
        steps = gm_relearn_steps("30")
    elif args.procedure == "gm-relearn-10":
        steps = gm_relearn_steps("10")
    elif args.procedure == "ford-pats-spare":
        steps = ford_spare_key_steps()
    else:
        print(procedure["note"])
        return 0
    clock = RelearnClock(steps, accelerate=args.simulate and args.accelerate)
    while not clock.done:
        step = clock.current()
        print(f"{step.name} ({step.seconds}s, ignición {step.ignition})")
        if not (args.simulate and args.accelerate):
            print("Confirma el paso en el vehículo y espera el tiempo indicado. El CLI no adelanta el reloj real.")
            return 0
        clock.tick(1)
    print("Secuencia temporizada completa.")
    return 0


def cmd_ports() -> int:
    try:
        from serial.tools import list_ports
    except ImportError:
        print("pyserial no está instalado", file=sys.stderr)
        return 2
    ports = list(list_ports.comports())
    if not ports:
        print("No hay puertos seriales visibles.")
        return 0
    for port in ports:
        print(f"{port.device}\t{port.description}")
    return 0


def cmd_uds(args) -> int:
    try:
        import can
    except ImportError:
        print("Instala el extra CAN: pip install 'diagauto[can]'", file=sys.stderr)
        return 2
    from .isotp import IsoTpSocket
    from .uds import UdsClient

    bus = can.Bus(channel=args.iface, interface="socketcan")
    client = UdsClient(IsoTpSocket(bus, int(args.txid, 16), int(args.rxid, 16)))
    try:
        if args.uds_cmd == "session":
            print(client.session(0x03).hex(" "))
        elif args.uds_cmd == "read":
            did = int(args.did, 16)
            data = client.read_data_by_id(did)
            print(data.hex(" "))
            if did == 0xF190:
                print(parse_vin(b"\x62\xf1\x90" + data) or data.decode("ascii", errors="ignore"))
        elif args.uds_cmd == "dtc":
            print(client.read_dtc().hex(" "))
        elif args.uds_cmd == "clear":
            if not args.yes:
                print("ClearDTC requiere --yes. Motor apagado y vehículo detenido.", file=sys.stderr)
                return 2
            print(client.clear_dtc().hex(" "))
        elif args.uds_cmd == "tester":
            client.tester_present(suppress=False)
            print("TesterPresent OK")
        return 0
    finally:
        bus.shutdown()
