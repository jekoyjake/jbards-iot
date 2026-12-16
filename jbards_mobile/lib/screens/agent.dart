import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../config.dart';
import '../store.dart';
import '../theme.dart';

typedef Msg = Map<String, dynamic>;

/// The AI agent chat: the same server function as the website, with each step shown as it happens.
class AgentScreen extends StatefulWidget {
  const AgentScreen({super.key});
  @override
  State<AgentScreen> createState() => _AgentScreenState();
}

class _AgentScreenState extends State<AgentScreen> {
  final _log = <Msg>[];
  Msg? _pending;
  bool _busy = false;
  String? _running; // the tool working right now
  final _input = TextEditingController();
  final _scroll = ScrollController();
  Map<String, dynamic>? _usage;

  String get _key => 'jb.agent.${sb.auth.currentUser?.id}';

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((p) {
      final s = p.getString(_key);
      if (s == null) return;
      final j = jsonDecode(s);
      setState(() {
        _log.addAll(List<Msg>.from((j['log'] as List).map((e) => Map<String, dynamic>.from(e))));
        _pending = j['pending'] == null ? null : Map<String, dynamic>.from(j['pending']);
      });
      _toEnd();
    });
  }

  Future<void> _save() async {
    final p = await SharedPreferences.getInstance();
    final keep = _log.length > 80 ? _log.sublist(_log.length - 80) : _log;
    await p.setString(_key, jsonEncode({'log': keep, 'pending': _pending}));
  }

  void _toEnd() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) _scroll.animateTo(_scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
      });

  Future<void> _send() async {
    final t = _input.text.trim();
    if (t.isEmpty || _busy || _pending != null) return;
    _input.clear();
    setState(() => _log.add({'role': 'user', 'content': t}));
    await _turn({});
  }

  Future<void> _turn(Map<String, dynamic> extra) async {
    setState(() => _busy = true);
    _toEnd();
    final session = sb.auth.currentSession;
    final before = _log.length;
    var live = 0;
    try {
      final req = http.Request('POST', Uri.parse('$supabaseUrl/functions/v1/agent-chat'))
        ..headers.addAll({'Content-Type': 'application/json', 'Authorization': 'Bearer ${session?.accessToken}', 'apikey': supabaseKey})
        ..body = jsonEncode({'messages': _log.where((m) => m['error'] != true).toList(), 'readOnly': false, 'stream': true, ...extra});
      final res = await http.Client().send(req);
      if (res.statusCode == 404) throw 'The AI agent is not installed on the server yet.';
      final type = res.headers['content-type'] ?? '';
      Map<String, dynamic>? done;
      if (type.contains('event-stream') || type.contains('ndjson')) {
        var buf = '';
        await for (final chunk in res.stream.transform(utf8.decoder)) {
          buf += chunk;
          final parts = buf.split('\n');
          buf = parts.removeLast();
          for (var l in parts) {
            if (l.startsWith('data:')) l = l.substring(5);
            if (l.trim().isEmpty || l.startsWith(':')) continue;
            final ev = jsonDecode(l) as Map<String, dynamic>;
            if (ev['type'] == 'message') {
              final m = Map<String, dynamic>.from(ev['message']);
              live++;
              setState(() {
                _log.add(m);
                final calls = m['tool_calls'] as List?;
                _running = calls != null && calls.isNotEmpty ? calls.last['function']['name'] : null;
              });
              _toEnd();
            } else if (ev['type'] == 'done') {
              done = Map<String, dynamic>.from(ev);
            }
          }
        }
        if (done == null) throw 'The connection to the AI agent was cut. Check the chat, then try again.';
        if (done['status'] != 200 || done['body']?['error'] != null) throw done['body']?['error'] ?? 'Server error (${done['status']})';
        done = Map<String, dynamic>.from(done['body']);
      } else {
        final b = jsonDecode(await res.stream.bytesToString());
        if (res.statusCode != 200 || b['error'] != null) throw b['error'] ?? 'Server error (${res.statusCode})';
        done = Map<String, dynamic>.from(b);
      }
      final body = done;
      setState(() {
        if (live == 0) _log.addAll(List<Msg>.from((body['messages'] as List).map((e) => Map<String, dynamic>.from(e))));
        _pending = body['pending'] == null ? null : Map<String, dynamic>.from(body['pending']);
        _usage = body['usage'] == null ? null : Map<String, dynamic>.from(body['usage']);
        for (var i = _log.length - 1; i >= before; i--) {
          if (_log[i]['role'] == 'assistant') { _log[i] = {..._log[i], 'usage': {'tokens': _usage?['tokens'], 'cost': _usage?['cost']}}; break; }
        }
      });
      Store.i.load(); // the agent may have changed projects or devices
    } catch (e) {
      setState(() {
        _log.add({'role': 'assistant', 'content': '$e', 'error': true});
        if (extra.isNotEmpty) _pending = null;
      });
    } finally {
      if (mounted) setState(() { _busy = false; _running = null; });
      _save();
      _toEnd();
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items();
    return Scaffold(
      appBar: AppBar(
        title: const Text('AI agent', style: TextStyle(fontWeight: FontWeight.w800)),
        actions: [
          if (_usage != null)
            Center(child: Text('${_fmtTokens(_usage!['today'])} of ${_fmtTokens(_usage!['limit'])} today  ', style: const TextStyle(color: cMuted, fontSize: 12))),
          IconButton(
            tooltip: 'New chat',
            icon: const Icon(Icons.add_comment_outlined),
            onPressed: _busy ? null : () { setState(() { _log.clear(); _pending = null; }); _save(); },
          ),
        ],
      ),
      body: Column(children: [
        Expanded(
          child: _log.isEmpty
              ? const _Intro()
              : ListView.builder(
                  controller: _scroll,
                  padding: const EdgeInsets.all(12),
                  itemCount: items.length + (_busy ? 1 : 0),
                  itemBuilder: (_, i) => i < items.length ? items[i] : _Thinking(tool: _running),
                ),
        ),
        if (_pending != null) _Approve(pending: _pending!, busy: _busy, onDecide: (yes) => _turn(yes ? {'approve': {'id': _pending!['id']}} : {'reject': {'id': _pending!['id']}})),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 6, 8, 8),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _input,
                  minLines: 1, maxLines: 4,
                  enabled: !_busy && _pending == null,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: const InputDecoration(hintText: 'Tell the agent what to build or change…'),
                ),
              ),
              IconButton.filled(onPressed: _busy ? null : _send, icon: const Icon(Icons.arrow_upward)),
            ]),
          ),
        ),
      ]),
    );
  }

  /// Chat bubbles, with tool calls folded into rows of step chips.
  List<Widget> _items() {
    final out = <Widget>[];
    final results = {for (final m in _log.where((m) => m['role'] == 'tool')) m['tool_call_id']: m};
    for (final m in _log) {
      if (m['role'] == 'user') out.add(_Bubble(text: m['content'] ?? '', user: true));
      if (m['role'] == 'assistant') {
        final calls = (m['tool_calls'] as List?) ?? [];
        if (calls.isNotEmpty) {
          out.add(Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Wrap(spacing: 6, runSpacing: 6, children: [
              for (final c in calls)
                _Step(name: c['function']['name'], state: results[c['id']] == null ? 0 : (results[c['id']]!['isError'] == true ? 2 : 1)),
            ]),
          ));
        }
        final text = (m['content'] as String?)?.trim() ?? '';
        if (text.isNotEmpty) out.add(_Bubble(text: text, user: false, error: m['error'] == true, usage: m['usage']));
      }
    }
    return out;
  }
}

