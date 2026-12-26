from __future__ import annotations

import ctypes
import sys
from pathlib import Path


class J2534Error(RuntimeError):
    pass


class PassThru:
    """Carga una biblioteca SAE J2534 aportada por el driver del usuario."""

    def __init__(self, library: str):
        path = Path(library)
        if not path.exists():
            raise J2534Error(f"No está la biblioteca J2534: {library}")
        self.lib = ctypes.WinDLL(str(path)) if sys.platform == "win32" else ctypes.CDLL(str(path))
        for name in ("PassThruOpen", "PassThruClose", "PassThruConnect", "PassThruDisconnect", "PassThruReadMsgs", "PassThruWriteMsgs"):
            if not hasattr(self.lib, name):
                raise J2534Error(f"La biblioteca no exporta {name}")

    def open(self) -> int:
        device = ctypes.c_ulong()
        status = self.lib.PassThruOpen(None, ctypes.byref(device))
        if status != 0:
            raise J2534Error(f"PassThruOpen falló con estado {status}")
        return int(device.value)

    def close(self, device_id: int) -> None:
        self.lib.PassThruClose(ctypes.c_ulong(device_id))
