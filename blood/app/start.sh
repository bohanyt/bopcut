#!/bin/sh
# Opens the editor in the browser. It runs until this window is closed or Ctrl+C is pressed.
here=$(cd "$(dirname "$0")" && pwd)
exec "$here/app/node" "$here/app/blood/app/app.js" "$@"
