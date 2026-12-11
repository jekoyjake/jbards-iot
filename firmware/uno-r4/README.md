# JBards IoT light firmware for the Arduino UNO R4 WiFi

The same no-code setup as the ESP32 firmware, sized for the UNO R4 WiFi (32 KB of RAM):

- **Pins:** output, input, analog (A0–A5), dimmer (D3, D5, D6, D9, D10, D11), servo, DHT11/DHT22, DS18B20
- **Logic:** up to 16 board rules (when / if / do, waits, pulses, "every", "at 07:30")
- **Modules:** LCD 16x2/20x4, OLED SSD1306, HC-SR04 distance, buzzer

Users get it from the app: **Connect hardware → UNO R4 WiFi → Download sketch**. The app fills in the
project's App ID / App Key, the server and the WiFi, then they upload it once with the Arduino IDE.

While the board talks to the server (about a second, every 2 s), rules wait for it: the UNO R4 has one thread.

## Publish a new version

The app serves `jbards-iot/public/firmware/uno-r4/JBardsUnoR4.ino`. After changing the sketch here:

```powershell
$cli = "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
& $cli compile --fqbn arduino:renesas_uno:unor4wifi --libraries "$env:LOCALAPPDATA\Arduino15\libraries" firmware\uno-r4\JBardsUnoR4
Copy-Item firmware\uno-r4\JBardsUnoR4\JBardsUnoR4.ino jbards-iot\public\firmware\uno-r4\
```
