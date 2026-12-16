import 'dart:async';
import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';

IconData iconFor(String type) => switch (type) {
      'switch' => Icons.power_settings_new,
      'button' => Icons.touch_app,
      'slider' => Icons.tune,
      'gauge' => Icons.speed,
      'value' => Icons.tag,
      'led' => Icons.lightbulb_outline,
      'chart' => Icons.show_chart,
      'terminal' => Icons.terminal,
      'map' => Icons.map_outlined,
      'color' => Icons.palette_outlined,
      'segmented' => Icons.view_week_outlined,
      'label' => Icons.text_fields,
      'joystick' => Icons.gamepad_outlined,
      'camera' => Icons.photo_camera_outlined,
      _ => Icons.widgets_outlined,
    };

/// Card height on the phone, from the widget's grid height.
double heightFor(DashWidget w) => switch (w.type) {
      'chart' => 260,
      'terminal' => 260,
      'camera' => 360,
      'joystick' => 280,
      'gauge' => 190,
      'color' => 190,
      'map' => 150,
      _ => (w.h * 62.0).clamp(120, 320),
    };

String fmt(String? raw, Datastream? ds) {
  if (raw == null || raw.isEmpty) return '—';
  final n = double.tryParse(raw);
  if (n == null || ds?.dataType == 'string') return raw;
  final dec = ds?.decimals ?? (ds?.dataType == 'int' ? 0 : (n == n.roundToDouble() ? 0 : 1));
  return n.toStringAsFixed(dec);
}

/// One widget in its card: title, datastream tag and the control itself.
class DashCard extends StatelessWidget {
  final DashWidget widget;
  final Device device;
  final Project project;
  const DashCard({super.key, required this.widget, required this.device, required this.project});

  @override
  Widget build(BuildContext context) {
    final ds = project.ds(widget.pin ?? (widget.pins.isNotEmpty ? widget.pins.first : null));
    final accent = hexColor(ds?.color);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(
              child: Text(widget.title.toUpperCase(),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700, color: cMuted)),
            ),
            if (widget.pin != null)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                decoration: BoxDecoration(border: Border.all(color: accent.withValues(alpha: .6)), borderRadius: BorderRadius.circular(rSm)),
                child: Text('V${widget.pin}', style: TextStyle(fontSize: 10, color: accent, fontWeight: FontWeight.w700)),
              ),
          ]),
          const SizedBox(height: 8),
          Expanded(child: _body(context, ds, accent)),
        ]),
      ),
    );
  }

  Widget _body(BuildContext context, Datastream? ds, Color accent) {
    final s = Store.i;
    final raw = s.value(device.id, widget.pin);
    void write(String v) => s.write(device.id, widget.pin, v).catchError((e) {
          if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Not sent: $e')));
        });
    return switch (widget.type) {
      'switch' => _SwitchW(on: (double.tryParse(raw ?? '') ?? 0) > 0, accent: accent, w: widget, onChanged: (v) { HapticFeedback.lightImpact(); write(v ? '1' : '0'); }),
      'button' => _PushButton(accent: accent, onDown: () { HapticFeedback.mediumImpact(); write('1'); }, onUp: () => write('0')),
      'slider' => _SliderW(value: double.tryParse(raw ?? ''), ds: ds, accent: accent, onDone: (v) => write(v)),
      'gauge' => _Gauge(value: double.tryParse(raw ?? ''), ds: ds, accent: accent, warn: (widget.opt('warn') as num?)?.toDouble(), crit: (widget.opt('crit') as num?)?.toDouble()),
      'value' => _BigValue(text: fmt(raw, ds), unit: ds?.unit, accent: accent),
      'label' => Center(child: Text(raw == null || raw.isEmpty ? '—' : raw, textAlign: TextAlign.center, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: accent))),
      'led' => _Led(on: (double.tryParse(raw ?? '') ?? 0) > 0, accent: accent),
      'segmented' => _Segmented(labels: ((widget.opt('labels') as List?) ?? ['Off', 'Auto', 'On']).map((e) => '$e').toList(), index: int.tryParse(raw ?? ''), accent: accent, onPick: (i) => write('$i')),
      'color' => _ColorW(value: raw, onPick: write),
      'chart' => _Chart(deviceId: device.id, project: project, pins: widget.pins.isNotEmpty ? widget.pins : [if (widget.pin != null) widget.pin!]),
      'terminal' => _Terminal(deviceId: device.id, pin: widget.pin),
      'map' => _MapW(device: device),
      'joystick' => _Joystick(deviceId: device.id, pins: widget.pins),
      'camera' => _cameraFor(widget, device),
      _ => Center(child: Text(fmt(raw, ds))),
    };
  }
}

