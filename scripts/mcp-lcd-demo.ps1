# Creates a project through the JBards MCP: DHT22 + I2C LCD 16x2 showing temperature and humidity.
# Needs $env:JBARDS_TOKEN set in this terminal (an agent key from Settings -> AI agents).

$url = "https://zugvkbauoxvyqzbecmlt.supabase.co/functions/v1/mcp"
$h = @{ Authorization = "Bearer $env:JBARDS_TOKEN"; Accept = "application/json, text/event-stream" }
$script:id = 0

function Invoke-Tool($name, $arguments) {
  $script:id++
  $body = @{ jsonrpc = "2.0"; id = $script:id; method = "tools/call"; params = @{ name = $name; arguments = $arguments } } | ConvertTo-Json -Depth 20 -Compress
  $r = Invoke-RestMethod $url -Method Post -Headers $h -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))
  $text = $r.result.content[0].text
  if ($r.error -or $r.result.isError) { Write-Host "FAILED $name : $($r.error.message)$text" -ForegroundColor Red; throw "stopped" }
  Write-Host "ok  $name" -ForegroundColor Green
  return $text
}

if (-not $env:JBARDS_TOKEN) { Write-Host 'Set $env:JBARDS_TOKEN first.' -ForegroundColor Red; return }

$p = "LCD Weather Station"

# 1. The project
Invoke-Tool "create_project" @{ name = $p; description = "DHT22 shows temperature and humidity on a 16x2 I2C LCD"; hardware = "ESP32"; color = "#22d3ee" } | Out-Null

# 2. Datastreams: V0 temperature, V1 humidity
Invoke-Tool "set_datastream" @{ project = $p; datastream = @{ pin = 0; name = "Temperature"; dataType = "double"; min = -10; max = 60; unit = "°C"; decimals = 1 } } | Out-Null
Invoke-Tool "set_datastream" @{ project = $p; datastream = @{ pin = 1; name = "Humidity"; dataType = "double"; min = 0; max = 100; unit = "%"; decimals = 0 } } | Out-Null

# 3. Hardware: DHT22 on GPIO 4, I2C bus on GPIO 21 (SDA) / 22 (SCL), LCD 16x2 (address found by itself)
Invoke-Tool "update_hardware" @{ project = $p; changes = @{
  pins    = @( @{ gpio = 4; mode = "dht22"; v = 0; v2 = 1; every = 2; label = "DHT22" } )
  i2c     = @{ sda = 21; scl = 22 }
  modules = @( @{ id = "m1"; type = "lcd"; name = "LCD"; addr = 0; opt = @{ size = "16x2" } } )
} } | Out-Null

# 4. Logic (runs on the board, works offline): every 2 s write both lines
Invoke-Tool "set_board_rule" @{ project = $p; rule = @{
  name = "Show weather on LCD"; on = $true
  when = @{ type = "every"; secs = 2 }
  do   = @(
    @{ type = "cmd"; m = "m1"; cmd = "show"; line = 1; text = "Temp: {V0} C" },
    @{ type = "cmd"; m = "m1"; cmd = "show"; line = 2; text = "Hum:  {V1} %" }
  )
} } | Out-Null

# 5. Dashboard: two gauges and a chart
Invoke-Tool "set_widget" @{ project = $p; widget = @{ type = "gauge"; title = "Temperature"; pin = 0 } } | Out-Null
Invoke-Tool "set_widget" @{ project = $p; widget = @{ type = "gauge"; title = "Humidity"; pin = 1 } } | Out-Null
Invoke-Tool "set_widget" @{ project = $p; widget = @{ type = "chart"; title = "History"; pins = @(0, 1) } } | Out-Null

# 6. Read it back
Write-Host "`n--- project as the MCP sees it ---"
Invoke-Tool "get_project" @{ project = $p }
