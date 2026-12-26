from diagauto.advanced.flash import FlashError, UdsFlashSession
from diagauto.advanced.relearn import RelearnClock, ford_spare_key_steps, gm_relearn_steps
from diagauto.advanced.safety import SafetyError, assert_flash_safe
from diagauto.advanced.security import SecurityDenied, SeedKeyProvider
from diagauto.uds import UdsClient


class ScriptedUds:
    def __init__(self):
        self.calls = []

    def session(self, kind):
        self.calls.append(("session", kind))
        return bytes([0x50, kind])

    def request(self, payload: bytes) -> bytes:
        self.calls.append(payload)
        sid = payload[0]
        if sid == 0x27 and payload[1] == 0x01:
            return bytes([0x67, 0x01, 0x11, 0x22])
        if sid == 0x27 and payload[1] == 0x02:
            return bytes([0x67, 0x02])
        if sid == 0x34:
            return bytes([0x74, 0x20, 0x00, 0x82])
        if sid == 0x36:
            return bytes([0x76, payload[1]])
        if sid == 0x37:
            return bytes([0x77])
        raise AssertionError(payload.hex())


def test_proprietary_seed_key_is_refused():
    provider = SeedKeyProvider("ford")
    try:
        provider.compute_key(b"\x01\x02", 1)
        assert False
    except SecurityDenied as exc:
        assert "FDRS" in str(exc)


def test_simulator_seed_key_is_labeled_only_when_allowed():
    provider = SeedKeyProvider("gm", allow_simulator=True)
    assert provider.compute_key(b"\x00\x0f", 1) == bytes([0xA5, 0xAA])


def test_gm_30_minute_timing():
    steps = gm_relearn_steps("30")
    assert [step.seconds for step in steps if step.ignition == "on"] == [600, 600, 600]
    clock = RelearnClock(steps)
    for _ in range(600):
        clock.tick(1)
    assert clock.current() is not None
    assert clock.current().ignition == "off"
    assert not clock.done


def test_ford_spare_key_sequence_has_two_known_keys():
    steps = ford_spare_key_steps()
    assert len(steps) == 5
    assert steps[-1].name.startswith("Insertar llave nueva")


def test_flash_requires_voltage_and_authorization():
    try:
        assert_flash_safe(engine_off=True, voltage=12.1, maintainer=True, authorized=True, confirmed=True)
        assert False
    except SafetyError as exc:
        assert "12.5" in str(exc)


def test_flash_state_machine_with_user_image():
    uds = ScriptedUds()
    session = UdsFlashSession(uds, SeedKeyProvider("ford", allow_simulator=True))
    session.run(
        bytes(range(16)),
        engine_off=True,
        voltage=12.8,
        maintainer=True,
        authorized=True,
        confirmed=True,
    )
    assert session.state == "done"
    assert any(call[0] == 0x36 for call in uds.calls if isinstance(call, bytes))


def test_flash_rejects_empty_calibration():
    session = UdsFlashSession(ScriptedUds(), SeedKeyProvider("nissan", allow_simulator=True))
    try:
        session.run(b"", engine_off=True, voltage=12.8, maintainer=True, authorized=True, confirmed=True)
        assert False
    except FlashError:
        pass


def test_uds_routine_and_write_positive_response():
    class Bus:
        def __init__(self):
            self.sent = []
            self.replies = [
                type("M", (), {"arbitration_id": 0x7E8, "data": bytes([0x04, 0x71, 0x01, 0x02, 0x03, 0, 0, 0])})(),
            ]

        def send(self, msg):
            self.sent.append(msg)

        def recv(self, timeout):
            return self.replies.pop(0) if self.replies else None

    from diagauto.isotp import IsoTpSocket

    client = UdsClient(IsoTpSocket(Bus(), timeout=0.1))
    response = client.routine(0x01, 0x0203)
    assert response[0] == 0x71