/* ---------------- simple controls ---------------- */

class _SwitchW extends StatelessWidget {
  final bool on;
  final Color accent;
  final DashWidget w;
  final ValueChanged<bool> onChanged;
  const _SwitchW({required this.on, required this.accent, required this.w, required this.onChanged});
  @override
  Widget build(BuildContext context) => Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        Transform.scale(scale: 1.4, child: Switch(value: on, activeThumbColor: accent, onChanged: onChanged)),
        const SizedBox(height: 6),
        Text(on ? '${w.opt('onLabel', 'ON')}' : '${w.opt('offLabel', 'OFF')}',
            style: TextStyle(fontWeight: FontWeight.w800, letterSpacing: 1.5, color: on ? accent : cMuted)),
      ]);
}

class _PushButton extends StatefulWidget {
  final Color accent;
  final VoidCallback onDown, onUp;
  const _PushButton({required this.accent, required this.onDown, required this.onUp});
  @override
  State<_PushButton> createState() => _PushButtonState();
}

class _PushButtonState extends State<_PushButton> {
  bool _down = false;
  void _set(bool v) {
    if (_down == v) return;
    setState(() => _down = v);
    v ? widget.onDown() : widget.onUp();
  }

  @override
  Widget build(BuildContext context) => Center(
        child: Listener(
          onPointerDown: (_) => _set(true),
          onPointerUp: (_) => _set(false),
          onPointerCancel: (_) => _set(false),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 90),
            width: 78, height: 78,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: _down ? widget.accent : widget.accent.withValues(alpha: .15),
              border: Border.all(color: widget.accent, width: 2),
              boxShadow: _down ? [BoxShadow(color: widget.accent.withValues(alpha: .5), blurRadius: 18)] : null,
            ),
            child: Icon(Icons.touch_app, color: _down ? cBg : widget.accent, size: 32),
          ),
        ),
      );
}

class _SliderW extends StatefulWidget {
  final double? value;
  final Datastream? ds;
  final Color accent;
  final ValueChanged<String> onDone;
  const _SliderW({required this.value, required this.ds, required this.accent, required this.onDone});
  @override
  State<_SliderW> createState() => _SliderWState();
}

class _SliderWState extends State<_SliderW> {
  double? _drag;
  @override
  Widget build(BuildContext context) {
    final min = (widget.ds?.min ?? 0).toDouble(), max = (widget.ds?.max ?? 100).toDouble();
    final isInt = widget.ds?.dataType != 'double';
    final v = (_drag ?? widget.value ?? min).clamp(min, max).toDouble();
    String show(double x) => isInt ? x.round().toString() : x.toStringAsFixed(widget.ds?.decimals ?? 1);
    return Column(mainAxisAlignment: MainAxisAlignment.center, children: [
      Text('${show(v)}${widget.ds?.unit != null ? ' ${widget.ds!.unit}' : ''}', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: widget.accent)),
      Slider(
        value: v, min: min, max: max <= min ? min + 1 : max,
        divisions: isInt && (max - min) <= 1000 && max > min ? (max - min).round() : null,
        activeColor: widget.accent,
        onChanged: (x) => setState(() => _drag = x),
        onChangeEnd: (x) { widget.onDone(show(x)); setState(() => _drag = null); },
      ),
    ]);
  }
}

