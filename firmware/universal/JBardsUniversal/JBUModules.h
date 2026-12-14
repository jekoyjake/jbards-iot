/*
 * JBards IoT universal firmware: every add-on module, by its "type" key
 * (the same keys as the app's catalog: jbards-iot/src/app/core/modules-catalog.ts).
 */
#pragma once
#include "JBUCore.h"
#include "JBUDisplays.h"
#include "JBUSensors.h"
#include "JBUSerial.h"
#include "JBURadio.h"
#include "JBUMotors.h"
#include "JBUCamera.h"

Module* makeModule(const char* t) {
  if (!strcmp(t, "lcd")) return new LcdModule();
  if (!strcmp(t, "oled")) return new OledModule();
  if (!strcmp(t, "tm1637")) return new Tm1637Module();
  if (!strcmp(t, "max7219")) return new Max7219Module();
  if (!strcmp(t, "bme280")) return new Bme280Module();
  if (!strcmp(t, "aht20")) return new Aht20Module();
  if (!strcmp(t, "sht31")) return new Sht31Module();
  if (!strcmp(t, "mhz19")) return new MhZ19Module();
  if (!strcmp(t, "max6675")) return new Max6675Module();
  if (!strcmp(t, "bh1750")) return new Bh1750Module();
  if (!strcmp(t, "hcsr04")) return new HcSr04Module();
  if (!strcmp(t, "mpu6050")) return new Mpu6050Module();
  if (!strcmp(t, "gps")) return new GpsModule();
  if (!strcmp(t, "ds3231")) return new Ds3231Module();
  if (!strcmp(t, "ina219")) return new Ina219Module();
  if (!strcmp(t, "pzem")) return new PzemModule();
  if (!strcmp(t, "hx711")) return new Hx711Module();
  if (!strcmp(t, "ads1115")) return new Ads1115Module();
  if (!strcmp(t, "flow")) return new FlowModule();
  if (!strcmp(t, "rc522")) return new Rc522Module();
  if (!strcmp(t, "keypad")) return new KeypadModule();
  if (!strcmp(t, "ir_rx")) return new IrRxModule();
  if (!strcmp(t, "rf433_rx")) return new Rf433RxModule();
  if (!strcmp(t, "ws2812")) return new Ws2812Module();
  if (!strcmp(t, "buzzer")) return new BuzzerModule();
  if (!strcmp(t, "stepper")) return new StepperModule();
  if (!strcmp(t, "dfplayer")) return new DfPlayerModule();
  if (!strcmp(t, "ir_tx")) return new IrTxModule();
  if (!strcmp(t, "rf433_tx")) return new Rf433TxModule();
  if (!strcmp(t, "gsm")) { GsmModule* g = new GsmModule(); if (!gsmMod) gsmMod = g; return g; }
  if (!strcmp(t, "sdcard")) return new SdModule();
  if (!strcmp(t, "espnow")) return new EspNowModule();
  if (!strcmp(t, "lora")) return new LoraModule();
  if (!strcmp(t, "nrf24")) return new Nrf24Module();
  if (!strcmp(t, "drive")) return new DriveModule();
  if (!strcmp(t, "camera")) return new CameraModule();
  if (!strcmp(t, "custom_uart")) return new CustomUartModule();
  if (!strcmp(t, "custom_i2c")) return new CustomI2cModule();
  if (!strcmp(t, "custom_spi")) return new CustomSpiModule();
  return nullptr;
}
