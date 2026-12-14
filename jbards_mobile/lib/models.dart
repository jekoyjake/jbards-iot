// Data shapes, the same as the website's (core/models.ts).

typedef Json = Map<String, dynamic>;

num? _num(dynamic v) => v is num ? v : (v is String ? num.tryParse(v) : null);

class Datastream {
  final int pin;
  final String name;
  final String dataType; // int, double, bool, string, color
  final num? min, max;
  final String? unit;
  final int? decimals;
  final String? color;
  final bool writable;
  Datastream.fromJson(Json j)
      : pin = (_num(j['pin']) ?? 0).toInt(),
        name = j['name'] ?? 'V${j['pin']}',
        dataType = j['dataType'] ?? 'double',
        min = _num(j['min']),
        max = _num(j['max']),
        unit = j['unit'],
        decimals = _num(j['decimals'])?.toInt(),
        color = j['color'],
        writable = j['writable'] == true;
}

/// One dashboard widget. Kept as JSON too, so saving never drops fields this app doesn't know.
class DashWidget {
  Json raw;
  DashWidget(this.raw);
  String get id => raw['id'] ?? '';
  String get type => raw['type'] ?? 'value';
  String get title => raw['title'] ?? '';
  set title(String v) => raw['title'] = v;
  int? get pin => _num(raw['pin'])?.toInt();
  set pin(int? v) => v == null ? raw.remove('pin') : raw['pin'] = v;
  List<int> get pins => ((raw['pins'] as List?) ?? []).map((e) => (_num(e) ?? -1).toInt()).toList();
  set pins(List<int> v) => raw['pins'] = v;
  int get x => (_num(raw['x']) ?? 0).toInt();
  int get y => (_num(raw['y']) ?? 0).toInt();
  int get w => (_num(raw['w']) ?? 3).toInt();
  set w(int v) => raw['w'] = v;
  int get h => (_num(raw['h']) ?? 2).toInt();
  Json get options => (raw['options'] as Map?)?.cast<String, dynamic>() ?? {};
  dynamic opt(String k, [dynamic fallback]) => options[k] ?? fallback;
}

class Project {
  final String id, name, hardware;
  final String? color;
  final List<Datastream> datastreams;
  final List<DashWidget> widgets;
  final Json raw;
  Project.fromJson(Json j)
      : id = j['id'],
        name = j['name'] ?? '',
        hardware = j['hardware'] ?? '',
        color = j['color'],
        datastreams = ((j['datastreams'] as List?) ?? []).map((e) => Datastream.fromJson((e as Map).cast<String, dynamic>())).toList(),
        widgets = ((j['widgets'] as List?) ?? []).map((e) => DashWidget(Map<String, dynamic>.from(e as Map))).toList(),
        raw = j;
  Datastream? ds(int? pin) {
    for (final d in datastreams) {
      if (d.pin == pin) return d;
    }
    return null;
  }
}

class Device {
  final String id, templateId, name, status;
  final String? lastSeenAt, ip;
  final num? lat, lng;
  /// 'viewer' or 'editor' when someone else owns the device and shared it with you.
  final String? sharedRole, sharedBy;
  Device.fromJson(Json j)
      : sharedRole = j['shared_role'],
        sharedBy = j['shared_by'],
        id = j['id'],
        templateId = j['template_id'],
        name = j['name'] ?? '',
        status = j['status'] ?? 'offline',
        lastSeenAt = j['last_seen_at'],
        ip = j['ip'],
        lat = _num(j['lat']),
        lng = _num(j['lng']);
  bool get online => status == 'online';
  bool get viewOnly => sharedRole == 'viewer';
}

/// Widget types the app can add, with their default size on the 12-column grid.
const widgetCatalog = <String, (String, int, int)>{
  'switch': ('Switch', 3, 2),
  'button': ('Push button', 3, 2),
  'slider': ('Slider', 6, 2),
  'gauge': ('Gauge', 3, 3),
  'value': ('Value display', 3, 2),
  'led': ('LED', 2, 2),
  'chart': ('Chart', 6, 4),
  'terminal': ('Terminal', 6, 4),
  'map': ('Map', 6, 4),
  'color': ('Color picker', 3, 3),
  'segmented': ('Segmented', 4, 2),
  'label': ('Label', 3, 2),
  'joystick': ('Joystick', 4, 4),
  'camera': ('Camera', 6, 6),
};
