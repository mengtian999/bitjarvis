// SPDX-FileCopyrightText: 2019-Present Christian Kußowski
// SPDX-FileCopyrightText: 2019-Present Contributors to FluffyChat
//
// SPDX-License-Identifier: AGPL-3.0-or-later

import 'dart:async';

import 'package:bitjarvis/config/app_config.dart';
import 'package:bitjarvis/l10n/l10n.dart';
import 'package:bitjarvis/utils/auth_error_mapper.dart';

import 'package:bitjarvis/widgets/adaptive_dialogs/show_ok_cancel_alert_dialog.dart';
import 'package:bitjarvis/widgets/adaptive_dialogs/show_text_input_dialog.dart';
import 'package:bitjarvis/widgets/future_loading_dialog.dart';
import 'package:bitjarvis/widgets/matrix.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:matrix/matrix.dart';

import '../../utils/platform_infos.dart';
import 'login_view.dart';

class Login extends StatefulWidget {
  final Client client;
  const Login({required this.client, super.key});

  @override
  LoginController createState() => LoginController();
}

class LoginController extends State<Login> {
  final TextEditingController usernameController = TextEditingController();
  final TextEditingController passwordController = TextEditingController();
  final FocusNode passwordFocusNode = FocusNode();
  String? usernameError;
  String? passwordError;
  AuthError? formError;
  bool loading = false;
  bool showPassword = false;

  void onUsernameChanged() {
    if (usernameError == null && formError == null) return;
    setState(() {
      usernameError = null;
      formError = null;
    });
  }

  void onPasswordChanged() {
    if (passwordError == null && formError == null) return;
    setState(() {
      passwordError = null;
      formError = null;
    });
  }

  void _handleLoginError(Object exception) {
    final mapped = mapAuthError(exception, flow: AuthFlow.login, l10n: L10n.of(context));
    setState(() {
      loading = false;
      formError = mapped.target == AuthErrorTarget.formBanner ? mapped : null;
      usernameError = mapped.target == AuthErrorTarget.usernameField ? mapped.message : null;
      passwordError = mapped.target == AuthErrorTarget.passwordField ? mapped.message : null;
    });
    if (mapped.kind == AuthErrorKind.invalidCredentials) {
      passwordFocusNode.requestFocus();
      passwordController.selection = TextSelection(
        baseOffset: 0,
        extentOffset: passwordController.text.length,
      );
    }
    if (mapped.kind == AuthErrorKind.rateLimited && mapped.retryAfter != null) {
      _startCooldown(mapped.retryAfter!);
    }
  }

  void toggleShowPassword() =>
      setState(() => showPassword = !loading && !showPassword);

  Future<void> login() async {
    final matrix = Matrix.of(context);
    if (usernameController.text.isEmpty) {
      setState(() => usernameError = L10n.of(context).pleaseEnterYourUsername);
    } else {
      setState(() => usernameError = null);
    }
    if (passwordController.text.isEmpty) {
      setState(() => passwordError = L10n.of(context).pleaseEnterYourPassword);
    } else {
      setState(() => passwordError = null);
    }

    if (usernameController.text.isEmpty || passwordController.text.isEmpty) {
      return;
    }

    setState(() {
      loading = true;
      formError = null;
    });

    _coolDown?.cancel();

    try {
      final username = usernameController.text.trim();
      final client = await matrix.getLoginClient();
      // Use the default BitJarvis homeserver
      client.homeserver = Uri.https(AppConfig.defaultHomeserver, '');
      await client.checkHomeserver(client.homeserver!);
      await client.login(
        LoginType.mLoginPassword,
        identifier: AuthenticationUserIdentifier(user: username),
        password: passwordController.text,
        initialDeviceDisplayName: PlatformInfos.appDisplayName,
      );
      if (mounted) {
        context.go('/backup');
      }
    } on MatrixException catch (exception) {
      _handleLoginError(exception);
      return;
    } catch (exception) {
      _handleLoginError(exception);
      return;
    }

    if (mounted) setState(() => loading = false);
  }

  Timer? _coolDown;
  DateTime? _cooldownUntil;
  int cooldownSeconds = 0;

  void _startCooldown(Duration duration) {
    _cooldownUntil = DateTime.now().add(duration);
    _coolDown?.cancel();
    setState(() => cooldownSeconds = duration.inSeconds);
    _coolDown = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      final until = _cooldownUntil;
      final remaining = until == null ? 0 : until.difference(DateTime.now()).inSeconds;
      if (remaining <= 0) {
        timer.cancel();
        setState(() {
          cooldownSeconds = 0;
          _cooldownUntil = null;
          formError = null;
        });
      } else {
        setState(() => cooldownSeconds = remaining);
      }
    });
  }

  Future<void> passwordForgotten() async {
    final l10n = L10n.of(context);
    final scaffoldMessenger = ScaffoldMessenger.of(context);
    final input = await showTextInputDialog(
      useRootNavigator: false,
      context: context,
      title: l10n.passwordForgotten,
      message: l10n.enterAnEmailAddress,
      okLabel: l10n.ok,
      cancelLabel: l10n.cancel,
      initialText: usernameController.text.isEmail
          ? usernameController.text
          : '',
      hintText: l10n.enterAnEmailAddress,
      keyboardType: TextInputType.emailAddress,
    );
    if (input == null) return;
    if (!mounted) return;
    final clientSecret = DateTime.now().millisecondsSinceEpoch.toString();
    final response = await showFutureLoadingDialog(
      context: context,
      future: () => widget.client.requestTokenToResetPasswordEmail(
        clientSecret,
        input,
        sendAttempt++,
      ),
    );
    if (response.error != null) return;
    if (!mounted) return;
    final password = await showTextInputDialog(
      useRootNavigator: false,
      context: context,
      title: l10n.passwordForgotten,
      message: l10n.chooseAStrongPassword,
      okLabel: l10n.ok,
      cancelLabel: l10n.cancel,
      hintText: '******',
      obscureText: true,
      minLines: 1,
      maxLines: 1,
    );
    if (password == null) return;
    if (!mounted) return;
    final ok = await showOkAlertDialog(
      useRootNavigator: false,
      context: context,
      title: l10n.weSentYouAnEmail,
      message: l10n.pleaseClickOnLink,
      okLabel: l10n.iHaveClickedOnLink,
    );
    if (ok != OkCancelResult.ok) return;
    if (!mounted) return;
    final data = <String, dynamic>{
      'new_password': password,
      'logout_devices': false,
      'auth': AuthenticationThreePidCreds(
        type: AuthenticationTypes.emailIdentity,
        threepidCreds: ThreepidCreds(
          sid: response.result!.sid,
          clientSecret: clientSecret,
        ),
      ).toJson(),
    };
    final success = await showFutureLoadingDialog(
      context: context,
      future: () => widget.client.request(
        RequestType.POST,
        '/client/v3/account/password',
        data: data,
      ),
    );
    if (!mounted) return;
    if (success.error == null) {
      scaffoldMessenger.showSnackBar(
        SnackBar(content: Text(l10n.passwordHasBeenChanged)),
      );
      usernameController.text = input;
      passwordController.text = password;
      login();
    }
  }

  static int sendAttempt = 0;

  @override
  void dispose() {
    _coolDown?.cancel();
    usernameController.dispose();
    passwordController.dispose();
    passwordFocusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LoginView(this);
}

extension on String {
  static final RegExp _emailRegex = RegExp(r'(.+)@(.+)\.(.+)');

  bool get isEmail => _emailRegex.hasMatch(this);
}
