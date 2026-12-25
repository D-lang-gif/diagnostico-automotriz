#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include "driver/twai.h"
#include "frame_proto.h"

#if defined(CONFIG_BT_CLASSIC_ENABLED) || defined(SOC_BT_CLASSIC_SUPPORTED)
#include <BluetoothSerial.h>
static BluetoothSerial SerialBT;
static bool spp_ready = false;
#endif

// Puente ELM327 sobre USB serial, BLE y SPP cuando el chip lo soporta.
// CAN: TWAI. Transceptor externo SN65HVD230 o TJA1051.
// Pines por defecto: TX GPIO5, RX GPIO4. Ajusta según el cableado.

static const gpio_num_t CAN_TX = GPIO_NUM_5;
static const gpio_num_t CAN_RX = GPIO_NUM_4;
static const uint32_t OBD_REQ_ID = 0x7DF;
static const uint32_t OBD_RSP_ID = 0x7E8;

static bool echo_on = true;
static bool headers_on = false;
static bool spaces_on = true;
static bool linefeeds_on = true;
static uint8_t proto = 0; // 0 = auto, 6 = ISO 15765-4 11/500
static String usb_line;
static String ble_line;
static bool binary_mode = false;

#define BLE_SERVICE_UUID "0000ffe0-0000-1000-8000-00805f9b34fb"
#define BLE_CHAR_UUID "0000ffe1-0000-1000-8000-00805f9b34fb"

static BLECharacteristic *ble_char = nullptr;
static bool ble_connected = false;

class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { ble_connected = true; }
  void onDisconnect(BLEServer *server) override {
    ble_connected = false;
    server->startAdvertising();
  }
};

static void reply_all(const String &text);
static String handle_command(const String &raw);

class CharCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *characteristic) override {
    String value = characteristic->getValue().c_str();
    for (size_t i = 0; i < value.length(); i++) {
      char c = value[i];
      if (c == '\r' || c == '\n') {
        if (ble_line.length()) {
          reply_all(handle_command(ble_line));
          ble_line = "";
        }
      } else {
        ble_line += c;
      }
    }
  }
};

static bool can_begin() {
  twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT(CAN_TX, CAN_RX, TWAI_MODE_NORMAL);
  twai_timing_config_t t = TWAI_TIMING_CONFIG_500KBITS();
  twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  if (twai_driver_install(&g, &t, &f) != ESP_OK) return false;
  return twai_start() == ESP_OK;
}

static bool can_request(const uint8_t *payload, uint8_t len, uint8_t *resp, uint8_t &resp_len, uint32_t &resp_id) {
  twai_message_t tx = {};
  tx.identifier = OBD_REQ_ID;
  tx.data_length_code = 8;
  tx.data[0] = len;
  for (uint8_t i = 0; i < len && i < 7; i++) tx.data[i + 1] = payload[i];
  if (twai_transmit(&tx, pdMS_TO_TICKS(100)) != ESP_OK) return false;

  uint32_t start = millis();
  uint8_t collected[64];
  uint8_t collected_len = 0;
  uint16_t expect = 0;
  bool multi = false;
  resp_id = 0;

  while (millis() - start < 200) {
    twai_message_t rx;
    if (twai_receive(&rx, pdMS_TO_TICKS(20)) != ESP_OK) continue;
    if (rx.identifier < 0x7E8 || rx.identifier > 0x7EF) continue;
    resp_id = rx.identifier;
    uint8_t pci = rx.data[0] >> 4;
    if (pci == 0) {
      resp_len = rx.data[0] & 0x0F;
      memcpy(resp, &rx.data[1], resp_len);
      return true;
    }
    if (pci == 1) {
      multi = true;
      expect = ((rx.data[0] & 0x0F) << 8) | rx.data[1];
      collected_len = 0;
      for (int i = 2; i < rx.data_length_code; i++) collected[collected_len++] = rx.data[i];
      twai_message_t fc = {};
      fc.identifier = 0x7E0;
      fc.data_length_code = 8;
      fc.data[0] = 0x30;
      twai_transmit(&fc, pdMS_TO_TICKS(50));
      continue;
    }
    if (pci == 2 && multi) {
      for (int i = 1; i < rx.data_length_code && collected_len < sizeof(collected); i++) {
        collected[collected_len++] = rx.data[i];
      }
      if (collected_len >= expect) {
        resp_len = expect;
        memcpy(resp, collected, resp_len);
        return true;
      }
    }
  }
  return false;
}

static String hex_byte(uint8_t b) {
  const char *digits = "0123456789ABCDEF";
  String s;
  s += digits[b >> 4];
  s += digits[b & 0x0F];
  return s;
}

static String format_obd(uint32_t id, const uint8_t *data, uint8_t len) {
  String out;
  if (headers_on) {
    out += String(id, HEX);
    out.toUpperCase();
    if (spaces_on) out += " ";
    out += hex_byte(len);
    if (spaces_on) out += " ";
  }
  for (uint8_t i = 0; i < len; i++) {
    out += hex_byte(data[i]);
    if (spaces_on && i + 1 < len) out += " ";
  }
  out.toUpperCase();
  return out;
}

