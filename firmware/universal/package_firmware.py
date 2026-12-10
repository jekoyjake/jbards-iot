"""
Copies compiled JBards universal firmware into the web app and writes the
ESP Web Tools manifest (jbards-iot/public/firmware/manifest.json).

Usage:  python package_firmware.py <build-dir>
  <build-dir> holds one folder per chip (esp32, esp32s2, esp32s3, esp32c3, esp32c5, esp32c6, esp32c61),
  each the --output-dir of `arduino-cli compile` for that chip.

Separate parts (not the merged image) so re-installing keeps the board's saved WiFi and setup code.
"""
import hashlib, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ROOT, "jbards-iot", "public", "firmware")
BOOT_APP0 = os.path.join(os.environ["LOCALAPPDATA"], "Arduino15", "packages", "esp32", "hardware", "esp32")
SKETCH = "JBardsUniversal.ino"


def firmware_version():
    """JBU_VERSION from the sketch, e.g. "universal-1.1.0" -> "1.1.0"."""
    src = open(os.path.join(HERE, "JBardsUniversal", SKETCH), encoding="utf-8").read()
    m = re.search(r'#define JBU_VERSION "(?:universal-)?([^"]+)"', src)
    return m.group(1) if m else "0.0.0"


VERSION = firmware_version()


def busted(rel):
    """Path with a content hash, so browsers never install a stale cached copy."""
    with open(os.path.join(OUT, rel), "rb") as f:
        return f"{rel}?v={hashlib.sha256(f.read()).hexdigest()[:12]}"

# folder -> (ESP Web Tools chipFamily, bootloader offset)
CHIPS = {
    "esp32":    ("ESP32",     0x1000),
    "esp32s2":  ("ESP32-S2",  0x1000),
    "esp32s3":  ("ESP32-S3",  0x0),
    "esp32c3":  ("ESP32-C3",  0x0),
    "esp32c5":  ("ESP32-C5",  0x2000),
    "esp32c6":  ("ESP32-C6",  0x0),
    "esp32c61": ("ESP32-C61", 0x0),
}


def boot_app0():
    versions = sorted(os.listdir(BOOT_APP0))
    return os.path.join(BOOT_APP0, versions[-1], "tools", "partitions", "boot_app0.bin")


def main(build):
    os.makedirs(OUT, exist_ok=True)
    shutil.copy(boot_app0(), os.path.join(OUT, "boot_app0.bin"))
    builds = []
    for folder, (family, boot_at) in CHIPS.items():
        src = os.path.join(build, folder)
        app = os.path.join(src, SKETCH + ".bin")
        if not os.path.exists(app):
            print(f"skip {family}: not compiled")
            continue
        dst = os.path.join(OUT, folder)
        os.makedirs(dst, exist_ok=True)
        for name, part in (("bootloader.bin", ".bootloader.bin"), ("partitions.bin", ".partitions.bin"), ("firmware.bin", ".bin")):
            shutil.copy(os.path.join(src, SKETCH + part), os.path.join(dst, name))
        builds.append({
            "chipFamily": family,
            "parts": [
                {"path": busted(f"{folder}/bootloader.bin"), "offset": boot_at},
                {"path": busted(f"{folder}/partitions.bin"), "offset": 0x8000},
                {"path": busted("boot_app0.bin"), "offset": 0xE000},
                {"path": busted(f"{folder}/firmware.bin"), "offset": 0x10000},
            ],
        })
        print(f"{family:10} {os.path.getsize(app):>9,} bytes")
    manifest = {
        "name": "JBards IoT firmware",
        "version": VERSION,
        "new_install_prompt_erase": True,
        "builds": builds,
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"manifest: {len(builds)} chips -> {OUT}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "build"))
