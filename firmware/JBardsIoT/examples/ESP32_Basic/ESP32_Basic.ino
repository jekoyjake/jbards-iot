#include <JBardsIoT.h>

JBardsIoT jb;   // WiFi and keys come from the phone setup (QR code)

void setup() {
  Serial.begin(115200);
  jb.begin();
}

void loop() {
  jb.run();   // keep this: it talks to JBards IoT

  static uint32_t last = 0;
  if (millis() - last > 5000) {   // every 5 seconds
    last = millis();
    jb.virtualWrite(V0, "Hello from ESP32");
  }
}