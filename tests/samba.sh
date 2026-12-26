#!/bin/sh
exec sh "$(dirname "$0")/guest.sh" samba "$@"