static bool parse_hex_cmd(const String &cmd, uint8_t *out, uint8_t &len) {
  String hex = cmd;
  hex.replace(" ", "");
  if (hex.length() < 2 || hex.length() > 14 || (hex.length() % 2)) return false;
  len = hex.length() / 2;
  for (uint8_t i = 0; i < len; i++) {
    char buf[3] = {hex[i * 2], hex[i * 2 + 1], 0};
    char *end = nullptr;
    long v = strtol(buf, &end, 16);
    if (end == buf) return false;
    out[i] = (uint8_t)v;
  }
  return true;
}

static String handle_command(const String &raw) {
  String cmd = raw;
  cmd.trim();
  cmd.toUpperCase();
  String prefix = echo_on ? (cmd + "\r") : "";
  if (linefeeds_on && echo_on) prefix = cmd + "\r\n";

  auto done = [&](const String &body) {
    String nl = linefeeds_on ? "\r\n" : "\r";
    return prefix + body + nl + ">";
  };

  if (cmd == "ATZ" || cmd == "ATWS") {
    echo_on = true;
    headers_on = false;
    spaces_on = true;
    linefeeds_on = true;
    proto = 0;
    binary_mode = false;
    return done("ELM327 v1.5 RMV");
  }
  if (cmd == "ATI") return done("ELM327 v1.5 RMV");
  if (cmd == "ATE0") { echo_on = false; return done("OK"); }
  if (cmd == "ATE1") { echo_on = true; return done("OK"); }
  if (cmd == "ATL0") { linefeeds_on = false; return done("OK"); }
  if (cmd == "ATL1") { linefeeds_on = true; return done("OK"); }
  if (cmd == "ATS0") { spaces_on = false; return done("OK"); }
  if (cmd == "ATS1") { spaces_on = true; return done("OK"); }
  if (cmd == "ATH0") { headers_on = false; return done("OK"); }
  if (cmd == "ATH1") { headers_on = true; return done("OK"); }
  if (cmd == "ATSP0") { proto = 0; return done("OK"); }
  if (cmd == "ATSP6") { proto = 6; return done("OK"); }
  if (cmd == "ATDPN") return done(proto == 0 ? "A6" : "6");
  if (cmd == "ATDP") return done("ISO 15765-4 (CAN 11/500)");
  if (cmd == "ATRV") return done("NO DATA"); // sin divisor de voltaje cableado; no se inventa una lectura
  if (cmd == "ATBIN") { binary_mode = true; return done("OK"); }

  uint8_t req[7];
  uint8_t req_len = 0;
  if (!parse_hex_cmd(cmd, req, req_len)) return done("?");

  uint8_t resp[64];
  uint8_t resp_len = 0;
  uint32_t resp_id = 0;
  if (!can_request(req, req_len, resp, resp_len, resp_id)) return done("NO DATA");
  return done(format_obd(resp_id ? resp_id : OBD_RSP_ID, resp, resp_len));
}

static void reply_all(const String &text) {
  Serial.print(text);
#if defined(CONFIG_BT_CLASSIC_ENABLED) || defined(SOC_BT_CLASSIC_SUPPORTED)
  if (spp_ready) SerialBT.print(text);
#endif
  if (ble_connected && ble_char) {
    ble_char->setValue(text.c_str());
    ble_char->notify();
  }
}

static void setup_ble() {
  BLEDevice::init("RMV-OBD");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCB());
  BLEService *service = server->createService(BLE_SERVICE_UUID);
  ble_char = service->createCharacteristic(
      BLE_CHAR_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_WRITE_NR);
  ble_char->addDescriptor(new BLE2902());
  ble_char->setCallbacks(new CharCB());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SERVICE_UUID);
  adv->start();
}

void setup() {
  Serial.begin(115200);
  can_begin();
  setup_ble();
#if defined(CONFIG_BT_CLASSIC_ENABLED) || defined(SOC_BT_CLASSIC_SUPPORTED)
  spp_ready = SerialBT.begin("RMV-OBD-SPP");
#endif
  Serial.print("\r\nELM327 v1.5 RMV\r\n>");
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (binary_mode) {
      // El modo binario se documenta en docs/protocolo.md. El puente ASCII sigue siendo el predeterminado.
      continue;
    }
    if (c == '\r' || c == '\n') {
      if (usb_line.length()) {
        reply_all(handle_command(usb_line));
        usb_line = "";
      }
    } else {
      usb_line += c;
    }
  }
#if defined(CONFIG_BT_CLASSIC_ENABLED) || defined(SOC_BT_CLASSIC_SUPPORTED)
  while (spp_ready && SerialBT.available()) {
    char c = (char)SerialBT.read();
    static String spp_line;
    if (c == '\r' || c == '\n') {
      if (spp_line.length()) {
        reply_all(handle_command(spp_line));
        spp_line = "";
      }
    } else {
      spp_line += c;
    }
  }
#endif
}
