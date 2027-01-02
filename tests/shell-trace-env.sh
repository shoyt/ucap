# Trusted BASH_ENV loaded only by the disposable host test wrapper.
# Do not use xtrace or BASH_COMMAND. Trace only source pathname and line.
if [[ ${UCAP_SHELL_COVERAGE_FD:-} =~ ^[0-9]+$ && ${UCAP_SHELL_COVERAGE_ROOT:-} == /* ]]; then
  # Keep the DEBUG body on one physical line so LINENO is not offset.
  trap 'case "${BASH_SOURCE[0]:-}" in scripts/*.sh|db/*.sh|./scripts/*.sh|./db/*.sh|"$UCAP_SHELL_COVERAGE_ROOT"/scripts/*.sh|"$UCAP_SHELL_COVERAGE_ROOT"/db/*.sh) builtin printf "%s\t%s\n" "${BASH_SOURCE[0]}" "$LINENO" >&"$UCAP_SHELL_COVERAGE_FD" || exit 70 ;; esac' DEBUG
  set -T
fi
