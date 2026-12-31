d=$1; shift; n=0; guard=
if [ "$(uname 2>/dev/null)" = Darwin ]; then
  pd=$(cd -P -- "$d" 2>/dev/null && pwd -P); ph=
  [ -n "${HOME:-}" ] && ph=$(cd -P -- "$HOME" 2>/dev/null && pwd -P)
  if [ "$pd" = /Volumes ]; then guard=all
  elif [ -n "$pd" ] && [ -n "$ph" ]; then
    case "$pd/" in "$ph/Library/"*) guard=all;; esac
    [ "$pd" = "$ph" ] && guard=home
  fi
fi
for p in "$d"/* "$d"/.[!.]* "$d"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=${p##*/}; [ "$name" = .git ] && continue
  if [ -d "$p" ]; then kind=d
    case "$guard:$name" in all:*|home:Desktop|home:Documents|home:Downloads|home:Pictures|home:Movies|home:Music|home:Library) ;;
    *) for m in "$@"; do if [ -e "$p/$m" ] || [ -L "$p/$m" ]; then kind="$kind/$m"; fi; done;; esac
  else kind=f; fi
  printf '%s\0%s\0' "$kind" "$name"
  n=$((n+1)); [ "$n" -gt 500 ] && break
done
test -d "$d"