from __future__ import annotations

import json
from importlib.resources import files

from .relearn import ford_spare_key_steps, gm_relearn_steps
from .security import OEM_MESSAGE


def load_matrix() -> dict:
    raw = files("diagauto.advanced").joinpath("capability-matrix.json").read_text(encoding="utf-8")
    return json.loads(raw)


def brand_plugin(brand: str) -> dict:
    matrix = load_matrix()
    if brand not in matrix["brands"]:
        raise KeyError(f"Marca no soportada: {brand}")
    plugin = matrix["brands"][brand]
    plugin = dict(plugin)
    plugin["oem_message"] = OEM_MESSAGE[brand]
    if brand == "gm":
        plugin["relearn"] = {"30": [step.__dict__ for step in gm_relearn_steps("30")], "10": [step.__dict__ for step in gm_relearn_steps("10")]}
    if brand == "ford":
        plugin["relearn"] = {"spare": [step.__dict__ for step in ford_spare_key_steps()]}
    return plugin