class _BigValue extends StatelessWidget {
  final String text;
  final String? unit;
  final Color accent;
  const _BigValue({required this.text, this.unit, required this.accent});
  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.centerLeft,
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text.rich(TextSpan(children: [
            TextSpan(text: text, style: TextStyle(fontSize: 38, fontWeight: FontWeight.w800, color: Theme.of(context).colorScheme.onSurface)),
            if (unit != null) TextSpan(text: ' $unit', style: TextStyle(fontSize: 16, color: accent)),
          ])),
        ),
      );
}

class _Led extends StatelessWidget {
  final bool on;
  final Color accent;
  const _Led({required this.on, required this.accent});
  @override
  Widget build(BuildContext context) => Center(
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          width: 44, height: 44,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: on ? accent : cBorder,
            boxShadow: on ? [BoxShadow(color: accent.withValues(alpha: .7), blurRadius: 24, spreadRadius: 2)] : null,
          ),
        ),
      );
}

class _Segmented extends StatelessWidget {
  final List<String> labels;
  final int? index;
  final Color accent;
  final ValueChanged<int> onPick;
  const _Segmented({required this.labels, required this.index, required this.accent, required this.onPick});
  @override
  Widget build(BuildContext context) => Center(
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: SegmentedButton<int>(
            segments: [for (var i = 0; i < labels.length; i++) ButtonSegment(value: i, label: Text(labels[i]))],
            selected: {if (index != null && index! >= 0 && index! < labels.length) index!},
            emptySelectionAllowed: true,
            showSelectedIcon: false,
            onSelectionChanged: (s) { if (s.isNotEmpty) onPick(s.first); },
          ),
        ),
      );
}

class _ColorW extends StatelessWidget {
  final String? value;
  final ValueChanged<String> onPick;
  const _ColorW({required this.value, required this.onPick});
  static const swatches = ['#22d3ee', '#8b5cf6', '#f472b6', '#34d399', '#fbbf24', '#f87171', '#ffffff', '#000000'];
  @override
  Widget build(BuildContext context) {
    final cur = hexColor(value, const Color(0xFF3D7BF7));
    return Column(mainAxisAlignment: MainAxisAlignment.center, children: [
      Container(
        width: 48, height: 48,
        decoration: BoxDecoration(shape: BoxShape.circle, color: cur, boxShadow: [BoxShadow(color: cur.withValues(alpha: .6), blurRadius: 18)]),
      ),
      const SizedBox(height: 12),
      Wrap(spacing: 8, runSpacing: 8, alignment: WrapAlignment.center, children: [
        for (final s in swatches)
          GestureDetector(
            onTap: () => onPick(s),
            child: Container(
              width: 26, height: 26,
              decoration: BoxDecoration(
                shape: BoxShape.circle, color: hexColor(s),
                border: Border.all(color: value?.toLowerCase() == s ? cPrimary : cBorder, width: value?.toLowerCase() == s ? 3 : 1),
              ),
            ),
          ),
      ]),
    ]);
  }
}

/* ---------------- gauge ---------------- */

class _Gauge extends StatelessWidget {
  final double? value, warn, crit;
  final Datastream? ds;
  final Color accent;
  const _Gauge({required this.value, required this.ds, required this.accent, this.warn, this.crit});
  @override
  Widget build(BuildContext context) {
    final min = (ds?.min ?? 0).toDouble(), max = (ds?.max ?? 100).toDouble();
    final v = value;
    final c = v != null && crit != null && v >= crit! ? cBad : v != null && warn != null && v >= warn! ? cWarn : accent;
    final f = v == null || max <= min ? 0.0 : ((v - min) / (max - min)).clamp(0.0, 1.0);
    return LayoutBuilder(builder: (context, box) {
      final size = math.min(box.maxWidth, box.maxHeight * 1.15);
      return Center(
        child: SizedBox(
          width: size, height: size * .85,
          child: CustomPaint(
            painter: _GaugePainter(f, c),
            child: Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(fmt(v?.toString(), ds), style: TextStyle(fontSize: size * .2, fontWeight: FontWeight.w800)),
                if (ds?.unit != null) Text(ds!.unit!, style: const TextStyle(color: cMuted, fontSize: 12)),
              ]),
            ),
          ),
        ),
      );
    });
  }
}

