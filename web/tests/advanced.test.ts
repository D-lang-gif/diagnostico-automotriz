import { describe, expect, it } from "vitest";
import { UdsFlashSession } from "../src/advanced/flash";
import { fordSpareKeySteps, gmRelearnSteps, RelearnClock } from "../src/advanced/relearn";
import { assertFlashSafe } from "../src/advanced/safety";
import { SecurityDenied, SeedKeyProvider } from "../src/advanced/security";
import { BrandSimulatorUds } from "../src/advanced/simulator";

describe("funciones avanzadas", () => {
  it("rechaza seed-key propietario", () => {
    expect(() => new SeedKeyProvider("ford").computeKey(Uint8Array.of(1, 2))).toThrow(SecurityDenied);
  });

  it("temporiza el reaprendizaje GM de 30 minutos", () => {
    const steps = gmRelearnSteps("30");
    expect(steps.filter((s) => s.ignition === "on").map((s) => s.seconds)).toEqual([600, 600, 600]);
    const clock = new RelearnClock(steps);
    for (let i = 0; i < 600; i++) clock.tick(1);
    expect(clock.current()?.ignition).toBe("off");
  });

  it("describe la secuencia Ford de llave de repuesto", () => {
    expect(fordSpareKeySteps()).toHaveLength(5);
  });

  it("aborta reprogramación bajo 12.5 V", () => {
    expect(() =>
      assertFlashSafe({ engineOff: true, voltage: 12.1, maintainer: true, authorized: true, confirmed: true }),
    ).toThrow(/12.5/);
  });

  it("ejecuta la máquina UDS de reprogramación en el simulador", async () => {
    const session = new UdsFlashSession(new BrandSimulatorUds(), new SeedKeyProvider("gm", true));
    await session.run(Uint8Array.from({ length: 16 }, (_, i) => i), {
      engineOff: true,
      voltage: 12.8,
      maintainer: true,
      authorized: true,
      confirmed: true,
    });
    expect(session.state).toBe("done");
  });
});
