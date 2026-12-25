# Instalación y cómo compartir

## PWA

1. Abre el enlace publicado en Chrome o Edge.
2. Android: menú → Instalar aplicación o Agregar a la pantalla principal.
3. Escritorio: icono de instalación en la barra de direcciones.

La PWA funciona sin conexión para la interfaz ya cargada. Hablar con un adaptador sigue requiriendo el hardware.

Web Serial y Web Bluetooth: Chrome o Edge. Android Chrome admite ambos. Safari e iOS no.

## APK Android

Cuando CI termina en `main`, la release `android-latest` publica:

`https://github.com/D-lang-gif/diagnostico-automotriz/releases/download/android-latest/diagnostico-automotriz-debug.apk`

El APK va firmado con la clave de depuración. Sirve para pruebas. No es una publicación de Play Store.

En el teléfono: permite instalar apps de esa fuente, abre el enlace e instala.

## iOS

No hay IPA para descargar. Abre `mobile/ios` en una Mac con Xcode, firma el target y instálalo en el dispositivo.

## CLI

```bash
cd cli
python3 -m pip install -e .
diagauto --simulate init
diagauto --port /dev/ttyUSB0 vin
```

## Firmware

```bash
cd firmware
pio run -t upload
```
