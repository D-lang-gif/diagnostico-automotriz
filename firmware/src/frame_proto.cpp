#include "frame_proto.h"

uint16_t crc16_ccitt(const uint8_t *data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= (uint16_t)data[i] << 8;
    for (int b = 0; b < 8; b++) {
      if (crc & 0x8000) crc = (crc << 1) ^ 0x1021;
      else crc <<= 1;
    }
  }
  return crc;
}

size_t frame_encode(uint8_t type, uint8_t flags, uint8_t seq, const uint8_t *payload, uint16_t len, uint8_t *out, size_t out_max) {
  size_t total = 2 + 1 + 1 + 1 + 1 + 2 + len + 2;
  if (total > out_max) return 0;
  size_t i = 0;
  out[i++] = FRAME_SOF0;
  out[i++] = FRAME_SOF1;
  out[i++] = FRAME_VER;
  out[i++] = type;
  out[i++] = flags;
  out[i++] = seq;
  out[i++] = (uint8_t)(len & 0xFF);
  out[i++] = (uint8_t)(len >> 8);
  for (uint16_t n = 0; n < len; n++) out[i++] = payload[n];
  uint16_t crc = crc16_ccitt(out + 2, 6 + len);
  out[i++] = (uint8_t)(crc & 0xFF);
  out[i++] = (uint8_t)(crc >> 8);
  return i;
}

bool frame_decode(const uint8_t *in, size_t in_len, uint8_t &type, uint8_t &flags, uint8_t &seq, const uint8_t *&payload, uint16_t &len) {
  if (in_len < 10) return false;
  if (in[0] != FRAME_SOF0 || in[1] != FRAME_SOF1 || in[2] != FRAME_VER) return false;
  type = in[3];
  flags = in[4];
  seq = in[5];
  len = (uint16_t)in[6] | ((uint16_t)in[7] << 8);
  if (in_len < (size_t)(10 + len)) return false;
  payload = in + 8;
  uint16_t expect = (uint16_t)in[8 + len] | ((uint16_t)in[9 + len] << 8);
  uint16_t got = crc16_ccitt(in + 2, 6 + len);
  return expect == got;
}