String _fmtTokens(dynamic n) {
  final v = (n as num?)?.toDouble() ?? 0;
  return v >= 1e6 ? '${(v / 1e6).toStringAsFixed(1)}M' : v >= 1e3 ? '${(v / 1e3).toStringAsFixed(0)}k' : v.toStringAsFixed(0);
}

String stepLabel(String name) {
  const known = {
    'get_overview': 'Looked at your account', 'get_reference': 'Read the reference', 'list_projects': 'Listed projects',
    'get_project': 'Read the project', 'create_project': 'Created the project', 'update_project': 'Changed the project',
    'delete_project': 'Deleted the project', 'set_datastream': 'Set a datastream', 'delete_datastream': 'Removed a datastream',
    'set_widget': 'Set a dashboard widget', 'delete_widget': 'Removed a widget', 'update_hardware': 'Changed the hardware setup',
    'set_board_rule': 'Set a board rule', 'delete_board_rule': 'Removed a board rule', 'list_devices': 'Listed devices',
    'get_device': 'Read the device', 'write_value': 'Sent a value', 'list_automations': 'Listed automations',
    'set_automation': 'Set an automation', 'delete_automation': 'Removed an automation', 'list_events': 'Read the events',
  };
  final s = name.replaceAll('_', ' ');
  return known[name] ?? '${s[0].toUpperCase()}${s.substring(1)}';
}

