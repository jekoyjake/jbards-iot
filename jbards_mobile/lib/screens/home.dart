import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../store.dart';
import '../theme.dart';
import 'agent.dart';
import 'devices.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    Store.i.load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(index: _tab, children: const [DevicesScreen(), AgentScreen(), AccountScreen()]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.developer_board_outlined), selectedIcon: Icon(Icons.developer_board), label: 'Devices'),
          NavigationDestination(icon: Icon(Icons.auto_awesome_outlined), selectedIcon: Icon(Icons.auto_awesome), label: 'AI agent'),
          NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Account'),
        ],
      ),
    );
  }
}

class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final u = Supabase.instance.client.auth.currentUser;
    final name = (u?.userMetadata?['display_name'] as String?) ?? u?.email ?? '';
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(
          child: ListTile(
            leading: CircleAvatar(backgroundColor: cPrimary, child: Text(name.isEmpty ? '?' : name[0].toUpperCase(), style: const TextStyle(color: cBg, fontWeight: FontWeight.w800))),
            title: Text(name),
            subtitle: Text(u?.email ?? ''),
          ),
        ),
        const SizedBox(height: 12),
        const Card(
          child: ListTile(
            leading: Icon(Icons.web),
            title: Text('Projects, hardware, logic and billing'),
            subtitle: Text('Set these up on jbards-iot.web.app; changes show here at once.'),
          ),
        ),
        const SizedBox(height: 24),
        OutlinedButton.icon(
          onPressed: () => Store.i.signOut(),
          icon: const Icon(Icons.logout),
          label: const Text('Sign out'),
          style: OutlinedButton.styleFrom(foregroundColor: cBad, padding: const EdgeInsets.symmetric(vertical: 14)),
        ),
      ]),
    );
  }
}
