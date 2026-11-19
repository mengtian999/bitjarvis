import 'package:bitjarvis/l10n/l10n.dart';
import 'package:bitjarvis/utils/auth_error_mapper.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class AuthErrorBanner extends StatefulWidget {
  final AuthError error;
  final VoidCallback? onRetry;
  final VoidCallback? onGoToLogin;

  const AuthErrorBanner({
    required this.error,
    this.onRetry,
    this.onGoToLogin,
    super.key,
  });

  @override
  State<AuthErrorBanner> createState() => _AuthErrorBannerState();
}

class _AuthErrorBannerState extends State<AuthErrorBanner> {
  bool _expanded = false;
  bool _copied = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = L10n.of(context);
    final error = widget.error;
    final showRetry = widget.onRetry != null &&
        (error.kind == AuthErrorKind.networkUnreachable ||
            error.kind == AuthErrorKind.serverUnavailable ||
            error.kind == AuthErrorKind.tlsFailure ||
            error.kind == AuthErrorKind.unknown);

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 24, vertical: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                Icons.error_outline,
                color: theme.colorScheme.onErrorContainer,
                size: 20,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  error.message,
                  style: TextStyle(color: theme.colorScheme.onErrorContainer),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 4,
            runSpacing: 0,
            children: [
              if (showRetry)
                TextButton.icon(
                  onPressed: widget.onRetry,
                  icon: const Icon(Icons.refresh, size: 16),
                  label: Text(l10n.authErrorRetry),
                ),
              if (error.kind == AuthErrorKind.usernameTaken &&
                  widget.onGoToLogin != null)
                TextButton(
                  onPressed: widget.onGoToLogin,
                  child: Text(l10n.authErrorGoToLogin),
                ),
              if (error.detail != null && error.detail!.isNotEmpty)
                TextButton(
                  onPressed: () => setState(() => _expanded = !_expanded),
                  child: Text(l10n.authErrorDetails),
                ),
            ],
          ),
          if (_expanded && error.detail != null) ...[
            Container(
              width: double.infinity,
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: theme.colorScheme.surface.withOpacity(0.4),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                error.detail!,
                style: theme.textTheme.bodySmall?.copyWith(fontFamily: 'monospace'),
              ),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: error.detail!));
                  setState(() => _copied = true);
                  Future.delayed(const Duration(seconds: 2), () {
                    if (mounted) setState(() => _copied = false);
                  });
                },
                child: Text(_copied ? l10n.authErrorCopied : l10n.authErrorCopyDetails),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
