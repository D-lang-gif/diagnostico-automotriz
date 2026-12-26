export interface TimedStep {
  name: string;
  ignition: "on" | "off";
  seconds: number;
}

export function gmRelearnSteps(kind: "10" | "30"): TimedStep[] {
  if (kind === "10") return [{ name: "Ciclo único de 10 minutos", ignition: "on", seconds: 600 }];
  const steps: TimedStep[] = [];
  for (let index = 1; index <= 3; index++) {
    steps.push({ name: `Ciclo ${index}: ignición ON 10 minutos`, ignition: "on", seconds: 600 });
    if (index < 3) steps.push({ name: `Ciclo ${index}: ignición OFF`, ignition: "off", seconds: 10 });
  }
  return steps;
}

export function fordSpareKeySteps(): TimedStep[] {
  return [
    { name: "Llave programada 1: ignición ON", ignition: "on", seconds: 3 },
    { name: "Llave programada 1: ignición OFF", ignition: "off", seconds: 1 },
    { name: "Insertar llave programada 2 antes de 5 s y poner ON", ignition: "on", seconds: 3 },
    { name: "Llave programada 2: ignición OFF", ignition: "off", seconds: 1 },
    { name: "Insertar llave nueva antes de 10 s y poner ON", ignition: "on", seconds: 3 },
  ];
}

export class RelearnClock {
  index = 0;
  elapsed = 0;
  constructor(
    readonly steps: TimedStep[],
    readonly accelerate = false,
  ) {}

  current(): TimedStep | null {
    return this.steps[this.index] ?? null;
  }

  tick(seconds: number): TimedStep | null {
    const step = this.current();
    if (!step) return null;
    this.elapsed += seconds;
    const needed = this.accelerate ? 1 : step.seconds;
    if (this.elapsed >= needed) {
      this.index += 1;
      this.elapsed = 0;
    }
    return this.current();
  }

  get done(): boolean {
    return this.index >= this.steps.length;
  }
}