class _GaugePainter extends CustomPainter {
  final double f;
  final Color c;
  _GaugePainter(this.f, this.c);
  @override
  void paint(Canvas canvas, Size s) {
    final r = math.min(s.width, s.height / .85) / 2 - 8;
    final center = Offset(s.width / 2, r + 8);
    const start = math.pi * .75, sweep = math.pi * 1.5;
    final rect = Rect.fromCircle(center: center, radius: r);
    final p = Paint()..style = PaintingStyle.stroke..strokeWidth = 10..strokeCap = StrokeCap.round;
    canvas.drawArc(rect, start, sweep, false, p..color = cBorder);
    if (f > 0) canvas.drawArc(rect, start, sweep * f, false, p..color = c);
  }

  @override
  bool shouldRepaint(_GaugePainter o) => o.f != f || o.c != c;
}

/* ---------------- chart ---------------- */

class _Chart extends StatefulWidget {
  final String deviceId;
  final Project project;
  final List<int> pins;
  const _Chart({required this.deviceId, required this.project, required this.pins});
  @override
  State<_Chart> createState() => _ChartState();
}

class _ChartState extends State<_Chart> {
  static const ranges = {'1h': Duration(hours: 1), '6h': Duration(hours: 6), '1d': Duration(days: 1), '1w': Duration(days: 7)};
  String _range = '1h';
  Map<int, List<(DateTime, double)>> _data = {};
  bool _loading = true;
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _load();
    _t = Timer.periodic(const Duration(seconds: 30), (_) => _load());
  }

  @override
  void dispose() { _t?.cancel(); super.dispose(); }

  Future<void> _load() async {
    try {
      final r = await Future.wait(widget.pins.map((p) => Store.i.history(widget.deviceId, p, ranges[_range]!)));
      if (mounted) setState(() { _data = {for (var i = 0; i < widget.pins.length; i++) widget.pins[i]: r[i]}; _loading = false; });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t0 = DateTime.now().subtract(ranges[_range]!).millisecondsSinceEpoch.toDouble();
    final series = [
      for (final p in widget.pins)
        LineChartBarData(
          spots: [for (final (t, v) in _data[p] ?? const <(DateTime, double)>[]) FlSpot(t.millisecondsSinceEpoch.toDouble(), v)],
          isCurved: true, barWidth: 2, dotData: const FlDotData(show: false),
          color: hexColor(widget.project.ds(p)?.color),
        ),
    ];
    return Column(children: [
      Row(children: [
        Expanded(
          child: Wrap(spacing: 10, children: [
            for (final p in widget.pins)
              Row(mainAxisSize: MainAxisSize.min, children: [
                Container(width: 10, height: 3, color: hexColor(widget.project.ds(p)?.color)),
                const SizedBox(width: 4),
                Text(widget.project.ds(p)?.name ?? 'V$p', style: const TextStyle(fontSize: 11, color: cMuted)),
              ]),
          ]),
        ),
        for (final r in ranges.keys)
          InkWell(
            onTap: () { setState(() { _range = r; _loading = true; }); _load(); },
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              child: Text(r, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: r == _range ? cPrimary : cMuted)),
            ),
          ),
      ]),
      const SizedBox(height: 8),
      Expanded(
        child: _loading
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2))
            : series.every((s) => s.spots.isEmpty)
                ? const Center(child: Text('No data in this time range', style: TextStyle(color: cMuted)))
                : LineChart(LineChartData(
                    minX: t0, maxX: DateTime.now().millisecondsSinceEpoch.toDouble(),
                    lineBarsData: series,
                    gridData: FlGridData(drawVerticalLine: false, getDrawingHorizontalLine: (_) => const FlLine(color: cBorder, strokeWidth: 1)),
                    borderData: FlBorderData(show: false),
                    titlesData: FlTitlesData(
                      topTitles: const AxisTitles(), rightTitles: const AxisTitles(), bottomTitles: const AxisTitles(),
                      leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 34,
                          getTitlesWidget: (v, m) => Text(v.toStringAsFixed(v.abs() < 10 ? 1 : 0), style: const TextStyle(fontSize: 10, color: cMuted)))),
                    ),
                    lineTouchData: const LineTouchData(enabled: true),
                  )),
      ),
    ]);
  }
}

