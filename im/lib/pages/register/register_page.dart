// SPDX-FileCopyrightText: 2019-Present Christian Kußowski
// SPDX-FileCopyrightText: Contributors to FluffyChat
//
// SPDX-License-Identifier: AGPL-3.0-or-later

import 'dart:async';

import 'package:bitjarvis/config/app_config.dart';
import 'package:bitjarvis/l10n/l10n.dart';
import 'package:bitjarvis/utils/auth_error_mapper.dart';
import 'package:bitjarvis/widgets/auth_error_banner.dart';
import 'package:bitjarvis/widgets/layouts/login_scaffold.dart';
import 'package:bitjarvis/widgets/matrix.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:matrix/matrix.dart'
    show AuthenticationData, AuthenticationFlow, AuthenticationTypes, MatrixException;

class RegisterPage extends StatefulWidget {
  const RegisterPage({super.key});

  @override
  State<RegisterPage> createState() => _RegisterPageState();
}

class _RegisterPageState extends State<RegisterPage> {
  final TextEditingController _usernameController = TextEditingController();
  final TextEditingController _passwordController = TextEditingController();
  final TextEditingController _confirmPasswordController =
      TextEditingController();
  bool _loading = false;
  String? _usernameError;
  String? _passwordError;
  AuthError? _formError;

  void _applyError(Object error) {
    final mapped = mapAuthError(error, flow: AuthFlow.register, l10n: L10n.of(context));
    setState(() {
      _loading = false;
      _formError = mapped.target == AuthErrorTarget.formBanner ? mapped : null;
      _usernameError = mapped.target == AuthErrorTarget.usernameField ? mapped.message : null;
      _passwordError = mapped.target == AuthErrorTarget.passwordField ? mapped.message : null;
    });
    if (mapped.kind == AuthErrorKind.rateLimited && mapped.retryAfter != null) {
      _startCooldown(mapped.retryAfter!);
    }
  }

  static final RegExp _usernamePattern = RegExp(r'^[a-z0-9_\-.=]+$');
  Timer? _coolDown;
  int _cooldownSeconds = 0;
  bool _registrationSucceeded = false;

  void _onUsernameChanged() {
    final value = _usernameController.text.trim();
    final invalid = value.isNotEmpty && !_usernamePattern.hasMatch(value);
    setState(() {
      _usernameError = invalid ? L10n.of(context).authUsernameRuleHint : null;
      _formError = null;
    });
  }

  void _onPasswordChanged() {
    setState(() {
      _passwordError = null;
      _formError = null;
    });
  }

  void _onConfirmChanged() {
    final mismatch = _confirmPasswordController.text.isNotEmpty &&
        _confirmPasswordController.text != _passwordController.text;
    setState(() {
      _passwordError = mismatch ? L10n.of(context).theyDontMatch : null;
      _formError = null;
    });
  }

