/*
 * JBards IoT universal firmware: camera module (ESP32-CAM and other ESP32 / ESP32-S3 camera boards).
 *
 *   - Photo: when the app's "Take photo" datastream is written, from a Logic block ("Take photo"),
 *     or from an Automation that sets that datastream. The JPEG goes to the server
 *     (device-api /photo), which keeps it 1 day on Free and 30 days on Pro.
 *   - Live view: while the app's camera widget is open it keeps the "Live view" datastream
 *     fresh; the board then sends a picture about twice a second, for up to 45 s after the
 *     last refresh (so a closed phone never leaves it streaming).
 *
 * Runs in its own task: an upload takes a second or two and must not hold up other modules.
 */
#pragma once
#include "JBUCore.h"
#include <JBardsIoT.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

extern JBardsIoT jb;

/** GPIOs taken by the camera (set when a camera module is configured), so nothing else grabs them. */
uint64_t cameraPins = 0;
bool cameraPin(int g) { return g >= 0 && g < 64 && (cameraPins >> g) & 1; }

#if __has_include("esp_camera.h") && (defined(CONFIG_IDF_TARGET_ESP32) || defined(CONFIG_IDF_TARGET_ESP32S3))
#include "esp_camera.h"
#define JBU_HAS_CAMERA 1
#else
#define JBU_HAS_CAMERA 0
#endif

class CameraModule : public Module {
#if JBU_HAS_CAMERA
  struct CamPins { const char* key; int pwdn, reset, xclk, sda, scl, d7, d6, d5, d4, d3, d2, d1, d0, vsync, href, pclk; bool s3; };
  // d7..d0 = the board's Y9..Y2
  static const CamPins* board(const char* k) {
    static const CamPins B[] = {
      {"aithinker", 32, -1, 0, 26, 27, 35, 34, 39, 36, 21, 19, 18, 5, 25, 23, 22, false},
      {"wrover", -1, -1, 21, 26, 27, 35, 34, 39, 36, 19, 18, 5, 4, 25, 23, 22, false},
      {"s3eye", -1, -1, 15, 4, 5, 16, 17, 18, 12, 10, 8, 9, 11, 6, 7, 13, true},     // ESP32-S3-EYE, Freenove ESP32-S3 CAM
      {"xiaos3", -1, -1, 10, 40, 39, 48, 11, 12, 14, 16, 18, 17, 15, 38, 47, 13, true},
    };
    for (auto& b : B) if (!strcmp(b.key, k)) return &b;
    return nullptr;
  }
  const CamPins* pins = nullptr;
  framesize_t size = FRAMESIZE_VGA;
  int quality = 12;
  bool flip = false, mirror = false;
  WiFiClientSecure* tls = nullptr;
  uint32_t liveUntil = 0, nextLive = 0;
  uint32_t fails = 0;

  static framesize_t sizeOf(const char* s) {
    if (!strcmp(s, "qvga")) return FRAMESIZE_QVGA;
    if (!strcmp(s, "svga")) return FRAMESIZE_SVGA;
    if (!strcmp(s, "xga")) return FRAMESIZE_XGA;
    if (!strcmp(s, "hd")) return FRAMESIZE_HD;
    if (!strcmp(s, "uxga")) return FRAMESIZE_UXGA;
    return FRAMESIZE_VGA;
  }

  /** Sends one JPEG. kind: "photo" or "live". Returns the HTTP status (or a negative error). */
  int upload(const uint8_t* buf, size_t len, const char* kind, const char* why) {
    const String& tok = jb.deviceToken();
    if (!tok.length() || WiFi.status() != WL_CONNECTED) return -1;
    if (!tls) {
      tls = new WiFiClientSecure();
      tls->setInsecure();
      tls->setHandshakeTimeout(15);
    }
    HTTPClient http;
    http.setReuse(true);
    http.setTimeout(15000);
    http.setConnectTimeout(8000);
    String url = jb.serverUrl() + "/functions/v1/device-api/photo?kind=" + kind;
    if (why && *why) url += String("&why=") + why;
    http.begin(*tls, url);
    http.addHeader("Content-Type", "image/jpeg");
    http.addHeader("x-device-token", tok);
    const String& key = jb.publicKey();
    if (key.length()) {
      http.addHeader("apikey", key);
      if (!key.startsWith("sb_")) http.addHeader("Authorization", "Bearer " + key);
    }
    int code = http.POST((uint8_t*)buf, len);
    if (code != 200) {
      String body = code > 0 ? http.getString() : http.errorToString(code);
      log("%s not sent: HTTP %d %s", kind, code, body.c_str());
      http.end();
      tls->stop();
      return code;
    }
    http.end();
    return code;
  }

