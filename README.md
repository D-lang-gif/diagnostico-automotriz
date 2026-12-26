# RMV Diagnóstico Automotriz

Sistema de diagnóstico OBD-II/UDS para Raúl. Interfaz y documentación en español de México.

No hay datos de vehículo inventados. Si no hay adaptador, la pantalla queda vacía. El modo simulador se marca como **MODO SIMULADOR**.

## Qué incluye

- [`web/`](web/): PWA instalable. Chrome o Edge con Web Serial y Web Bluetooth.
- [`mobile/`](mobile/): app Capacitor. Android: USB OTG, SPP, BLE y Wi-Fi TCP. iOS: BLE y Wi-Fi TCP.
- [`cli/`](cli/): CLI Python para Termux, Linux, macOS y Windows.
- [`firmware/`](firmware/): puente ESP32 ELM327 con CAN TWAI.
- [`docs/`](docs/): arquitectura, protocolo, cableado, seguridad e instalación.

## Probar hoy

1. PWA: abre el enlace publicado en Chrome. Instálala desde el menú del navegador.
2. Simulador: en Conexión, pulsa **Modo simulador**. El aviso naranja debe permanecer visible.
3. Adaptador real en el navegador: USB con Web Serial, o un clon BLE con Web Bluetooth.
4. APK Android: descarga `diagnostico-automotriz-debug.apk` de la release [`android-latest`](https://github.com/D-lang-gif/diagnostico-automotriz/releases/tag/android-latest) cuando el workflow de CI la publique.
5. iPhone: el proyecto iOS está en el repo. No hay IPA publicado. Hace falta Mac, Xcode y firma de Apple. iOS no soporta USB-serial genérico ni Bluetooth Classic SPP.

Safari e iOS no exponen Web Serial ni Web Bluetooth.

## Desarrollo

```bash
cd web && npm install && npm test && npm run build
cd ../cli && python3 -m pip install -e ".[dev]" && pytest
cd ../firmware && pio run
cd ../mobile && npm install && npm run sync
```

Más detalle:

- [Arquitectura](docs/arquitectura.md)
- [Protocolo](docs/protocolo.md)
- [Cableado](docs/cableado.md)
- [Seguridad](docs/seguridad.md)
- [Instalación y cómo compartir](docs/instalacion.md)
- [Termux](docs/termux.md)
- [Funciones avanzadas](docs/avanzado.md)
- [App móvil](docs/movil.md)
