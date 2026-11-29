#!/bin/sh
# Build the site and deploy it to the Cloudflare Worker (the password-gated live site).
#
#   tools/deploy.sh
#
# First checks the private content repo: new recipes or scans that aren't committed and pushed
# exist only on this Mac, so it offers to save them before deploying.
set -e
cd "$(dirname "$0")/.."
CONTENT="${CONTENT_DIR:-../family-recipes-content}"

git -C "$CONTENT" fetch -q origin 2>/dev/null || echo "(Couldn't reach GitHub to compare the content repo.)"
dirty=$(git -C "$CONTENT" status --porcelain)
ahead=$(git -C "$CONTENT" rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0)
if [ -n "$dirty" ] || [ "$ahead" != "0" ]; then
  echo "The content repo ($CONTENT) has work that isn't saved to GitHub:"
  git -C "$CONTENT" status --short | head -20
  [ "$ahead" != "0" ] && echo "  $ahead commit(s) not pushed"
  printf "Save it now? y = commit and push, s = skip and deploy anyway, anything else = stop: "
  read -r answer
  case "$answer" in
    y)
      if [ -n "$dirty" ]; then
        printf "Short description of the change: "
        read -r message
        git -C "$CONTENT" add -A
        git -C "$CONTENT" commit -q -m "${message:-Content update}"
      fi
      git -C "$CONTENT" push -q
      echo "Content repo saved and pushed." ;;
    s) echo "Deploying without saving the content repo." ;;
    *) echo "Stopped. Nothing deployed."; exit 1 ;;
  esac
fi

.venv/bin/python tools/build_site.py
cd worker && npx wrangler deploy
