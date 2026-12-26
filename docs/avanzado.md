# Funciones avanzadas

Módulo para Ford, Chevrolet/GM y Nissan. No sustituye FDRS, SPS2/ACDelco TDS ni NERS/CONSULT.

La herramienta no calcula seed-key, PIN, outcode ni incode. Esos algoritmos son propietarios o licenciados. El proveedor de seed-key rechaza la operación y muestra el sistema OEM que corresponde.

## Matriz

| Marca | Función | Sin suscripción | Requiere |
| --- | --- | --- | --- |
| Ford | Alta de llave de repuesto con dos llaves ya programadas | Guiado temporizado | Confirmar tiempos en el manual del año-modelo |
| Ford | PIN / outcode-incode PATS | No | Ford Security / FDRS o algoritmo licenciado |
| Ford | Todas las llaves perdidas | No | FDRS y gateway |
| Ford | Adaptación 6R/10R y solenoides | No | FDRS. No se envía un ID de rutina inventado |
| Ford | Codificación de módulos | No | Procedimiento de servicio y FDRS |
| Ford | Reprogramación | Máquina UDS y J2534 | Archivo OEM del usuario y seed-key FDRS |
| GM | Reaprendizaje 10 o 30 minutos | Guiado temporizado | Que el vehículo soporte ese procedimiento |
| GM | PIN e alta de llave nueva | No | SPS2 + ACDelco TDS |
| GM | Fast learn de transmisión | No | GDS2 / SPS |
| GM | Codificación y matching | No | SPS2 |
| GM | Reprogramación | Máquina UDS y J2534 | Archivo OEM y seed-key SPS |
| Nissan | PIN NATS y registro de llave | No | NERS / CONSULT y gateway seguro |
| Nissan | Contador de deterioro CVT y conform | No | CONSULT. El comando depende del modelo |
| Nissan | Codificación | No | CONSULT |
| Nissan | Reprogramación | Máquina UDS y J2534 | Archivo OEM, seed-key y gateway |

## Qué sí está implementado

- Servicios UDS: 0x10, 0x27, 0x31, 0x22, 0x2E, 0x34, 0x36, 0x37, con espera de NRC 0x78.
- Reloj de reaprendizaje GM 10/30 minutos y secuencia Ford de llave de repuesto.
- Máquina de reprogramación que exige archivo del usuario, rol autorizado, motor apagado, mantenedor, confirmación y voltaje de al menos 12.5 V.
- Carga de biblioteca SAE J2534 en el CLI. Sin driver instalado, la apertura falla de forma explícita.
- Simulador por marca, etiquetado. Su seed-key de laboratorio no es un algoritmo Ford, GM ni Nissan.

## Qué no hace

- No lee ni calcula PIN.
- No incluye calibraciones.
- No inventa identificadores de rutina de transmisión o CVT.
- Un ELM327 no es una interfaz de reprogramación. Hace falta J2534 o SocketCAN.
- El firmware ESP32 no reprograma módulos.

## Seguridad

- Escritura y reprogramación apagadas hasta activar el rol autorizado en Ajustes.
- Reprogramar puede inutilizar el módulo.
- Si el voltaje baja de 12.5 V, se aborta.
- Cada operación avanzada queda en el registro de la sesión.
- El borrado de DTC sigue exigiendo confirmación aparte.

## CLI

```bash
diagauto advanced matrix
diagauto advanced gm --procedure gm-relearn-30
diagauto advanced gm --procedure gm-pin
diagauto advanced ford --procedure ford-pats-spare --simulate --accelerate
```