  /** Takes a picture and sends it. */
  void shoot(const char* kind, const char* why) {
    camera_fb_t* fb = esp_camera_fb_get();
    if (!strcmp(kind, "photo") && fb) {   // the first frame can be old (taken before the request): take a fresh one
      esp_camera_fb_return(fb);
      fb = esp_camera_fb_get();
    }
    if (!fb) { log("couldn't take a picture"); fails++; return; }
    int code = upload(fb->buf, fb->len, kind, why);
    size_t len = fb->len;
    esp_camera_fb_return(fb);
    if (!strcmp(kind, "photo")) {
      if (code == 200) say("photo sent");
      else if (code == 429) say("photo limit reached");
      else say("photo failed");
      if (code == 200) log("photo sent (%u KB)", (unsigned)(len / 1024));
    }
    if (code == 401) liveUntil = 0;
  }
#endif

 public:
  bool ownTask() const override { return true; }
  uint32_t stackSize() const override { return 12288; }

  bool configure(JsonObjectConst j) override {
#if JBU_HAS_CAMERA
    pins = board(j["opt"]["board"] | "aithinker");
    if (!pins) { log("unknown camera board"); return false; }
#if defined(CONFIG_IDF_TARGET_ESP32S3)
    if (!pins->s3) { log("this camera board needs an ESP32 (not an ESP32-S3)"); return false; }
#else
    if (pins->s3) { log("this camera board needs an ESP32-S3"); return false; }
#endif
    size = sizeOf(j["opt"]["size"] | "vga");
    quality = constrain((int)(j["opt"]["quality"] | 12), 6, 40);
    flip = j["opt"]["flip"] | false;
    mirror = j["opt"]["mirror"] | false;
    for (int g : {pins->pwdn, pins->reset, pins->xclk, pins->sda, pins->scl, pins->d7, pins->d6, pins->d5, pins->d4, pins->d3, pins->d2, pins->d1, pins->d0, pins->vsync, pins->href, pins->pclk})
      if (g >= 0) cameraPins |= 1ULL << g;
    return true;
#else
    log("this chip has no camera support (use an ESP32 or ESP32-S3 camera board)");
    return false;
#endif
  }

  void begin() override {
#if JBU_HAS_CAMERA
    camera_config_t c = {};
    c.pin_pwdn = pins->pwdn; c.pin_reset = pins->reset; c.pin_xclk = pins->xclk;
    c.pin_sccb_sda = pins->sda; c.pin_sccb_scl = pins->scl;
    c.pin_d7 = pins->d7; c.pin_d6 = pins->d6; c.pin_d5 = pins->d5; c.pin_d4 = pins->d4;
    c.pin_d3 = pins->d3; c.pin_d2 = pins->d2; c.pin_d1 = pins->d1; c.pin_d0 = pins->d0;
    c.pin_vsync = pins->vsync; c.pin_href = pins->href; c.pin_pclk = pins->pclk;
    c.xclk_freq_hz = 20000000;
    c.ledc_timer = LEDC_TIMER_1;
    c.ledc_channel = LEDC_CHANNEL_7;
    c.pixel_format = PIXFORMAT_JPEG;
    c.grab_mode = CAMERA_GRAB_LATEST;
    if (psramFound()) {
      c.frame_size = size;
      c.jpeg_quality = quality;
      c.fb_count = 2;
      c.fb_location = CAMERA_FB_IN_PSRAM;
    } else {
      // No PSRAM: small pictures only.
      if (size > FRAMESIZE_VGA) { log("no PSRAM on this board: pictures are limited to 640x480"); size = FRAMESIZE_VGA; }
      c.frame_size = size;
      c.jpeg_quality = max(quality, 15);
      c.fb_count = 1;
      c.fb_location = CAMERA_FB_IN_DRAM;
    }
    esp_err_t err = esp_camera_init(&c);
    if (err != ESP_OK) {
      log("camera not found (error 0x%x): check the camera board type and its ribbon cable", (unsigned)err);
      say("camera not found");
      return;
    }
    sensor_t* s = esp_camera_sensor_get();
    if (s) {
      s->set_vflip(s, flip);
      s->set_hmirror(s, mirror);
    }
    ok = true;
    log("camera ready%s", psramFound() ? "" : " (no PSRAM)");
#endif
  }

  void tick(uint32_t now) override {
#if JBU_HAS_CAMERA
    if (!ok || !liveUntil) return;
    if ((int32_t)(now - liveUntil) >= 0) { liveUntil = 0; log("live view stopped"); return; }
    if ((int32_t)(now - nextLive) < 0) return;
    nextLive = now + 450;
    shoot("live", nullptr);
#endif
  }

  void command(const ModCmd& c) override {
#if JBU_HAS_CAMERA
    if (!ok) return;
    if (!strcmp(c.cmd, "photo")) shoot("photo", "logic");
#endif
  }

  void onInput(const char* key, const char* value) override {
#if JBU_HAS_CAMERA
    float x = atof(value);
    if (!strcmp(key, "shot")) {
      if (inputIsOld) return;   // the stored value after a restart, not a new request
      if (ok && *value) shoot("photo", "app");
    } else if (!strcmp(key, "live")) {
      if (inputIsOld) return;
      if (x != 0) {
        if (!liveUntil) log("live view started");
        liveUntil = millis() + 45000;
        if (!liveUntil) liveUntil = 1;
      } else liveUntil = 0;
    }
#endif
  }
};
