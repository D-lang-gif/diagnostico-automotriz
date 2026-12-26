from diagauto.dtc import decode_dtc_bytes, describe_dtc, encode_dtc, parse_dtc_payload
from diagauto.elm327 import Elm327
from diagauto.isotp import extract_obd_bytes, reassemble_isotp
from diagauto.pids import decode_pid, supported_from_mask
from diagauto.readiness import decode_readiness
from diagauto.simulator import SimulatorLink
from diagauto.vin import parse_vin


def test_dtc_roundtrip():
    assert decode_dtc_bytes(0x03, 0x00) == "P0300"
    assert encode_dtc("P0171") == (0x01, 0x71)
    assert "pobre" in describe_dtc("P0171")
    assert parse_dtc_payload(bytes([0x43, 0x02, 0x03, 0x00, 0x01, 0x71]), 0x43) == ["P0300", "P0171"]


def test_pid_formulas():
    assert decode_pid(0x0C, bytes([0x1A, 0xF8]))["value"] == 1726
    assert decode_pid(0x0D, bytes([60]))["value"] == 60
    assert decode_pid(0x05, bytes([0x7B]))["value"] == 83
    mask = supported_from_mask(0x00, bytes([0xBE, 0x3F, 0xB8, 0x13]))
    assert 0x0C in mask
    assert 0x10 in mask


def test_isotp_vin():
    payload = reassemble_isotp(
        [
            bytes([0x10, 0x14, 0x49, 0x02, 0x01, 0x31, 0x44, 0x34]),
            bytes([0x21, 0x47, 0x50, 0x30, 0x30, 0x52, 0x35, 0x35]),
            bytes([0x22, 0x42, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35]),
        ]
    )
    assert parse_vin(payload) == "1D4GP00R55B012345"
    raw = extract_obd_bytes(["7E806410C1AF80000"], True)
    assert raw[:4] == bytes([0x41, 0x0C, 0x1A, 0xF8])


def test_readiness():
    report = decode_readiness(bytes([0x81, 0x07, 0xE1, 0x00]))
    assert report["mil"] is True
    assert report["dtc_count"] == 1
    diesel = decode_readiness(bytes([0x00, 0x0F, 0x41, 0x00]))
    assert diesel["ignition"] == "compresion"
    assert any(item["name"] == "Filtro de partículas" for item in diesel["monitors"])


def test_simulator_session():
    elm = Elm327(SimulatorLink())
    report = elm.initialize()
    assert all(step["ok"] for step in report["steps"])
    assert parse_vin(elm.obd("0902")) == "S1MRMV00LAB000001"
    codes = parse_dtc_payload(elm.obd("03"), 0x43)
    assert "P0300" in codes
    rpm = elm.obd("010C")
    assert rpm[0] == 0x41 and rpm[1] == 0x0C