class _Step extends StatelessWidget {
  final String name;
  final int state; // 0 running, 1 ok, 2 failed
  const _Step({required this.name, required this.state});
  @override
  Widget build(BuildContext context) {
    final c = state == 2 ? cBad : state == 1 ? cOk : cPrimary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(border: Border.all(color: c.withValues(alpha: .5)), borderRadius: BorderRadius.circular(rSm)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        state == 0
            ? SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 1.5, color: c))
            : Icon(state == 1 ? Icons.check : Icons.close, size: 14, color: c),
        const SizedBox(width: 6),
        Text(stepLabel(name), style: TextStyle(fontSize: 12, color: c)),
      ]),
    );
  }
}

class _Bubble extends StatelessWidget {
  final String text;
  final bool user, error;
  final dynamic usage;
  const _Bubble({required this.text, required this.user, this.error = false, this.usage});
  @override
  Widget build(BuildContext context) {
    final bg = user ? cPrimary.withValues(alpha: .16) : error ? cBad.withValues(alpha: .12) : Theme.of(context).cardTheme.color;
    return Align(
      alignment: user ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .86),
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(rLg), border: Border.all(color: user ? cPrimary.withValues(alpha: .35) : cBorder)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (user) SelectableText(text) else _Md(text),
          if (usage is Map && usage['tokens'] != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('${_fmtTokens(usage['tokens'])} tokens · ≈ \$${((usage['cost'] as num?) ?? 0).toStringAsFixed(4)}', style: const TextStyle(fontSize: 11, color: cMuted)),
            ),
        ]),
      ),
    );
  }
}

/// A small Markdown view: **bold**, `code`, bullets, headings and tables.
class _Md extends StatelessWidget {
  final String text;
  const _Md(this.text);

