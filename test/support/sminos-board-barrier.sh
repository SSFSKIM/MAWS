#!/bin/sh
# The barrier in front of the real `sminos`, for the Task Board's live run (docs/doperpowers/plans/
# 2026-11-28-task-board-b2-local-page.md §14, M5 steps 6 and 7). Named in MAWS_SMINOS_CLI, it runs the `sminos` that
# SMINOS_REAL names with its own arguments and standard input. With SMINOS_BARRIER set, a `task act` (the door) first
# appends its pid to "$SMINOS_BARRIER.held" and then waits until the file SMINOS_BARRIER names exists, so the run knows
# how many acts are held and releases them together. A hold past SMINOS_BARRIER_MAX seconds (120) runs nothing and
# exits 75, so a run that never releases it leaves no act waiting. The readers and the locator's probe (`sheet show`)
# are never held: a held reader would read as a board that cannot be read.
# With SMINOS_ENV_RECORD set, every call first writes the environment it runs with (`env -0`, which is the door's, and
# what a session the door wakes inherits) to that file, owner-only, each call's replacing the last whole.
# With SMINOS_ACT_RECORD set, a `task act` that is let through first writes its standard input, the lines the door is
# handed, to "$SMINOS_ACT_RECORD.<the second it began>.<its pid>", owner-only (a name no later call reuses, a pid being
# freed and taken again), and the real command then reads those same bytes; what it answers, the door's verdicts, is
# written to "<that name>.answer", owner-only, once it has exited, and then handed on with its exit status (the Task
# Board's B3 M5: the run counts the app's acts and the waker's `tell` lines there, and reads each act's `told`).
if [ -n "$SMINOS_ENV_RECORD" ]; then
  (umask 077 && env -0 >"$SMINOS_ENV_RECORD.$$" && mv -f "$SMINOS_ENV_RECORD.$$" "$SMINOS_ENV_RECORD")
fi
if [ -n "$SMINOS_BARRIER" ] && [ "$1" = task ] && [ "$2" = act ]; then
  echo "$$" >>"$SMINOS_BARRIER.held"
  end=$(($(date +%s) + ${SMINOS_BARRIER_MAX:-120}))
  while [ ! -e "$SMINOS_BARRIER" ]; do
    if [ "$(date +%s)" -ge "$end" ]; then
      echo "sminos-board-barrier: held past ${SMINOS_BARRIER_MAX:-120} s with no release; nothing was run" >&2
      exit 75
    fi
    sleep 0.05
  done
fi
if [ -n "$SMINOS_ACT_RECORD" ] && [ "$1" = task ] && [ "$2" = act ]; then
  record="$SMINOS_ACT_RECORD.$(date +%s).$$"
  (umask 077 && cat >"$record.part" && : >"$record.answer.part" && mv -f "$record.part" "$record") || exit 75
  "$SMINOS_REAL" "$@" <"$record" >"$record.answer.part"
  status=$?
  mv -f "$record.answer.part" "$record.answer"
  cat "$record.answer"
  exit "$status"
fi
exec "$SMINOS_REAL" "$@"
