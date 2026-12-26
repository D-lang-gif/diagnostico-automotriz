# Cableado OBD-II a transceptor CAN

Conector OBD-II del vehículo, vista frontal del lado del vehículo:

| Pin | Señal |
| --- | --- |
| 4 | Tierra de chasis |
| 5 | Tierra de señal |
| 6 | CAN High |
| 14 | CAN Low |
| 16 | +12 V batería |

## ESP32 + SN65HVD230 o TJA1051

| Transceptor | ESP32 | OBD-II |
| --- | --- | --- |
| TXD / D | GPIO 5 (TWAI TX) | — |
| RXD / R | GPIO 4 (TWAI RX) | — |
| CANH | — | Pin 6 |
| CANL | — | Pin 14 |
| GND | GND | Pin 4 o 5 |
| VCC | 3.3 V (SN65HVD230) o según el módulo TJA1051 | — |

El pin 16 del OBD entrega 12 V. No lo conectes directo al ESP32. Usa un regulador de 12 V a 5 V o 3.3 V con protección contra inversión y picos.

Muchos vehículos necesitan terminación de 120 ohm solo si el adaptador queda en un extremo del bus. En el puerto OBD el vehículo ya suele tener la terminación de la red de diagnóstico.

## USB

El ESP32 de desarrollo expone USB-serial. En Android OTG el teléfono debe alimentar o aceptar el adaptador según el cable OTG.