  static List<InlineSpan> _inline(String s, TextStyle base) {
    final out = <InlineSpan>[];
    final re = RegExp(r'\*\*(.+?)\*\*|`([^`]+)`');
    var at = 0;
    for (final m in re.allMatches(s)) {
      if (m.start > at) out.add(TextSpan(text: s.substring(at, m.start)));
      if (m.group(1) != null) {
        out.add(TextSpan(text: m.group(1), style: const TextStyle(fontWeight: FontWeight.w800)));
      } else {
        out.add(TextSpan(text: m.group(2), style: TextStyle(fontFamily: 'monospace', color: cPrimary, fontSize: (base.fontSize ?? 14) - 1)));
      }
      at = m.end;
    }
    if (at < s.length) out.add(TextSpan(text: s.substring(at)));
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final base = DefaultTextStyle.of(context).style.copyWith(height: 1.4);
    final lines = text.split('\n');
    final out = <Widget>[];
    for (var i = 0; i < lines.length; i++) {
      final l = lines[i];
      // Table: header row, then |---| row.
      if (l.trim().startsWith('|') && i + 1 < lines.length && RegExp(r'^\s*\|[\s:\-|]+\|\s*$').hasMatch(lines[i + 1])) {
        List<String> cells(String r) => r.trim().replaceAll(RegExp(r'^\||\|$'), '').split('|').map((c) => c.trim()).toList();
        final head = cells(l);
        final rows = <List<String>>[];
        i += 2;
        while (i < lines.length && lines[i].trim().startsWith('|')) { rows.add(cells(lines[i])); i++; }
        i--;
        out.add(SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Table(
              defaultColumnWidth: const IntrinsicColumnWidth(),
              border: TableBorder.all(color: cBorder),
              children: [
                TableRow(decoration: BoxDecoration(color: cPrimary.withValues(alpha: .08)), children: [
                  for (final c in head) Padding(padding: const EdgeInsets.all(6), child: Text.rich(TextSpan(children: _inline(c, base)), style: const TextStyle(fontWeight: FontWeight.w700))),
                ]),
                for (final r in rows)
                  TableRow(children: [
                    for (var k = 0; k < head.length; k++) Padding(padding: const EdgeInsets.all(6), child: Text.rich(TextSpan(children: _inline(k < r.length ? r[k] : '', base)))),
                  ]),
              ],
            ),
          ),
        ));
        continue;
      }
      if (l.trim().isEmpty) { out.add(const SizedBox(height: 6)); continue; }
      final h = RegExp(r'^#{1,4} (.+)$').firstMatch(l);
      final bullet = RegExp(r'^\s*[-*] (.+)$').firstMatch(l);
      if (h != null) {
        out.add(Text.rich(TextSpan(children: _inline(h.group(1)!, base)), style: const TextStyle(fontWeight: FontWeight.w800)));
      } else if (bullet != null) {
        out.add(Text.rich(TextSpan(children: [const TextSpan(text: '•  '), ..._inline(bullet.group(1)!, base)])));
      } else {
        out.add(Text.rich(TextSpan(children: _inline(l, base))));
      }
    }
    return SelectionArea(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: out));
  }
}

class _Thinking extends StatelessWidget {
  final String? tool;
  const _Thinking({this.tool});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(children: [
          const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
          const SizedBox(width: 10),
          Text(tool != null ? '${stepLabel(tool!)}…' : 'Thinking…', style: const TextStyle(color: cMuted)),
        ]),
      );
}

class _Approve extends StatelessWidget {
  final Msg pending;
  final bool busy;
  final ValueChanged<bool> onDecide;
  const _Approve({required this.pending, required this.busy, required this.onDecide});
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.fromLTRB(12, 0, 12, 6),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: cWarn.withValues(alpha: .1), border: Border.all(color: cWarn.withValues(alpha: .5)), borderRadius: BorderRadius.circular(rLg)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('The agent wants to: ${pending['title'] ?? pending['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(const JsonEncoder.withIndent('  ').convert(pending['arguments']), maxLines: 6, overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontFamily: 'monospace', fontSize: 11, color: cMuted)),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: busy ? null : () => onDecide(false), child: const Text('No'))),
            const SizedBox(width: 8),
            Expanded(child: FilledButton(onPressed: busy ? null : () => onDecide(true), child: const Text('Yes, do it'))),
          ]),
        ]),
      );
}

class _Intro extends StatelessWidget {
  const _Intro();
  @override
  Widget build(BuildContext context) => const Center(
        child: Padding(
          padding: EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.auto_awesome, size: 40, color: cPrimary),
            SizedBox(height: 12),
            Text('Ask the agent to build or change things', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
            SizedBox(height: 6),
            Text('"Make a greenhouse project with a temperature gauge and a pump switch"\n"Which devices are offline?"',
                textAlign: TextAlign.center, style: TextStyle(color: cMuted, height: 1.5)),
          ]),
        ),
      );
}
