# Firmware ESP32

Puente ELM327 con TWAI. Ver `docs/cableado.md` y `docs/protocolo.md`.

Este firmware no reprograma módulos ni calcula seed-key. La reprogramación UDS/J2534 está en el CLI y exige un archivo de calibración del usuario.

```bash
cd firmware
pio run
```