/* ---------------- terminal ---------------- */

class _Terminal extends StatefulWidget {
  final String deviceId;
  final int? pin;
  const _Terminal({required this.deviceId, required this.pin});
  @override
  State<_Terminal> createState() => _TerminalState();
}

class _TerminalState extends State<_Terminal> {
  final _lines = <String>[];
  final _in = TextEditingController();
  String? _last;

  @override
  void initState() {
    super.initState();
    Store.i.addListener(_onChange);
    _onChange();
  }

  @override
  void dispose() { Store.i.removeListener(_onChange); super.dispose(); }

  void _onChange() {
    final v = Store.i.value(widget.deviceId, widget.pin);
    if (v != null && v != _last && v.isNotEmpty) {
      _last = v;
      setState(() { _lines.add('< $v'); if (_lines.length > 200) _lines.removeAt(0); });
    }
  }

  void _send() {
    final t = _in.text.trim();
    if (t.isEmpty) return;
    _last = t;
    setState(() => _lines.add('> $t'));
    Store.i.write(widget.deviceId, widget.pin, t);
    _in.clear();
  }

  @override
  Widget build(BuildContext context) => Column(children: [
        Expanded(
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(color: Colors.black.withValues(alpha: .35), borderRadius: BorderRadius.circular(rMd)),
            child: ListView(reverse: true, children: [
              for (final l in _lines.reversed)
                Text(l, style: TextStyle(fontFamily: 'monospace', fontSize: 12, color: l.startsWith('>') ? cPrimary : const Color(0xFFE2E8F0))),
            ]),
          ),
        ),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: TextField(controller: _in, onSubmitted: (_) => _send(), decoration: const InputDecoration(hintText: 'Type a command'))),
          IconButton(onPressed: _send, icon: const Icon(Icons.send, color: cPrimary)),
        ]),
      ]);
}

/* ---------------- map ---------------- */

class _MapW extends StatelessWidget {
  final Device device;
  const _MapW({required this.device});
  @override
  Widget build(BuildContext context) {
    final has = device.lat != null && device.lng != null;
    return Row(children: [
      const Icon(Icons.location_on, size: 40, color: cPrimary),
      const SizedBox(width: 12),
      Expanded(
        child: has
            ? SelectableText('${device.lat!.toStringAsFixed(5)}, ${device.lng!.toStringAsFixed(5)}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700))
            : const Text('No location set for this device (set it on the website, device Settings).', style: TextStyle(color: cMuted)),
      ),
    ]);
  }
}

/* ---------------- joystick ---------------- */

class _Joystick extends StatefulWidget {
  final String deviceId;
  final List<int> pins; // [X, Y]
  const _Joystick({required this.deviceId, required this.pins});
  @override
  State<_Joystick> createState() => _JoystickState();
}

class _JoystickState extends State<_Joystick> {
  Offset _pos = Offset.zero; // −1…1
  int _sx = 0, _sy = 0;
  DateTime _at = DateTime(0);

