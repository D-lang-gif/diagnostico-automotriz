# App móvil

La app usa el mismo código de `web/`. Capacitor lo empaqueta y el plugin `DiagTransport` abre el hardware.

## Android

Transportes:

- USB OTG con `usb-serial-for-android`: CH340/CH341, FTDI, CP210x, PL2303 y CDC-ACM.
- Bluetooth Classic SPP, UUID `00001101-0000-1000-8000-00805F9B34FB`. La mayoría de los clones ELM327 usan este perfil.
- BLE.
- Wi-Fi TCP. Host por defecto `192.168.0.10`, puerto `35000`. También se usan `192.168.4.1` y el puerto `23`.

Al conectar un USB, Android muestra el diálogo de permiso. El manifiesto declara `USB_DEVICE_ATTACHED`.

Compilar:

```bash
cd web && npm install && npm run build
cd ../mobile && npm install && npx cap sync android
cd android && ./gradlew assembleDebug
```

El APK de depuración queda en `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

## iOS

Transportes: BLE y Wi-Fi TCP.

Límites reales:

- Un iPhone no puede usar adaptadores USB-serial genéricos. Eso requiere accesorios MFi.
- Bluetooth Classic SPP no está disponible para apps de terceros en iOS.
- Generar un IPA requiere Mac, Xcode y firma de Apple. Este entorno no produce un IPA compartible.

```bash
cd mobile
npx cap sync ios
npx cap open ios
```

## Compartir

- PWA: el enlace publicado. En Android Chrome se puede instalar.
- APK: la release de GitHub `android-latest`.
- IPA: no se publica desde este flujo.
