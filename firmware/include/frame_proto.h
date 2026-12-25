#pragma once
#include <Arduino.h>

// Trama binaria: SOF(2)=AA 55, VER, TYPE, FLAGS, SEQ, LEN(2 LE), PAYLOAD, CRC-16/CCITT
static const uint8_t FRAME_SOF0 = 0xAA;
static const uint8_t FRAME_SOF1 = 0x55;
static const uint8_t FRAME_VER = 0x01;

enum FrameType : uint8_t {
  FRAME_CMD = 0x01,
  FRAME_RESP = 0x02,
  FRAME_EVENT = 0x03,
  FRAME_ERROR = 0x04,
};

uint16_t crc16_ccitt(const uint8_t *data, size_t len);
size_t frame_encode(uint8_t type, uint8_t flags, uint8_t seq, const uint8_t *payload, uint16_t len, uint8_t *out, size_t out_max);
bool frame_decode(const uint8_t *in, size_t in_len, uint8_t &type, uint8_t &flags, uint8_t &seq, const uint8_t *&payload, uint16_t &len);