  void _startCooldown(Duration duration) {
    _coolDown?.cancel();
    setState(() => _cooldownSeconds = duration.inSeconds);
    _coolDown = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      setState(() => _cooldownSeconds = _cooldownSeconds - 1);
      if (_cooldownSeconds <= 0) {
        timer.cancel();
        setState(() {
          _cooldownSeconds = 0;
          _formError = null;
        });
      }
    });
  }

  Future<void> _register() async {
    final username = _usernameController.text.trim();
    final password = _passwordController.text;
    final confirm = _confirmPasswordController.text;

    if (username.isEmpty) {
      setState(() => _usernameError = L10n.of(context).pleaseEnterYourUsername);
      return;
    }
    if (!_usernamePattern.hasMatch(username)) {
      setState(() => _usernameError = L10n.of(context).authUsernameRuleHint);
      return;
    }
    if (password.isEmpty) {
      setState(() => _passwordError = L10n.of(context).pleaseEnterYourPassword);
      return;
    }
    if (password != confirm) {
      setState(() => _passwordError = L10n.of(context).theyDontMatch);
      return;
    }

    setState(() {
      _loading = true;
      _usernameError = null;
      _passwordError = null;
      _formError = null;
    });

    try {
      final client = await Matrix.of(context).getLoginClient();
      // Ensure homeserver is the default
      client.homeserver = Uri.https(AppConfig.defaultHomeserver, '');
      await client.checkHomeserver(client.homeserver!);

      final deviceName =
          'Bit Jarvis Web ${DateTime.now().millisecondsSinceEpoch}';

      try {
        await client.register(
          username: username,
          password: password,
          initialDeviceDisplayName: deviceName,
        );
      } on MatrixException catch (e) {
        // tuwunel forces a m.login.dummy UIAA stage even for open
        // registration; complete it with the session the server returned.
        final needsDummy = e.requireAdditionalAuthentication &&
            (e.authenticationFlows ?? const <AuthenticationFlow>[])
                .any((f) => f.stages.contains(AuthenticationTypes.dummy));
        if (!needsDummy || e.session == null) {
          _applyError(e);
          return;
        }
        await client.register(
          username: username,
          password: password,
          initialDeviceDisplayName: deviceName,
          auth: AuthenticationData(
            type: AuthenticationTypes.dummy,
            session: e.session,
          ),
        );
      }

      if (!mounted) return;
      setState(() => _registrationSucceeded = true);
      await Future.delayed(const Duration(milliseconds: 900));
      if (!mounted) return;
      context.go('/backup');
    } catch (e) {
      if (!mounted) return;
      _applyError(e);
    }
  }

  @override
  void dispose() {
    _coolDown?.cancel();
    _usernameController.dispose();
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    super.dispose();
  }

  Widget _passwordRules() {
    final theme = Theme.of(context);
    final password = _passwordController.text;
    final lengthOk = password.length >= 8;
    final mixedOk = RegExp(r'[A-Za-z]').hasMatch(password) && RegExp(r'[0-9]').hasMatch(password);

    Widget rule(bool ok, String label) => Row(
          children: [
            Icon(
              ok ? Icons.check_circle : Icons.radio_button_unchecked,
              size: 14,
              color: ok ? Colors.green : theme.colorScheme.outline,
            ),
            const SizedBox(width: 6),
            Text(label, style: theme.textTheme.bodySmall),
          ],
        );

    return Padding(
      padding: const EdgeInsets.only(left: 4, top: 4, bottom: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          rule(lengthOk, L10n.of(context).authPasswordRuleLength),
          rule(mixedOk, L10n.of(context).authPasswordRuleMixed),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = L10n.of(context);

    return LoginScaffold(
      appBar: AppBar(
        leading: _loading
            ? null
            : const Center(child: BackButton()),
        automaticallyImplyLeading: !_loading,
        title: Text(l10n.createNewAccount),
      ),
      body: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: ListView(
          children: [
            const SizedBox(height: 16),
            Center(
              child: Hero(
                tag: 'info-logo',
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(128),
                  child: Image.asset(
                    './assets/logo/mini/logo_mini.png',
                    width: 128,
                    height: 128,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 24),
            if (_formError != null)
              AuthErrorBanner(
                error: _formError!,
                onRetry: _loading ? null : _register,
                onGoToLogin: _loading ? null : () => context.go('/home/login'),
              ),
            TextField(
              controller: _usernameController,
              autocorrect: false,
              enabled: !_loading,
              onChanged: (_) => _onUsernameChanged(),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.person_outlined),
                labelText: l10n.matrixId,
                hintText: l10n.pleaseEnterYourUsername,
                errorText: _usernameError,
              ),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _passwordController,
              autocorrect: false,
              obscureText: true,
              enabled: !_loading,
              onChanged: (_) => _onPasswordChanged(),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.lock_outlined),
                labelText: l10n.password,
                hintText: '******',
                errorText: _passwordError,
              ),
            ),
            _passwordRules(),
            const SizedBox(height: 16),
            TextField(
              controller: _confirmPasswordController,
              autocorrect: false,
              obscureText: true,
              enabled: !_loading,
              onChanged: (_) => _onConfirmChanged(),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.lock_outline),
                labelText: l10n.repeatPassword,
                hintText: '******',
              ),
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: theme.colorScheme.primary,
                foregroundColor: theme.colorScheme.onPrimary,
              ),
              onPressed: (_loading || _cooldownSeconds > 0 || _registrationSucceeded) ? null : _register,
              child: _registrationSucceeded
                  ? Text(l10n.authRegisterSuccess)
                  : _loading
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : _cooldownSeconds > 0
                          ? Text('${_cooldownSeconds}s')
                          : Text(l10n.createNewAccount),
            ),
          ],
        ),
      ),
    );
  }
}
