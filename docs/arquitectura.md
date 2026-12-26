# Arquitectura

El sistema tiene cuatro piezas que comparten el mismo dialecto ELM327 y las mismas fórmulas SAE J1979.

## Piezas

- `web/`: PWA estática. En Chrome o Edge habla con adaptadores por Web Serial y Web Bluetooth. En la app nativa usa el puente Capacitor.
- `mobile/`: envoltorio Capacitor. Android añade USB OTG, Bluetooth Classic SPP, BLE y Wi-Fi TCP. iOS añade BLE y Wi-Fi TCP.
- `cli/`: Python con pyserial y, en Linux, SocketCAN para ISO-TP y UDS básico.
- `firmware/`: ESP32 con TWAI que se presenta como ELM327 por USB, BLE y SPP cuando el chip lo permite.

## Flujo

1. El transporte entrega bytes.
2. El cliente ELM327 envía ATZ, ATE0, ATL0, ATS0, ATH1 y ATSP0.
3. `0100` fuerza la detección de protocolo.
4. La sesión lee VIN, PID soportados, DTC, monitores y freeze frame.
5. Cada comando queda en la bitácora de auditoría.

## Simulador

El simulador implementa el mismo transporte de bytes. La interfaz lo marca como **MODO SIMULADOR**. No se presenta como un vehículo.

## Operaciones peligrosas

El borrado de DTC exige confirmación explícita. Las pruebas de actuadores y los servicios UDS de control de entradas/salidas no están habilitados.
