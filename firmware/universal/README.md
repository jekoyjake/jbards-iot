# JBards IoT universal firmware

One ready-made program for every Wi-Fi ESP32 (ESP32, S2, S3, C3, C5, C6, C61).
Users install it from the browser and never write code:

1. **Install:** Projects → a project → Connect hardware → **Install JBards firmware** (Chrome or Edge, USB cable).
2. **WiFi + project:** join the board's `JBards-XXXX` WiFi on a phone and scan the setup QR code.
3. **Pins:** Projects → the project → **Hardware**. Pick what is wired to each GPIO and the datastream it uses.
   Boards download the setup during their next sync, save it, and restart once to apply it.

Supported pin uses: output (relay/LED), input (button/switch, pull-up/down, inverted),
analog input (raw / percent / millivolts), PWM dimmer (0–255), servo (0–180°),
DHT11 / DHT22 (temperature + humidity), DS18B20 temperature.

## Build and publish

Needs the Arduino ESP32 core 3.x and these libraries: JBardsIoT (this repo), ArduinoJson,
DHT sensor library (+ Adafruit Unified Sensor), OneWire, DallasTemperature.

```powershell
$cli = "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
$out = "firmware\universal\build"
& $cli compile --fqbn esp32:esp32:esp32 --output-dir "$out\esp32" firmware\universal\JBardsUniversal
# repeat for esp32s2, esp32s3, esp32c3, esp32c5, esp32c6, esp32c61
# (add :CDCOnBoot=cdc to the S3/C3/C5/C6/C61 FQBNs so Serial logs show on their USB port)
python firmware\universal\package_firmware.py $out
```

`package_firmware.py` copies the parts into `jbards-iot/public/firmware/` and writes the
ESP Web Tools `manifest.json`. Then build and deploy the web app.

The pin setup reaches boards through `device_sync` (see `supabase/migrations/0004_io_config.sql`).
