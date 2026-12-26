from diagauto.isotp import IsoTpSocket
from diagauto.uds import UdsClient


class FakeMsg:
    def __init__(self, arbitration_id, data):
        self.arbitration_id = arbitration_id
        self.data = data


class FakeBus:
    def __init__(self, replies):
        self.replies = list(replies)
        self.sent = []

    def send(self, msg):
        self.sent.append(msg)

    def recv(self, timeout):
        if not self.replies:
            return None
        return self.replies.pop(0)


def test_uds_read_vin_did():
    # 62 F1 90 + "1D4" split across frames is unnecessary; single frame is enough for the unit test.
    reply = FakeMsg(0x7E8, bytes([0x06, 0x62, 0xF1, 0x90, 0x31, 0x44, 0x34, 0x00]))
    bus = FakeBus([reply])
    client = UdsClient(IsoTpSocket(bus, 0x7E0, 0x7E8, timeout=0.1))
    data = client.read_data_by_id(0xF190)
    assert data.startswith(b"1D4")
    assert bus.sent[0].data[1] == 0x22


def test_uds_waits_after_response_pending():
    pending = FakeMsg(0x7E8, bytes([0x03, 0x7F, 0x22, 0x78, 0, 0, 0, 0]))
    done = FakeMsg(0x7E8, bytes([0x06, 0x62, 0xF1, 0x90, 0x31, 0x44, 0x34, 0x00]))
    bus = FakeBus([pending, done])
    client = UdsClient(IsoTpSocket(bus, 0x7E0, 0x7E8, timeout=0.1))
    data = client.read_data_by_id(0xF190)
    assert data.startswith(b"1D4")
    assert len(bus.sent) == 1
