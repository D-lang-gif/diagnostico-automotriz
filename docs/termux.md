# Termux en Android

Raúl desarrolla desde Termux. El CLI corre ahí; la PWA se usa en Chrome.

## Instalar

```bash
pkg update
pkg install python
pip install pyserial
cd cli
pip install -e .
```

`python-can` y SocketCAN no están disponibles en un teléfono sin kernel y adaptador CAN propios. En Termux usa un ELM327 serial.

## USB

Termux no abre `/dev/ttyUSB0` como Linux de escritorio. Opciones reales:

1. La app Android de este repositorio, con USB OTG y drivers CH340/CH341, FTDI, CP210x, PL2303 y CDC-ACM.
2. `termux-usb` con un descriptor USB, que exige un puente propio y no está integrado en este CLI.

```bash
pkg install termux-api
termux-usb -l
```

Sin un puente USB en espacio de usuario, el CLI no ve el adaptador.

## Bluetooth Classic SPP

Android empareja el ELM327, pero Termux no crea solo el puerto RFCOMM. En muchos equipos hace falta root para `rfcomm bind`. Sin root, usa:

- Chrome y Web Bluetooth, solo si el adaptador es BLE.
- La app Android, que abre SPP con el UUID `00001101-0000-1000-8000-00805F9B34FB`.

## Wi-Fi

Únete a la red del ELM327 (`192.168.0.10:35000` o `192.168.4.1:35000`). El navegador no puede abrir TCP. La app nativa sí.
