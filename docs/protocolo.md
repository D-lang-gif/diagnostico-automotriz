# Protocolo

## ELM327 ASCII

Comandos terminados en CR. La respuesta termina en el prompt `>`.

Secuencia de inicio:

1. `ATZ`
2. `ATE0`
3. `ATL0`
4. `ATS0`
5. `ATH1`
6. `ATSP0`
7. `0100` para detectar protocolo
8. `ATDPN` y `ATDP`

Servicios OBD usados:

| Servicio | Uso |
| --- | --- |
| 01 | Datos en vivo y PID soportados |
| 02 | Freeze frame |
| 03 | DTC almacenados |
| 04 | Borrar DTC |
| 07 | DTC pendientes |
| 09 02 | VIN |
| 0A | DTC permanentes |

## Trama binaria del firmware

| Campo | Tamaño | Valor |
| --- | --- | --- |
| SOF | 2 | `AA 55` |
| VER | 1 | `01` |
| TYPE | 1 | `01` comando, `02` respuesta, `03` evento, `04` error |
| FLAGS | 1 | reservado |
| SEQ | 1 | secuencia |
| LEN | 2 | longitud del payload, little endian |
| PAYLOAD | LEN | datos |
| CRC-16 | 2 | CRC-16/CCITT sobre VER..PAYLOAD, little endian |

El firmware arranca en modo ASCII ELM327. `ATBIN` selecciona el modo binario. El CRC se calcula con polinomio `0x1021` e inicialización `0xFFFF`.

## UDS sobre SocketCAN

El CLI usa ISO-TP con identificador de petición `0x7E0` y respuesta `0x7E8` por defecto.

| SID | Servicio |
| --- | --- |
| 0x10 | DiagnosticSessionControl |
| 0x22 | ReadDataByIdentifier |
| 0x19 | ReadDTCInformation |
| 0x14 | ClearDiagnosticInformation |
| 0x3E | TesterPresent |
