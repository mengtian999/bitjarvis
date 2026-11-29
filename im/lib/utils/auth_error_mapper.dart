import 'dart:async';
import 'dart:io';

import 'package:bitjarvis/l10n/l10n.dart';
import 'package:http/http.dart';
import 'package:matrix/matrix.dart';

enum AuthFlow { login, register }

enum AuthErrorTarget { usernameField, passwordField, formBanner }

enum AuthErrorKind {
  emptyField,
  invalidCredentials,
  usernameTaken,
  invalidUsername,
  weakPassword,
  passwordMismatch,
  rateLimited,
  networkUnreachable,
  tlsFailure,
  serverUnavailable,
  registrationDisabled,
  captchaRequired,
  unknown,
}

class AuthError {
  final AuthErrorKind kind;
  final AuthErrorTarget target;
  final String message;
  final String? detail;
  final Duration? retryAfter;

  const AuthError({
    required this.kind,
    required this.target,
    required this.message,
    this.detail,
    this.retryAfter,
  });
}

AuthError mapAuthError(
  Object error, {
  required AuthFlow flow,
  required L10n l10n,
}) {
  final detail = error.toString();

  if (error is MatrixException) {
    if (error.requireAdditionalAuthentication) {
      final flows = error.authenticationFlows ?? const <AuthenticationFlow>[];
      final needsCaptcha = flows.any(
        (f) => f.stages.contains(AuthenticationTypes.recaptcha),
      );
      if (needsCaptcha) {
        return AuthError(
          kind: AuthErrorKind.captchaRequired,
          target: AuthErrorTarget.formBanner,
          message: l10n.authErrorCaptchaRequired,
          detail: detail,
        );
      }
    }
    // MatrixError 枚举未收录 M_WEAK_PASSWORD，需按原始 errcode 字符串匹配。
    if (error.errcode == 'M_WEAK_PASSWORD') {
      return AuthError(
        kind: AuthErrorKind.weakPassword,
        target: AuthErrorTarget.passwordField,
        message: l10n.authErrorWeakPassword,
        detail: detail,
      );
    }
    switch (error.error) {
      case MatrixError.M_FORBIDDEN:
        if (flow == AuthFlow.register) {
          return AuthError(
            kind: AuthErrorKind.registrationDisabled,
            target: AuthErrorTarget.formBanner,
            message: l10n.authErrorRegistrationDisabled,
            detail: detail,
          );
        }
        return AuthError(
          kind: AuthErrorKind.invalidCredentials,
          target: AuthErrorTarget.formBanner,
          message: l10n.authErrorInvalidCredentials,
          detail: detail,
        );
      case MatrixError.M_USER_IN_USE:
        return AuthError(
          kind: AuthErrorKind.usernameTaken,
          target: AuthErrorTarget.usernameField,
          message: l10n.authErrorUsernameTaken,
          detail: detail,
        );
      case MatrixError.M_INVALID_USERNAME:
        return AuthError(
          kind: AuthErrorKind.invalidUsername,
          target: AuthErrorTarget.usernameField,
          message: l10n.authErrorInvalidUsername,
          detail: detail,
        );
      case MatrixError.M_LIMIT_EXCEEDED:
        final retryMs = error.retryAfterMs;
        final seconds = retryMs == null ? 30 : (retryMs / 1000).ceil();
        return AuthError(
          kind: AuthErrorKind.rateLimited,
          target: AuthErrorTarget.formBanner,
          message: l10n.authErrorRateLimited(seconds),
          detail: detail,
          retryAfter: Duration(milliseconds: retryMs ?? 30000),
        );
      case MatrixError.M_CAPTCHA_NEEDED:
      case MatrixError.M_CAPTCHA_INVALID:
        return AuthError(
          kind: AuthErrorKind.captchaRequired,
          target: AuthErrorTarget.formBanner,
          message: l10n.authErrorCaptchaRequired,
          detail: detail,
        );
      default:
        return AuthError(
          kind: AuthErrorKind.unknown,
          target: AuthErrorTarget.formBanner,
          message: l10n.authErrorUnknown,
          detail: detail,
        );
    }
  }

  if (error is HandshakeException) {
    return AuthError(
      kind: AuthErrorKind.tlsFailure,
      target: AuthErrorTarget.formBanner,
      message: l10n.authErrorTls,
      detail: detail,
    );
  }

  if (error is SocketException ||
      error is ClientException ||
      error is TimeoutException ||
      error is SyncConnectionException) {
    return AuthError(
      kind: AuthErrorKind.networkUnreachable,
      target: AuthErrorTarget.formBanner,
      message: l10n.authErrorNetwork,
      detail: detail,
    );
  }

  if (error is FormatException) {
    return AuthError(
      kind: AuthErrorKind.serverUnavailable,
      target: AuthErrorTarget.formBanner,
      message: l10n.authErrorServerUnavailable,
      detail: detail,
    );
  }

  return AuthError(
    kind: AuthErrorKind.unknown,
    target: AuthErrorTarget.formBanner,
    message: l10n.authErrorUnknown,
    detail: detail,
  );
}
