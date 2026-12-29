#!/bin/sh
# The two commands of the compose CD contract. It is called as `sh scripts/deploy.sh activate | undo` in the folder of a version, which
# holds the code, .env (DEPLOY_IMAGE, DEPLOY_COMMIT) and secrets.env. Plain sh, because sh is not bash there.
# DEPLOY_DIR/current holds the path of the live version. DEPLOY_URL is where it answers.
# The data is in Supabase and not in here, so there is no database to copy or to put back.
#
# Ends with 0: live and checked. 1: the new version is bad, the one before is live again. 143: stopped from outside, undone.
# 125: nobody knows what is live, run it again.
set -eu
case "${1:-}" in activate | undo) ;; *) echo 'deploy.sh activate | undo' >&2; exit 2 ;; esac
: "${DEPLOY_DIR:?}" "${DEPLOY_URL:?}"
new=$PWD
cd "$DEPLOY_DIR"
# Compose prefers these to the .env of a version, and would start the old one with the image of the new one.
unset DEPLOY_COMMIT DEPLOY_IMAGE COMPOSE_FILE COMPOSE_PROJECT_NAME

# The kernel frees the lock when this ends in any way. The CD program knows these words: the commit is not to blame.
exec 9>> deploy.lock
if [ "$1" = undo ]; then
  flock -w 60 9 || { echo 'Another deploy is running, nothing was undone yet' >&2; exit 125; }
else
  flock -n 9 || { echo 'Another deploy is running' >&2; exit 1; }
fi

value() { sed -n "s/^$2=//p" "$1" | tail -n 1; }
# Each version with the port it was built with. Compose itself does not look into secrets.env for it.
compose() { version=$1; shift; APP_HOST_PORT=$(value "$version/secrets.env" APP_HOST_PORT) docker compose -f "$version/compose.yml" "$@"; }
up() { compose "$1" up -d --remove-orphans; }
# By the name of the project: also a version whose compose.yml calls its service differently must stop.
stop() { docker compose -p subtext stop; }
healthy() {
  commit=$(value "$1/.env" DEPLOY_COMMIT)
  [ -n "$commit" ] || return 1
  tries=${CHECK_TRIES:-30} # a test sets less
  while [ "$tries" -gt 0 ]; do
    if curl -fsS -m 3 "$DEPLOY_URL/version.json" 2>/dev/null | grep -Fq "{\"commit\":\"$commit\"}"; then return 0; fi
    tries=$((tries - 1))
    sleep 1
  done
  return 1
}

# 0: the version before is live. 1: there is none, everything is stopped. Ends with 125 when neither worked.
back() {
  old=$(cat current 2>/dev/null || :)
  if [ -z "$old" ]; then
    stop || { echo 'could not stop the failed version' >&2; exit 125; }
    echo 'there is no version before this one, nothing is live' >&2
    return 1
  fi
  stop || :
  # Docker has its moments, and nobody else starts the old version again.
  for pause in 0 2 5; do
    sleep "$pause"
    if up "$old" && healthy "$old"; then
      echo 'the version before is live again' >&2
      return 0
    fi
  done
  echo 'could not undo it: the version before does not answer' >&2
  exit 125
}

trap 'exit 143' HUP INT TERM
if [ "$1" = undo ]; then # after an `activate` that had to be killed
  back
  exit
fi

on_exit() {
  code=$?
  trap - EXIT
  trap '' HUP INT TERM
  [ "$code" = 0 ] || back || :
  exit "$code"
}

compose "$new" config --quiet # a mistake in compose.yml or secrets.env must show before anything is touched
trap on_exit EXIT

stop
up "$new"
healthy "$new" || {
  echo "error: the app does not answer with $(value "$new/.env" DEPLOY_COMMIT)" >&2
  docker compose -p subtext logs --tail 20 >&2 || :
  exit 1
}
trap '' HUP INT TERM # it is live from here on
printf '%s\n' "$new" > current.new
sync
mv current.new current # a rename: `current` is never half written
sync