  void _send({bool force = false}) {
    final x = (_pos.dx * 100).round(), y = (-_pos.dy * 100).round();
    if (!force && DateTime.now().difference(_at).inMilliseconds < 120) return;
    _at = DateTime.now();
    final px = widget.pins.isNotEmpty ? widget.pins[0] : -1, py = widget.pins.length > 1 ? widget.pins[1] : -1;
    if (x != _sx) Store.i.write(widget.deviceId, px, '$x');
    if (y != _sy) Store.i.write(widget.deviceId, py, '$y');
    _sx = x; _sy = y;
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final size = math.min(box.maxWidth, box.maxHeight - 22);
      final r = size / 2;
      void move(Offset local) {
        var o = (local - Offset(r, r)) / (r * .8);
        if (o.distance > 1) o = o / o.distance;
        setState(() => _pos = o);
        _send();
      }
      return Column(children: [
        Expanded(
          child: Center(
            child: GestureDetector(
              onPanStart: (d) => move(d.localPosition),
              onPanUpdate: (d) => move(d.localPosition),
              onPanEnd: (_) { setState(() => _pos = Offset.zero); _send(force: true); },
              onPanCancel: () { setState(() => _pos = Offset.zero); _send(force: true); },
              child: Container(
                width: size, height: size,
                decoration: BoxDecoration(shape: BoxShape.circle, color: cPrimary.withValues(alpha: .06), border: Border.all(color: cBorder, width: 2)),
                child: Stack(children: [
                  Positioned(
                    left: r + _pos.dx * r * .8 - size * .16,
                    top: r + _pos.dy * r * .8 - size * .16,
                    child: Container(
                      width: size * .32, height: size * .32,
                      decoration: BoxDecoration(shape: BoxShape.circle, color: cPrimary, boxShadow: [BoxShadow(color: cPrimary.withValues(alpha: .5), blurRadius: 16)]),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        ),
        Text('X ${(_pos.dx * 100).round()}   Y ${(-_pos.dy * 100).round()}', style: const TextStyle(color: cMuted, fontSize: 12)),
      ]);
    });
  }
}

/* ---------------- camera ---------------- */

/// The camera widget shows this device's photos, or another board's when "Camera board" is set
/// (options.cameraDevice): e.g. the ESP32-CAM's photos on the sensor ESP32's dashboard.
Widget _cameraFor(DashWidget w, Device device) {
  final id = w.opt('cameraDevice');
  if (id is! String || id.isEmpty || id == device.id) return _Camera(key: ValueKey(device.id), deviceId: device.id, pins: w.pins);
  final src = Store.i.device(id);
  if (src == null) {
    return const Center(child: Padding(padding: EdgeInsets.all(12),
        child: Text("The camera board for this widget isn't in your account.", textAlign: TextAlign.center)));
  }
  var pins = w.pins;
  if (src.templateId != device.templateId) {
    // A board of another project: its own camera module says which datastreams to use.
    final mods = ((Store.i.project(src.templateId)?.raw['io_config'] as Map?)?['modules'] as List?) ?? const [];
    final cam = mods.whereType<Map>().where((m) => m['type'] == 'camera').firstOrNull;
    final inputs = (cam?['in'] as Map?) ?? const {};
    pins = [(inputs['shot'] as num?)?.toInt() ?? -1, (inputs['live'] as num?)?.toInt() ?? -1];
  }
  return _Camera(key: ValueKey(src.id), deviceId: src.id, pins: pins);
}

class _Camera extends StatefulWidget {
  final String deviceId;
  final List<int> pins; // [take photo, live view]
  const _Camera({super.key, required this.deviceId, required this.pins});
  @override
  State<_Camera> createState() => _CameraState();
}

class _CameraState extends State<_Camera> {
  List<Map<String, dynamic>> _photos = [];
  final Map<String, String> _urls = {};
  bool _busy = false, _live = false;
  Uint8List? _frame;
  Timer? _keep, _poll;
  int _lastSeq = -1;

  int get _shotPin => widget.pins.isNotEmpty ? widget.pins[0] : -1;
  int get _livePin => widget.pins.length > 1 ? widget.pins[1] : -1;
  String get _stamp => '${(DateTime.now().millisecondsSinceEpoch ~/ 1000) % 1000000}';

  @override
  void initState() { super.initState(); _loadPhotos(); }

  @override
  void dispose() { _stopLive(); super.dispose(); }

  Future<void> _loadPhotos() async {
    try {
      final rows = await sb.from('jb_photos').select().eq('device_id', widget.deviceId).order('created_at', ascending: false).limit(12);
      final list = List<Map<String, dynamic>>.from(rows);
      for (final p in list) {
        final path = p['path'] as String;
        _urls[path] ??= await sb.storage.from('camera').createSignedUrl(path, 3600);
      }
      if (mounted) setState(() => _photos = list);
    } catch (_) {/* camera not set up on the server yet */}
  }

  Future<void> _shoot() async {
    if (_shotPin < 0) return;
    setState(() => _busy = true);
    final before = _photos.isEmpty ? null : _photos.first['id'];
    await Store.i.write(widget.deviceId, _shotPin, _stamp);
    for (var i = 0; i < 25 && mounted; i++) {
      await Future.delayed(const Duration(seconds: 1));
      await _loadPhotos();
      if (_photos.isNotEmpty && _photos.first['id'] != before) break;
    }
    if (mounted) setState(() => _busy = false);
  }

  void _startLive() {
    if (_livePin < 0) return;
    setState(() => _live = true);
    Store.i.write(widget.deviceId, _livePin, _stamp);
    _keep = Timer.periodic(const Duration(seconds: 20), (_) => Store.i.write(widget.deviceId, _livePin, _stamp));
    _poll = Timer.periodic(const Duration(milliseconds: 700), (_) => _fetchFrame());
  }

  void _stopLive() {
    _keep?.cancel();
    _poll?.cancel();
    if (_live && _livePin >= 0) Store.i.write(widget.deviceId, _livePin, '0');
    _live = false;
  }

  Future<void> _fetchFrame() async {
    try {
      final r = await sb.from('jb_cam_live').select('path,seq').eq('device_id', widget.deviceId).maybeSingle();
      if (r == null || (r['seq'] as num).toInt() == _lastSeq || (r['seq'] as num).toInt() == 0) return;
      _lastSeq = (r['seq'] as num).toInt();
      final bytes = await sb.storage.from('camera').download(r['path'] as String);
      if (mounted && _live) setState(() => _frame = bytes);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final big = _live ? _frame : null;
    final first = _photos.isEmpty ? null : _urls[_photos.first['path']];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Expanded(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(rMd),
          child: Container(
            color: Colors.black,
            child: big != null
                ? Image.memory(big, fit: BoxFit.contain, gaplessPlayback: true)
                : first != null
                    ? Image.network(first, fit: BoxFit.contain)
                    : Center(child: Text(_live ? 'Waiting for the camera…' : 'No photos yet', style: const TextStyle(color: cMuted))),
          ),
        ),
      ),
      if (_photos.length > 1)
        SizedBox(
          height: 54,
          child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.only(top: 6), children: [
            for (final p in _photos.skip(1))
              Padding(
                padding: const EdgeInsets.only(right: 6),
                child: GestureDetector(
                  onTap: () => showDialog(context: context, builder: (_) => Dialog(child: Image.network(_urls[p['path']]!))),
                  child: ClipRRect(borderRadius: BorderRadius.circular(rSm), child: Image.network(_urls[p['path']]!, width: 64, fit: BoxFit.cover)),
                ),
              ),
          ]),
        ),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(
          child: FilledButton.icon(
            onPressed: _busy || _shotPin < 0 ? null : _shoot,
            icon: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.photo_camera),
            label: Text(_busy ? 'Taking…' : 'Take photo'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: OutlinedButton.icon(
            onPressed: _livePin < 0 ? null : () => _live ? setState(_stopLive) : _startLive(),
            icon: Icon(_live ? Icons.stop : Icons.videocam),
            label: Text(_live ? 'Stop' : 'Live view'),
          ),
        ),
      ]),
    ]);
  }
}
