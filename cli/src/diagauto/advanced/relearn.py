from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class TimedStep:
    name: str
    ignition: str
    seconds: int


def gm_relearn_steps(kind: str) -> list[TimedStep]:
    if kind == "10":
        return [TimedStep("Ciclo único de 10 minutos", "on", 600)]
    if kind != "30":
        raise ValueError("El reaprendizaje GM documentado es de 10 o 30 minutos")
    steps: list[TimedStep] = []
    for index in range(1, 4):
        steps.append(TimedStep(f"Ciclo {index}: ignición ON 10 minutos", "on", 600))
        if index < 3:
            steps.append(TimedStep(f"Ciclo {index}: ignición OFF", "off", 10))
    return steps


def ford_spare_key_steps() -> list[TimedStep]:
    """Alta de llave de repuesto cuando ya hay dos llaves programadas.

    Los tiempos son el procedimiento publicado más común. El manual del año-modelo manda.
    """
    return [
        TimedStep("Llave programada 1: ignición ON", "on", 3),
        TimedStep("Llave programada 1: ignición OFF", "off", 1),
        TimedStep("Insertar llave programada 2 antes de 5 s y poner ON", "on", 3),
        TimedStep("Llave programada 2: ignición OFF", "off", 1),
        TimedStep("Insertar llave nueva antes de 10 s y poner ON", "on", 3),
    ]


class RelearnClock:
    def __init__(self, steps: list[TimedStep], accelerate: bool = False):
        self.steps = steps
        self.accelerate = accelerate
        self.index = 0
        self.elapsed = 0

    def current(self) -> TimedStep | None:
        if self.index >= len(self.steps):
            return None
        return self.steps[self.index]

    def tick(self, seconds: int) -> TimedStep | None:
        step = self.current()
        if step is None:
            return None
        self.elapsed += seconds
        needed = 1 if self.accelerate else step.seconds
        if self.elapsed >= needed:
            self.index += 1
            self.elapsed = 0
        return self.current()

    @property
    def done(self) -> bool:
        return self.index >= len(self.steps)
