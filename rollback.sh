#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/scripts/deploy/release.sh"

prepare
target=$former_previous
if [[ $# == 1 ]]; then target=$releases/$1; fi
[[ $# -le 1 && -n $original && $target != "$original" ]] || die "Select a different retained release."
is_release "$target" && [[ -f $target/.successful ]] || die "No verified rollback release."
begin
# The gate fetched the current head. Only a newer push may deploy automatically after a rollback.
atomic_file "$shared/hold" "$TRACKWISE_COMMIT"
activate "$target"
msg "Rollback successful: ${target##*/}."
